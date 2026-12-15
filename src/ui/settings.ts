/**
 * Game-mode settings shared by the controller and the side panel:
 * hot-seat or versus the computer, which side the human plays, AI strength.
 */
import type { Player } from '../core';
import type { AiLevel } from '../ai/client';

/** How the two seats are filled. */
export type GameMode = 'hotseat' | 'ai';

/** User-selectable options for the current session. */
export interface Settings {
  mode: GameMode;
  /** The side the human plays in 'ai' mode. */
  humanSide: Player;
  level: AiLevel;
}

/** Settings used on first load. */
export const DEFAULT_SETTINGS: Settings = { mode: 'ai', humanSide: 0, level: 'medium' };

/** True if `player` is controlled by the computer under `settings`. */
export function isComputer(settings: Settings, player: Player): boolean {
  return settings.mode === 'ai' && player !== settings.humanSide;
}
