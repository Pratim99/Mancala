/**
 * The turn clock of online games: each player has TURN_SECONDS for one whole
 * turn (placement and sow). The game server enforces it (server/game/timeout.ts
 * and playMove); the browser shows the countdown and asks the server to end a
 * game once the clock has run out. Shared by both, like protocol.ts.
 */
import type { OnlineGame } from './protocol';

/** Time each player has for one whole turn (placement and sow), in seconds. */
export const TURN_SECONDS = 5 * 60;

/**
 * Extra seconds the server allows past TURN_SECONDS before it counts a turn
 * as timed out, so a move sent in the last second is not lost to network delay.
 */
export const TURN_GRACE_SECONDS = 5;

/** Milliseconds left on the turn clock of the player to move at time `now` (negative once it has run out). */
export function turnTimeLeft(game: Pick<OnlineGame, 'turn_started_at'>, now: number): number {
  return Date.parse(game.turn_started_at) + TURN_SECONDS * 1000 - now;
}

/** True once the player to move has used up their turn clock plus the grace period. */
export function turnTimedOut(game: Pick<OnlineGame, 'turn_started_at'>, now: number): boolean {
  return turnTimeLeft(game, now) < -TURN_GRACE_SECONDS * 1000;
}
