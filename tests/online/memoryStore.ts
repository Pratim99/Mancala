/**
 * In-memory GameStore for unit tests: behaves like the database's guarded
 * updates (seat only if open, commit only if move_count still matches) but
 * keeps no ratings.
 */
import type { Move, Player } from '../../src/core';
import type { OnlineGame, OnlineResult } from '../../src/online/protocol';
import type { GameStore, NewGame } from '../../server/game/service';

/** A GameStore over a Map, with the rows exposed for assertions. */
export class MemoryStore implements GameStore {
  readonly games = new Map<string, OnlineGame>();
  private nextId = 1;

  /** Inserts a waiting game unless its code is taken. */
  async insertGame(game: NewGame): Promise<OnlineGame | 'code_taken'> {
    if ([...this.games.values()].some((g) => g.code === game.code)) return 'code_taken';
    const now = new Date().toISOString();
    const row: OnlineGame = {
      id: `g${this.nextId++}`, status: 'waiting', moves: [], move_count: 0, to_move: 0, turn_started_at: now,
      result: null, rating_delta: null, created_at: now, updated_at: now, ...game,
    };
    this.games.set(row.id, row);
    return structuredClone(row);
  }

  /** Loads by id. */
  async getGame(id: string): Promise<OnlineGame | null> {
    const g = this.games.get(id);
    return g ? structuredClone(g) : null;
  }

  /** Loads by code. */
  async getGameByCode(code: string): Promise<OnlineGame | null> {
    const g = [...this.games.values()].find((x) => x.code === code);
    return g ? structuredClone(g) : null;
  }

  /** Seats a player if the game is waiting and the seat is open. */
  async seatPlayer(id: string, seat: 'dark' | 'light', userId: string): Promise<OnlineGame | null> {
    const g = this.games.get(id);
    if (!g || g.status !== 'waiting' || g[seat] !== null) return null;
    g[seat] = userId;
    g.status = 'active';
    g.turn_started_at = new Date().toISOString();
    return structuredClone(g);
  }

  /** Appends a move / ends the game if move_count still matches. */
  async commit(id: string, expected: number, move: Move | null, toMove: Player, result: OnlineResult | null): Promise<OnlineGame | null> {
    const g = this.games.get(id);
    if (!g || g.status !== 'active' || g.move_count !== expected) return null;
    if (move) {
      g.moves.push(move);
      g.move_count++;
      // A sow completes a turn and starts the next player's clock.
      if (move.kind === 'sow') g.turn_started_at = new Date().toISOString();
    }
    g.to_move = toMove;
    if (result) {
      g.result = result;
      g.status = 'finished';
    }
    return structuredClone(g);
  }

  /** Aborts a waiting game. */
  async abort(id: string): Promise<OnlineGame | null> {
    const g = this.games.get(id);
    if (!g || g.status !== 'waiting') return null;
    g.status = 'aborted';
    return structuredClone(g);
  }
}
