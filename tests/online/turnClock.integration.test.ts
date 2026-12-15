/**
 * The turn clock on a real Supabase stack: the database restarts the clock
 * when a sow ends a turn, browsers can read it, and a run-out clock ends the
 * game as a rated loss on time. Needs the same settings as
 * security.integration.test.ts (including SUPABASE_TEST_SERVICE_KEY, used to
 * move a game's clock back instead of waiting five minutes).
 */
import { createClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { legalMoves } from '../../src/core';
import { OnlineError, createSupabaseBackend, type OnlineBackend } from '../../src/online/backend';
import { replay } from '../../src/online/protocol';
import { TURN_GRACE_SECONDS, TURN_SECONDS } from '../../src/online/turnClock';

const url = import.meta.env.SUPABASE_TEST_URL as string | undefined;
const anonKey = import.meta.env.SUPABASE_TEST_ANON_KEY as string | undefined;
const serviceKey = import.meta.env.SUPABASE_TEST_SERVICE_KEY as string | undefined;

if (import.meta.env.SUPABASE_TEST_REQUIRED && (!url || !anonKey || !serviceKey)) {
  throw new Error('SUPABASE_TEST_REQUIRED is set but SUPABASE_TEST_URL / SUPABASE_TEST_ANON_KEY / SUPABASE_TEST_SERVICE_KEY are missing.');
}

/** Creates a backend signed in as a brand-new account. */
async function newPlayer(name: string): Promise<OnlineBackend> {
  const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
  const tag = Math.random().toString(36).slice(2, 8);
  expect(await backend.signUp(`${name}-${tag}@example.com`, 'correct-horse-9', `${name}_${tag}`)).toBe(false);
  return backend;
}

describe.skipIf(!url || !anonKey || !serviceKey)('online turn clock', () => {
  it('restarts on each sow and ends a run-out game as a rated loss on time', async () => {
    const alice = await newPlayer('alice');
    const bob = await newPlayer('bob');
    const created = await alice.send({ action: 'create', side: 0 });
    let game = await bob.send({ action: 'join', code: created.code });
    const started = game.turn_started_at;
    expect(Date.parse(started)).toBeGreaterThan(Date.now() - 60_000);

    // Too early to claim.
    await expect(bob.send({ action: 'timeout', gameId: game.id }))
      .rejects.toSatisfy((e: unknown) => e instanceof OnlineError && e.code === 'conflict');

    game = await alice.send({ action: 'move', gameId: game.id, seq: 0, move: legalMoves(replay(game.moves))[0] });
    expect(game.turn_started_at).toBe(started);
    game = await alice.send({ action: 'move', gameId: game.id, seq: 1, move: legalMoves(replay(game.moves))[0] });
    expect(Date.parse(game.turn_started_at)).toBeGreaterThan(Date.parse(started));
    // Browsers read the clock from the table like any other column.
    expect((await alice.getGame(game.id))!.turn_started_at).toBe(game.turn_started_at);

    // Bob (Light) is to move; wind his clock back past the limit.
    const admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    const past = new Date(Date.now() - (TURN_SECONDS + TURN_GRACE_SECONDS + 5) * 1000).toISOString();
    expect((await admin.from('games').update({ turn_started_at: past }).eq('id', game.id)).error).toBeNull();

    // His late move is refused and loses on time.
    await expect(bob.send({ action: 'move', gameId: game.id, seq: 2, move: legalMoves(replay(game.moves))[0] }))
      .rejects.toSatisfy((e: unknown) => e instanceof OnlineError && e.code === 'conflict');
    const ended = (await alice.getGame(game.id))!;
    expect(ended).toMatchObject({ status: 'finished', move_count: 2, result: { winner: 0, reason: 'timeout' }, rating_delta: [16, -16] });
    const [a] = await alice.profiles([alice.user()!.id]);
    expect(a).toMatchObject({ rating: 1216, wins: 1 });
  }, 30_000);

  it('lets the waiting player end the game once the clock runs out', async () => {
    const alice = await newPlayer('alice');
    const bob = await newPlayer('bob');
    const created = await alice.send({ action: 'create', side: 0 });
    const game = await bob.send({ action: 'join', code: created.code });
    const admin = createClient(url!, serviceKey!, { auth: { persistSession: false } });
    const past = new Date(Date.now() - (TURN_SECONDS + TURN_GRACE_SECONDS + 5) * 1000).toISOString();
    await admin.from('games').update({ turn_started_at: past }).eq('id', game.id);
    const ended = await bob.send({ action: 'timeout', gameId: game.id });
    expect(ended).toMatchObject({ status: 'finished', result: { winner: 1, reason: 'timeout' } });
  }, 30_000);
});
