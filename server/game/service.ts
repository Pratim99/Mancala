/**
 * The rules of online play, independent of any database or web framework:
 * creating a game, joining it by invite code, playing a half-move, resigning
 * and cancelling. Every move is replayed through the shared rules engine
 * before it is stored, so a modified browser cannot cheat.
 *
 * Storage is reached only through the GameStore interface, which keeps this
 * file unit-testable with an in-memory store (tests/online/service.test.ts)
 * and lets the database layer change without touching the rules.
 */
import { applyMove, isLegal, opponent, type Move, type Player } from '../../src/core';
import {
  CODE_ALPHABET, CODE_LENGTH, normalizeCode, replay, sideOf, toOnlineResult,
  type GameErrorCode, type OnlineGame, type OnlineResult,
} from '../../src/online/protocol';
import { turnTimedOut } from '../../src/online/turnClock';

/** The fields needed to insert a new waiting game. */
export interface NewGame {
  code: string;
  created_by: string;
  dark: string | null;
  light: string | null;
}

/** Persistence used by the service. Every method is a single atomic operation. */
export interface GameStore {
  /** Inserts a waiting game; returns 'code_taken' if the invite code already exists. */
  insertGame(game: NewGame): Promise<OnlineGame | 'code_taken'>;
  /** Loads a game by id, or null. */
  getGame(id: string): Promise<OnlineGame | null>;
  /** Loads a game by invite code, or null. */
  getGameByCode(code: string): Promise<OnlineGame | null>;
  /**
   * Seats `userId` in the empty `seat` and starts the game (and Dark's turn
   * clock), only if it is still waiting with that seat open.
   */
  seatPlayer(id: string, seat: 'dark' | 'light', userId: string): Promise<OnlineGame | null>;
  /**
   * Appends `move` (or nothing, for a resignation or timeout) to an active
   * game whose move_count is still `expected`, restarting the turn clock when
   * a sow completes a turn; ends the game and updates ratings when `result`
   * is given. Returns null if the game changed in the meantime.
   */
  commit(id: string, expected: number, move: Move | null, toMove: Player, result: OnlineResult | null): Promise<OnlineGame | null>;
  /** Marks a waiting game as aborted. Returns null if it is no longer waiting. */
  abort(id: string): Promise<OnlineGame | null>;
}

/** An expected failure, reported to the browser with an HTTP status and error code. */
export class ServiceError extends Error {
  /** Creates an error with a machine-readable `code` and a human-readable message. */
  constructor(readonly code: GameErrorCode, message: string) {
    super(message);
    this.name = 'ServiceError';
  }
}

/** The current time in milliseconds; injectable so tests can move the clock. */
export type Clock = () => number;

/** Source of random numbers in [0, 1); injectable so tests are repeatable. */
export type RandomSource = () => number;

/** Cryptographically strong default RandomSource. */
export const secureRandom: RandomSource = () => {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] / 2 ** 32;
};

/** Makes a random invite code from CODE_ALPHABET. */
export function makeCode(random: RandomSource = secureRandom): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[Math.floor(random() * CODE_ALPHABET.length)];
  return code;
}

/** How many times to retry when a fresh invite code collides or a write races. */
const MAX_ATTEMPTS = 5;

/** Loads a game or throws not_found. */
export async function mustGet(store: GameStore, id: string): Promise<OnlineGame> {
  const game = await store.getGame(id);
  if (!game) throw new ServiceError('not_found', 'That game does not exist.');
  return game;
}

/** Creates a waiting game with `userId` seated as `side`, under a fresh invite code. */
export async function createGame(
  store: GameStore, userId: string, side: Player, random: RandomSource = secureRandom,
): Promise<OnlineGame> {
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    const inserted = await store.insertGame({
      code: makeCode(random),
      created_by: userId,
      dark: side === 0 ? userId : null,
      light: side === 1 ? userId : null,
    });
    if (inserted !== 'code_taken') return inserted;
  }
  throw new ServiceError('server_error', 'Could not create a unique invite code; please try again.');
}

