/**
 * Game-mode settings shared by the controller and the side panel:
 * hot-seat, versus the computer or online, which side the human plays
 * against the computer, and AI strength.
 */
import type { Player } from '../core';
import type { AiLevel } from '../ai/client';

/** How the two seats are filled: both at this screen, versus the computer, or against a player online. */
export type GameMode = 'hotseat' | 'ai' | 'online';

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
