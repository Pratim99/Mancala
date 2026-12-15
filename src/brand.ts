/**
 * The game's name and the text that goes with it, kept in one place so the
 * page, the panel, the board labels and saved settings all say the same thing.
 */

/** The game's name, as shown to players. */
export const GAME_NAME = 'Sown';

/** The one-line motto under the wordmark. */
export const GAME_TAGLINE = 'Sow the line, hold the wells';

/** Prefix for every key this game writes to localStorage. */
export const STORAGE_PREFIX = 'sown';

/**
 * Prefix used while the game was called "Sown". Saved settings under it
 * are carried over once so a returning player keeps their choices.
 */
export const LEGACY_STORAGE_PREFIX = 'five-wells';