/**
 * Joins the game with invite code `rawCode` in its open seat. Joining a game
 * you are already seated in simply returns it, so a reloaded page can rejoin.
 */
export async function joinGame(store: GameStore, userId: string, rawCode: string): Promise<OnlineGame> {
  const code = normalizeCode(rawCode);
  if (!code) throw new ServiceError('bad_request', 'Invite codes are 6 letters and digits.');
  const game = await store.getGameByCode(code);
  if (!game) throw new ServiceError('not_found', 'No game has that invite code.');
  if (sideOf(game, userId) !== null) return game;
  if (game.status !== 'waiting') throw new ServiceError('conflict', 'That game already has two players.');
  const seat = game.dark === null ? 'dark' : 'light';
  const joined = await store.seatPlayer(game.id, seat, userId);
  if (!joined) throw new ServiceError('conflict', 'Someone else joined that game first.');
  return joined;
}

/**
 * Plays one half-move for `userId`. `seq` is the number of half-moves the
 * player's browser had seen; a mismatch means it is out of date (conflict).
 * A move that arrives after the player's turn clock ran out is refused and
 * ends the game as a loss on time instead.
 */
export async function playMove(
  store: GameStore, userId: string, gameId: string, seq: number, move: Move, now: Clock = Date.now,
): Promise<OnlineGame> {
  const game = await mustGet(store, gameId);
  const side = sideOf(game, userId);
  if (side === null) throw new ServiceError('forbidden', 'You are not playing in this game.');
  if (game.status !== 'active') throw new ServiceError('conflict', `The game is ${game.status}.`);
  if (seq !== game.move_count) throw new ServiceError('conflict', 'Your board is out of date; it will refresh.');
  const state = replay(game.moves);
  if (state.toMove !== side) throw new ServiceError('forbidden', 'It is not your turn.');
  if (turnTimedOut(game, now())) {
    await store.commit(game.id, game.move_count, null, game.to_move, { winner: opponent(side), reason: 'timeout' });
    throw new ServiceError('conflict', 'Your time for this turn ran out, so the game is over.');
  }
  if (!isLegal(state, move)) throw new ServiceError('illegal_move', 'That move is not legal.');
  const next = applyMove(state, move);
  const result = next.result ? toOnlineResult(next.result) : null;
  const saved = await store.commit(game.id, seq, move, next.toMove, result);
  if (!saved) throw new ServiceError('conflict', 'The game changed; it will refresh.');
  return saved;
}

/** Resigns an active game for `userId`; the opponent wins. Retries if a move lands at the same moment. */
export async function resign(store: GameStore, userId: string, gameId: string): Promise<OnlineGame> {
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    const game = await mustGet(store, gameId);
    const side = sideOf(game, userId);
    if (side === null) throw new ServiceError('forbidden', 'You are not playing in this game.');
    if (game.status !== 'active') throw new ServiceError('conflict', `The game is ${game.status}.`);
    const saved = await store.commit(game.id, game.move_count, null, game.to_move, { winner: opponent(side), reason: 'resign' });
    if (saved) return saved;
  }
  throw new ServiceError('conflict', 'Could not resign; please try again.');
}

/** Cancels a game nobody has joined yet. Only its creator may do this. */
export async function cancelGame(store: GameStore, userId: string, gameId: string): Promise<OnlineGame> {
  const game = await mustGet(store, gameId);
  if (game.created_by !== userId) throw new ServiceError('forbidden', 'Only the player who created a game can cancel it.');
  if (game.status !== 'waiting') throw new ServiceError('conflict', 'Only a game that has not started can be cancelled.');
  const aborted = await store.abort(game.id);
  if (!aborted) throw new ServiceError('conflict', 'Someone joined just now; the game has started.');
  return aborted;
}
