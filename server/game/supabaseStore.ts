/**
 * GameStore backed by the Supabase database (see supabase/migrations). Uses a
 * service-role client, which bypasses row-level security, so it must only
 * ever run on the server. Ending a game and updating ratings happens inside
 * the commit_game_update SQL function, in one transaction.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Move, Player } from '../../src/core';
import type { OnlineGame, OnlineResult } from '../../src/online/protocol';
import type { GameStore, NewGame } from './service';

/** Postgres error code for a unique-constraint violation. */
const UNIQUE_VIOLATION = '23505';

/** Shape of a game id (a UUID). Anything else cannot name a game. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Throws a plain Error for an unexpected database failure (reported as server_error). */
function check(error: { message: string } | null): void {
  if (error) throw new Error(`database: ${error.message}`);
}

/** Creates a GameStore that reads and writes through `db` (a service-role client). */
export function supabaseStore(db: SupabaseClient): GameStore {
  /** Loads at most one game matching `column = value`. */
  const getBy = async (column: 'id' | 'code', value: string): Promise<OnlineGame | null> => {
    // Postgres rejects a malformed uuid with an error; that is simply "no such game".
    if (column === 'id' && !UUID.test(value)) return null;
    const { data, error } = await db.from('games').select('*').eq(column, value).maybeSingle();
    check(error);
    return data as OnlineGame | null;
  };

  return {
    /** Inserts a waiting game, reporting an invite-code collision as 'code_taken'. */
    async insertGame(game: NewGame) {
      const { data, error } = await db.from('games').insert(game).select('*').single();
      if (error?.code === UNIQUE_VIOLATION) return 'code_taken';
      check(error);
      return data as OnlineGame;
    },

    /** Loads a game by id. */
    getGame: (id) => getBy('id', id),

    /** Loads a game by invite code. */
    getGameByCode: (code) => getBy('code', code),

    /** Fills the open seat and starts the game and its turn clock, guarded so only one joiner can win the race. */
    async seatPlayer(id: string, seat: 'dark' | 'light', userId: string) {
      const now = new Date().toISOString();
      const { data, error } = await db.from('games')
        .update({ [seat]: userId, status: 'active', updated_at: now, turn_started_at: now })
        .eq('id', id).eq('status', 'waiting').is(seat, null)
        .select('*').maybeSingle();
      check(error);
      return data as OnlineGame | null;
    },

    /** Appends a move / ends the game through the atomic SQL function. */
    async commit(id: string, expected: number, move: Move | null, toMove: Player, result: OnlineResult | null) {
      const { data, error } = await db.rpc('commit_game_update', {
        p_game: id, p_expected: expected, p_move: move, p_to_move: toMove, p_result: result,
      });
      check(error);
      // A composite-returning function yields an object whose fields are all null when it returned NULL.
      const row = data as OnlineGame | null;
      return row && row.id ? row : null;
    },

    /** Aborts a game that is still waiting. */
    async abort(id: string) {
      const { data, error } = await db.from('games')
        .update({ status: 'aborted', updated_at: new Date().toISOString() })
        .eq('id', id).eq('status', 'waiting')
        .select('*').maybeSingle();
      check(error);
      return data as OnlineGame | null;
    },
  };
}
