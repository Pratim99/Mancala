/**
 * Ranked best-of-5 matches on a real Supabase stack: joining starts the
 * match, each finished game creates the next one in the same transaction
 * (colours swapped, fresh 10+5 clocks), the match is rated once when it is
 * decided, a ranked clock that runs out loses that game, and browsers can
 * read matches but never write them. Needs the same settings as
 * turnClock.integration.test.ts.
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { legalMoves } from '../../src/core';
import { OnlineError, createSupabaseBackend, type OnlineBackend } from '../../src/online/backend';
import { replay, type OnlineGame } from '../../src/online/protocol';
import { CLOCK_GRACE_SECONDS, TIME_CONTROLS } from '../../src/online/turnClock';

const url = import.meta.env.SUPABASE_TEST_URL as string | undefined;
const anonKey = import.meta.env.SUPABASE_TEST_ANON_KEY as string | undefined;
const serviceKey = import.meta.env.SUPABASE_TEST_SERVICE_KEY as string | undefined;

if (import.meta.env.SUPABASE_TEST_REQUIRED && (!url || !anonKey || !serviceKey)) {
  throw new Error('SUPABASE_TEST_REQUIRED is set but SUPABASE_TEST_URL / SUPABASE_TEST_ANON_KEY / SUPABASE_TEST_SERVICE_KEY are missing.');
}

const RANKED = TIME_CONTROLS.ranked;

/** Creates a backend signed in as a brand-new account. */
async function newPlayer(name: string): Promise<OnlineBackend> {
  const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
  const tag = Math.random().toString(36).slice(2, 8);
  expect(await backend.signUp(`${name}-${tag}@example.com`, 'correct-horse-9', `${name}_${tag}`)).toBe(false);
  return backend;
}

/** Expects `promise` to fail with an OnlineError carrying `code`. */
async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof OnlineError && e.code === code);
}

/** Starts a ranked match: `a` creates it as Dark, `b` joins. Returns game 1. */
async function startMatch(a: OnlineBackend, b: OnlineBackend): Promise<OnlineGame> {
  const created = await a.send({ action: 'create', side: 0, mode: 'ranked' });
  expect(created).toMatchObject({ mode: 'ranked', status: 'waiting', clock_ms: [RANKED.baseMs, RANKED.baseMs], increment_ms: RANKED.incrementMs });
  return b.send({ action: 'join', code: created.code });
}

/** `loser` resigns `game`; returns the match's next game as the loser sees it, or null when the match is over. */
async function lose(loser: OnlineBackend, game: OnlineGame): Promise<OnlineGame | null> {
  const ended = await loser.send({ action: 'resign', gameId: game.id });
  expect(ended.status).toBe('finished');
  return ended.next_game ? loser.getGame(ended.next_game) : null;
}

