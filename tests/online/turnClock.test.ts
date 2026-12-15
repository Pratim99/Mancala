/**
 * The 5-minute turn clock of online games (server/game/service.ts): a late
 * move loses on time, either player can end a game whose clock ran out, and
 * the clock runs per whole turn (placement and sow), restarting after a sow.
 */
import { describe, expect, it } from 'vitest';
import { legalMoves } from '../../src/core';
import { parseRequest } from '../../server/game/handler';
import { ServiceError, createGame, joinGame, playMove } from '../../server/game/service';
import { claimTimeout } from '../../server/game/timeout';
import { replay, type OnlineGame } from '../../src/online/protocol';
import { TURN_GRACE_SECONDS, TURN_SECONDS, turnTimeLeft, turnTimedOut } from '../../src/online/turnClock';
import { MemoryStore } from './memoryStore';

/** Expects `promise` to reject with a ServiceError carrying `code`. */
async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof ServiceError && e.code === code);
}

/** Creates a store with an active game: alice is Dark, bob is Light. */
async function activeGame(): Promise<{ store: MemoryStore; game: OnlineGame }> {
  const store = new MemoryStore();
  const created = await createGame(store, 'alice', 0);
  return { store, game: await joinGame(store, 'bob', created.code) };
}

/** A clock reading `seconds` after the current turn of `game` began. */
function after(game: OnlineGame, seconds: number): () => number {
  return () => Date.parse(game.turn_started_at) + seconds * 1000;
}

/** The first legal half-move in `game`. */
function firstMove(game: OnlineGame) {
  return legalMoves(replay(game.moves))[0];
}

const LATE = TURN_SECONDS + TURN_GRACE_SECONDS + 1;

describe('turn clock', () => {
  it('gives each player 5 minutes per turn, with a few seconds of grace', () => {
    expect(TURN_SECONDS).toBe(300);
    const game = { turn_started_at: '2026-12-15T12:00:00.000Z' };
    const start = Date.parse(game.turn_started_at);
    expect(turnTimeLeft(game, start + 60_000)).toBe(240_000);
    expect(turnTimedOut(game, start + TURN_SECONDS * 1000)).toBe(false);
    expect(turnTimedOut(game, start + (TURN_SECONDS + TURN_GRACE_SECONDS) * 1000)).toBe(false);
    expect(turnTimedOut(game, start + LATE * 1000)).toBe(true);
  });

  it('starts when the second player joins and runs over the whole turn', async () => {
    const { store, game } = await activeGame();
    expect(game.turn_started_at).toBeTruthy();
    // Placing does not restart the clock; the sow that ends the turn does.
    const placed = await playMove(store, 'alice', game.id, 0, firstMove(game), after(game, 100));
    expect(placed.turn_started_at).toBe(game.turn_started_at);
    await new Promise((r) => setTimeout(r, 5));
    const sown = await playMove(store, 'alice', game.id, 1, firstMove(placed), after(game, 200));
    expect(sown.to_move).toBe(1);
    expect(Date.parse(sown.turn_started_at)).toBeGreaterThan(Date.parse(game.turn_started_at));
  });

  it('refuses a late move and ends the game as a loss on time', async () => {
    const { store, game } = await activeGame();
    await expectCode(playMove(store, 'alice', game.id, 0, firstMove(game), after(game, LATE)), 'conflict');
    const ended = store.games.get(game.id)!;
    expect(ended).toMatchObject({ status: 'finished', move_count: 0, result: { winner: 1, reason: 'timeout' } });
  });

  it('lets either seated player end a game once the clock has run out, and nobody before', async () => {
    const { store, game } = await activeGame();
    await expectCode(claimTimeout(store, 'bob', game.id, after(game, TURN_SECONDS)), 'conflict');
    await expectCode(claimTimeout(store, 'carol', game.id, after(game, LATE)), 'forbidden');
    expect(store.games.get(game.id)!.status).toBe('active');

    // The player who ran out of time may ask too (their browser does, when the countdown ends).
    const ended = await claimTimeout(store, 'alice', game.id, after(game, LATE));
    expect(ended).toMatchObject({ status: 'finished', result: { winner: 1, reason: 'timeout' } });
    await expectCode(claimTimeout(store, 'bob', game.id, after(game, LATE)), 'conflict');
  });

  it('times out the player to move, not the one who asks', async () => {
    const { store, game } = await activeGame();
    let g = await playMove(store, 'alice', game.id, 0, firstMove(game));
    g = await playMove(store, 'alice', game.id, 1, firstMove(g));
    expect(g.to_move).toBe(1);
    const ended = await claimTimeout(store, 'alice', game.id, after(g, LATE));
    expect(ended.result).toEqual({ winner: 0, reason: 'timeout' });
  });

  it('accepts the timeout request in the HTTP protocol', () => {
    expect(parseRequest({ action: 'timeout', gameId: 'g1' })).toEqual({ action: 'timeout', gameId: 'g1' });
    expect(parseRequest({ action: 'timeout' })).toBeNull();
  });
});
