/**
 * Unit tests for online play's server rules (server/game) and the shared
 * protocol helpers, using an in-memory store. No network or database needed.
 */
import { describe, expect, it } from 'vitest';
import { legalMoves, type Move } from '../../src/core';
import { handleRequest, parseRequest } from '../../server/game/handler';
import {
  ServiceError, cancelGame, createGame, joinGame, makeCode, playMove, resign,
} from '../../server/game/service';
import {
  CODE_ALPHABET, isNewer, normalizeCode, parseMove, replay, sameMove, sideOf, type OnlineGame,
} from '../../src/online/protocol';
import { MemoryStore } from './memoryStore';

/** Expects `promise` to reject with a ServiceError carrying `code`. */
async function expectCode(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toSatisfy((e: unknown) => e instanceof ServiceError && e.code === code);
}

/** Creates a store with an active game: alice is Dark, bob is Light. */
async function activeGame(): Promise<{ store: MemoryStore; game: OnlineGame }> {
  const store = new MemoryStore();
  const created = await createGame(store, 'alice', 0);
  const game = await joinGame(store, 'bob', created.code);
  return { store, game };
}

/** Plays `n` half-moves, each by whoever is to move, choosing the first legal move. */
async function playFirstMoves(store: MemoryStore, game: OnlineGame, n: number): Promise<OnlineGame> {
  for (let i = 0; i < n; i++) {
    const state = replay(game.moves);
    const user = state.toMove === 0 ? 'alice' : 'bob';
    game = await playMove(store, user, game.id, game.move_count, legalMoves(state)[0]);
  }
  return game;
}

describe('protocol helpers', () => {
  it('normalises invite codes and rejects bad ones', () => {
    expect(normalizeCode('k7q 2zp')).toBe('K7Q2ZP');
    expect(normalizeCode('K7Q-2ZP')).toBe('K7Q2ZP');
    expect(normalizeCode('K7Q2Z')).toBeNull();
    expect(normalizeCode('K7Q2Z0')).toBeNull(); // 0 is not in the alphabet
  });

  it('makes codes from the alphabet only', () => {
    let seed = 0.1;
    const code = makeCode(() => (seed = (seed * 9301 + 0.49297) % 1));
    expect(code).toHaveLength(6);
    for (const ch of code) expect(CODE_ALPHABET).toContain(ch);
  });

  it('parses only well-formed moves into fresh objects', () => {
    expect(parseMove({ kind: 'place', cell: 3, extra: 1 })).toEqual({ kind: 'place', cell: 3 });
    expect(parseMove({ kind: 'sow', from: 44, dir: [-1, 1] })).toEqual({ kind: 'sow', from: 44, dir: [-1, 1] });
    expect(parseMove({ kind: 'sow', from: 44, dir: [2, 0] })).toBeNull();
    expect(parseMove({ kind: 'place', cell: '3' })).toBeNull();
    expect(parseMove(null)).toBeNull();
  });

  it('compares moves and snapshots', () => {
    const a: Move = { kind: 'sow', from: 5, dir: [0, 1] };
    expect(sameMove(a, { kind: 'sow', from: 5, dir: [0, 1] })).toBe(true);
    expect(sameMove(a, { kind: 'place', cell: 5 })).toBe(false);
    const g = { id: 'x', move_count: 3, status: 'active' } as OnlineGame;
    expect(isNewer({ ...g, move_count: 4 }, g)).toBe(true);
    expect(isNewer({ ...g, move_count: 2 }, g)).toBe(false);
    expect(isNewer({ ...g, status: 'finished' }, g)).toBe(true);
    expect(isNewer(g, g)).toBe(false);
    expect(sideOf({ dark: 'a', light: 'b' }, 'b')).toBe(1);
    expect(sideOf({ dark: 'a', light: 'b' }, 'c')).toBeNull();
  });
});