describe.skipIf(!url || !anonKey || !serviceKey)('ranked matches on Supabase', () => {
  it('plays a match game by game and rates it once, when it is decided', async () => {
    const alice = await newPlayer('alice');
    const bob = await newPlayer('bob');
    const aliceId = alice.user()!.id;
    const bobId = bob.user()!.id;

    const game1 = await startMatch(alice, bob);
    expect(game1).toMatchObject({ status: 'active', dark: aliceId, light: bobId, match_game: 1 });
    const matchId = game1.match_id!;
    expect(await bob.getMatch(matchId)).toMatchObject({
      status: 'active', player_a: aliceId, player_b: bobId, a_first_side: 0, games_played: 0, points: [0, 0], current_game: game1.id,
    });

    // Live updates carry the next game, so a watching browser can follow it.
    const seen: OnlineGame[] = [];
    const stop = alice.watch(game1.id, (g) => seen.push(g));
    await new Promise((r) => setTimeout(r, 1500));

    // Game 1: Bob plays a turn, then resigns. Alice leads 1–0 and nobody's rating moves yet.
    let g = await alice.send({ action: 'move', gameId: game1.id, seq: 0, move: legalMoves(replay([]))[0] });
    g = await alice.send({ action: 'move', gameId: g.id, seq: 1, move: legalMoves(replay(g.moves))[0] });
    const game2 = (await lose(bob, g))!;
    expect(game2).toMatchObject({
      status: 'active', mode: 'ranked', match_id: matchId, match_game: 2, dark: bobId, light: aliceId,
      move_count: 0, clock_ms: [RANKED.baseMs, RANKED.baseMs], code: '',
    });
    expect((await alice.getGame(game1.id))!).toMatchObject({ status: 'finished', next_game: game2.id, rating_delta: null });
    expect(await alice.getMatch(matchId)).toMatchObject({ status: 'active', games_played: 1, points: [2, 0], current_game: game2.id, rating_delta: null });
    const start = Date.now();
    while (!seen.some((x) => x.next_game === game2.id) && Date.now() - start < 5000) await new Promise((r) => setTimeout(r, 50));
    stop();
    expect(seen.some((x) => x.next_game === game2.id)).toBe(true);
    let [pa] = await alice.profiles([aliceId]);
    expect(pa).toMatchObject({ rating: 1200, games_played: 0 });

    // Only the players' own moves are accepted in game 2, by colour: Bob is Dark now.
    await expectCode(alice.send({ action: 'move', gameId: game2.id, seq: 0, move: legalMoves(replay([]))[0] }), 'forbidden');

    // Games 2 and 3: Bob loses both. 3–0 ends the match; it is rated once, by 16.
    const game3 = (await lose(bob, game2))!;
    expect(game3).toMatchObject({ match_game: 3, dark: aliceId, light: bobId });
    expect(await lose(bob, game3)).toBeNull();
    expect(await bob.getMatch(matchId)).toMatchObject({
      status: 'finished', games_played: 3, points: [6, 0], result: { winner: 'a' }, rating_delta: [16, -16], current_game: game3.id,
    });
    [pa] = await alice.profiles([aliceId]);
    const [pb] = await bob.profiles([bobId]);
    expect(pa).toMatchObject({ rating: 1216, games_played: 1, wins: 1 });
    expect(pb).toMatchObject({ rating: 1184, games_played: 1, losses: 1 });
    expect(await alice.myOpenGames(10)).toEqual([]);
  }, 60_000);

  it('counts a ranked game lost on time and lets a player concede the match', async () => {
    const carol = await newPlayer('carol');
    const dave = await newPlayer('dave');
    const game1 = await startMatch(carol, dave);

    // Carol (Dark) lets her 10 minutes run out: Dave claims game 1 on time.
    const admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    const past = new Date(Date.parse(game1.turn_started_at) - RANKED.baseMs - (CLOCK_GRACE_SECONDS + 5) * 1000).toISOString();
    expect((await admin.from('games').update({ turn_started_at: past }).eq('id', game1.id)).error).toBeNull();
    await expectCode(carol.send({ action: 'move', gameId: game1.id, seq: 0, move: legalMoves(replay([]))[0] }), 'conflict');
    const ended = (await dave.getGame(game1.id))!;
    expect(ended).toMatchObject({ status: 'finished', result: { winner: 1, reason: 'timeout' } });
    expect(await dave.getMatch(game1.match_id!)).toMatchObject({ status: 'active', points: [0, 2] });

    // Game 2 starts with fresh clocks; Carol concedes the whole match from there.
    const game2 = (await carol.getGame(ended.next_game!))!;
    expect(Date.parse(game2.turn_started_at)).toBeGreaterThan(Date.now() - 60_000);
    const conceded = await carol.send({ action: 'resign', gameId: game2.id, match: true });
    expect(conceded).toMatchObject({ status: 'finished', next_game: null });
    expect(await dave.getMatch(game1.match_id!)).toMatchObject({ status: 'finished', points: [0, 4], result: { winner: 'b' }, rating_delta: [-16, 16] });
  }, 60_000);

  it('keeps matches read-only for browsers', async () => {
    const erin = await newPlayer('erin');
    const frank = await newPlayer('frank');
    const game = await startMatch(erin, frank);
    const raw = createClient(url!, anonKey!);
    await raw.from('matches').update({ points: [6, 0], status: 'finished' }).eq('id', game.match_id!);
    await raw.from('matches').insert({ player_a: erin.user()!.id, player_b: frank.user()!.id, a_first_side: 0 });
    expect(await erin.getMatch(game.match_id!)).toMatchObject({ status: 'active', points: [0, 0] });
    const ownRpc = await raw.rpc('start_game', { p_game: game.id, p_seat: 'dark', p_user: frank.user()!.id });
    expect(ownRpc.error).not.toBeNull();
    const rate = await raw.rpc('rate_pair', { p_x: erin.user()!.id, p_y: frank.user()!.id, p_score: 1 });
    expect(rate.error).not.toBeNull();
    const [e] = await erin.profiles([erin.user()!.id]);
    expect(e.rating).toBe(1200);
  }, 30_000);
});
