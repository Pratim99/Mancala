/**
 * Build-time settings for online play. Vite reads them from the environment
 * (a local .env file, or repository variables in the GitHub deploy workflow):
 *
 *   VITE_SUPABASE_URL       e.g. https://abcdefgh.supabase.co
 *   VITE_SUPABASE_ANON_KEY  the project's public "anon" / "publishable" key
 *   VITE_TURNSTILE_SITE_KEY optional: Cloudflare Turnstile site key. When set,
 *                           the sign-in form shows the "are you human?" check
 *                           and Supabase Auth must have Turnstile turned on
 *                           with the matching secret key.
 *
 * All three values are public by design; the database's row-level security and
 * the game server function decide what a browser may do. When either is
 * missing, online play is simply hidden and the rest of the game works.
 */

/** Where the browser finds the online backend. */
export interface OnlineConfig {
  url: string;
  anonKey: string;
  /** Cloudflare Turnstile site key; when absent, sign-in shows no human check. */
  turnstileSiteKey?: string | null;
}

/** Reads the config from Vite's environment, or returns null if online play is not configured. */
function readConfig(): OnlineConfig | null {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  const turnstileSiteKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined) || null;
  return url && anonKey ? { url: url.replace(/\/+$/, ''), anonKey, turnstileSiteKey } : null;
}

/** The online config for this build, or null when online play is turned off. */
export const ONLINE_CONFIG: OnlineConfig | null = readConfig();