describe('game service', () => {
  it('creates a waiting game and seats the joiner in the open seat', async () => {
    const store = new MemoryStore();
    const created = await createGame(store, 'alice', 1);
    expect(created).toMatchObject({ status: 'waiting', dark: null, light: 'alice' });
    const joined = await joinGame(store, 'bob', created.code.toLowerCase());
    expect(joined).toMatchObject({ status: 'active', dark: 'bob', light: 'alice' });
  });

  it('retries when an invite code is already taken', async () => {
    const store = new MemoryStore();
    let n = 0;
    const seq = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];
    const random = () => seq[n++];
    const a = await createGame(store, 'alice', 0, random);
    n = 0;
    const b = await createGame(store, 'bob', 0, random);
    expect(a.code).not.toBe(b.code);
  });

  it('lets a seated player rejoin but turns a third player away', async () => {
    const { store, game } = await activeGame();
    expect((await joinGame(store, 'alice', game.code)).id).toBe(game.id);
    await expectCode(joinGame(store, 'carol', game.code), 'conflict');
    await expectCode(joinGame(store, 'carol', 'ZZZZZZ'), 'not_found');
    await expectCode(joinGame(store, 'carol', 'nope'), 'bad_request');
  });

  it('accepts legal moves in turn and refuses everything else', async () => {
    const { store, game } = await activeGame();
    const first = legalMoves(replay([]))[0];
    await expectCode(playMove(store, 'bob', game.id, 0, first), 'forbidden');
    await expectCode(playMove(store, 'carol', game.id, 0, first), 'forbidden');
    await expectCode(playMove(store, 'alice', game.id, 0, { kind: 'place', cell: 45 }), 'illegal_move');
    await expectCode(playMove(store, 'alice', game.id, 1, first), 'conflict');
    await expectCode(playMove(store, 'alice', 'missing', 0, first), 'not_found');

    const after = await playFirstMoves(store, game, 6);
    expect(after.move_count).toBe(6);
    expect(after.to_move).toBe(replay(after.moves).toMove);
  });

  it('refuses moves in a game that has not started', async () => {
    const store = new MemoryStore();
    const g = await createGame(store, 'alice', 0);
    await expectCode(playMove(store, 'alice', g.id, 0, legalMoves(replay([]))[0]), 'conflict');
  });

  it('plays a whole game to a rules result', async () => {
    const { store, game } = await activeGame();
    let g = game;
    while (g.status === 'active') g = await playFirstMoves(store, g, 1);
    expect(g.status).toBe('finished');
    expect(g.result).toEqual(replay(g.moves).result);
  });

  it('records a resignation as a win for the opponent', async () => {
    const { store, game } = await activeGame();
    const g = await resign(store, 'alice', game.id);
    expect(g).toMatchObject({ status: 'finished', result: { winner: 1, reason: 'resign' } });
    await expectCode(resign(store, 'bob', game.id), 'conflict');
    await expectCode(resign(store, 'carol', game.id), 'forbidden');
  });

  it('lets only the creator cancel, and only before anyone joins', async () => {
    const store = new MemoryStore();
    const g = await createGame(store, 'alice', 0);
    await expectCode(cancelGame(store, 'bob', g.id), 'forbidden');
    expect(await cancelGame(store, 'alice', g.id)).toMatchObject({ status: 'aborted' });
    const { store: s2, game } = await activeGame();
    await expectCode(cancelGame(s2, 'alice', game.id), 'conflict');
  });
});

describe('game function HTTP handler', () => {
  /** Sends `body` to the handler as `user` (null = no token). */
  async function call(store: MemoryStore, user: string | null, body: unknown, method = 'POST'): Promise<{ status: number; json: any }> {
    const req = new Request('http://local/game', {
      method,
      headers: user ? { Authorization: `Bearer token-${user}` } : {},
      body: method === 'POST' ? JSON.stringify(body) : undefined,
    });
    const res = await handleRequest(req, {
      store,
      authenticate: async (t) => (t.startsWith('token-') ? t.slice(6) : null),
    });
    return { status: res.status, json: res.status === 204 ? null : await res.json() };
  }

  it('answers CORS preflight and requires sign-in', async () => {
    const store = new MemoryStore();
    expect((await call(store, null, null, 'OPTIONS')).status).toBe(204);
    const anon = await call(store, null, { action: 'create', side: 0 });
    expect(anon).toMatchObject({ status: 401, json: { error: { code: 'unauthorized' } } });
  });

  it('runs a create / join / move round trip', async () => {
    const store = new MemoryStore();
    const created = await call(store, 'alice', { action: 'create', side: 0 });
    expect(created.status).toBe(200);
    const joined = await call(store, 'bob', { action: 'join', code: created.json.game.code });
    expect(joined.json.game.status).toBe('active');
    const move = legalMoves(replay([]))[0];
    const moved = await call(store, 'alice', { action: 'move', gameId: created.json.game.id, seq: 0, move });
    expect(moved.json.game.move_count).toBe(1);
    const wrong = await call(store, 'alice', { action: 'move', gameId: created.json.game.id, seq: 1, move: { kind: 'place', cell: 45 } });
    expect(wrong).toMatchObject({ status: 422, json: { error: { code: 'illegal_move' } } });
  });

  it('rejects malformed requests', async () => {
    const store = new MemoryStore();
    expect((await call(store, 'alice', { action: 'create', side: 2 })).status).toBe(400);
    expect((await call(store, 'alice', { action: 'fly' })).status).toBe(400);
    expect(parseRequest({ action: 'move', gameId: 'g', seq: -1, move: { kind: 'place', cell: 0 } })).toBeNull();
    expect(parseRequest({ action: 'resign', gameId: 'g' })).toEqual({ action: 'resign', gameId: 'g' });
  });
});
