/**
 * The browser's connection to the online backend: accounts, profiles and
 * the leaderboard, game requests, and live game updates.
 *
 * The UI talks only to the OnlineBackend interface. The Supabase
 * implementation below is created with a dynamic import, so supabase-js
 * (about 50 KB gzipped) is downloaded only when a player opens online play.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { OnlineConfig } from './config';
import type { GameMode, OnlineMatch } from './match';
import type { SeekStatus } from './matchmaking';
import type { GameErrorCode, GameRequest, GameResponse, OnlineGame, Profile } from './protocol';

/** The reply to a matchmaking request: the game once paired, or the search's status (null: not searching). */
export type SeekReply = { game: OnlineGame } | { seeking: SeekStatus | null };

/** The signed-in account. */
export interface AuthUser {
  id: string;
  email: string | null;
}

/** A failed online request, with a message fit to show the player. */
export class OnlineError extends Error {
  /** Creates an error; `code` is the server's error code or 'network'. */
  constructor(readonly code: GameErrorCode | 'network' | 'auth', message: string) {
    super(message);
    this.name = 'OnlineError';
  }
}

/** Everything the UI needs from the online service. */
export interface OnlineBackend {
  /** The signed-in user, or null. */
  user(): AuthUser | null;
  /** Calls `listener` whenever the user signs in or out. Returns an unsubscribe function. */
  onAuthChange(listener: (user: AuthUser | null) => void): () => void;
  /**
   * Creates an account. Resolves to true if the player must confirm their
   * email before signing in. `captchaToken` is the Turnstile token, required
   * when the project has bot protection turned on.
   */
  signUp(email: string, password: string, username: string, captchaToken?: string): Promise<boolean>;
  /** Signs in with email and password (plus the Turnstile token when bot protection is on). */
  signIn(email: string, password: string, captchaToken?: string): Promise<void>;
  /** Signs out on this device. */
  signOut(): Promise<void>;
  /** Loads profiles by account id (unknown ids are skipped). */
  profiles(ids: string[]): Promise<Profile[]>;
  /** Changes the signed-in player's username. */
  rename(username: string): Promise<void>;
  /** The highest-rated players who have finished at least one game. */
  leaderboard(limit: number): Promise<Profile[]>;
  /** The signed-in player's unfinished games, most recently active first. */
  myOpenGames(limit: number): Promise<OnlineGame[]>;
  /** Loads one game, or null. */
  getGame(id: string): Promise<OnlineGame | null>;
  /** Loads one ranked match (score, players, result), or null. */
  getMatch(id: string): Promise<OnlineMatch | null>;
  /** Sends a request to the game server function and returns the updated game. */
  send(req: GameRequest): Promise<OnlineGame>;
  /**
   * Looks for an opponent (or, while already looking, checks in and tries
   * again). Resolves to the game once paired, otherwise to the search's status.
   */
  seek(mode: GameMode): Promise<SeekReply>;
  /** Stops looking for an opponent; resolves to the game if a pairing got there first. */
  unseek(): Promise<SeekReply>;
  /**
   * Stops looking for an opponent as the page closes: the request is sent in
   * the background and outlives the page. Best effort; the server also drops
   * players who stop checking in.
   */
  unseekOnExit(): void;
  /**
   * Calls `onMatched` with the game's id as soon as another player's request
   * pairs the signed-in player. Returns a function that stops listening.
   */
  watchQueue(onMatched: (gameId: string) => void): () => void;
  /**
   * Streams updates of one game to `onGame`: the current row as soon as the
   * live channel is connected (and again after every reconnect), then every
   * change. Returns a function that stops watching.
   */
  watch(gameId: string, onGame: (game: OnlineGame) => void): () => void;
}

/** Supabase Auth's error code when the Turnstile token is missing, used or invalid. */
const CAPTCHA_FAILED = 'captcha_failed';

/** Turns a Supabase auth error into an OnlineError with a friendly message. */
export function authError(err: { message: string; code?: string } | null): void {
  if (!err) return;
  if (err.code === CAPTCHA_FAILED) {
    throw new OnlineError('auth', 'The "are you human?" check failed or expired. Please complete it and try again.');
  }
  throw new OnlineError('auth', err.message || 'Sign-in failed.');
}

/** Throws an OnlineError for a failed database read. */
function readError(err: { message: string } | null): void {
  if (err) throw new OnlineError('network', `Could not reach the server (${err.message}).`);
}

/** Creates the Supabase-backed OnlineBackend (loads supabase-js on first use). */
export async function createSupabaseBackend(config: OnlineConfig): Promise<OnlineBackend> {
  const { createClient } = await import('@supabase/supabase-js');
  const client: SupabaseClient = createClient(config.url, config.anonKey, {
    auth: { persistSession: typeof localStorage !== 'undefined', autoRefreshToken: true, detectSessionInUrl: true },
  });
  const backend = new SupabaseBackend(client, config);
  await backend.ready;
  return backend;
}

/**
 * The columns of `games` a browser may read: every column except the private
 * invite code (the database refuses `select *` on games from browsers).
 */
const GAME_COLUMNS = 'id, status, dark, light, created_by, moves, move_count, to_move, turn_started_at, mode, clock_ms, increment_ms, '
  + 'match_id, match_game, next_game, result, rating_delta, created_at, updated_at';

/** OnlineBackend over a Supabase project (auth, PostgREST, Edge Function, Realtime). */
class SupabaseBackend implements OnlineBackend {
  private current: AuthUser | null = null;
  private accessToken: string | null = null;
  private readonly listeners = new Set<(user: AuthUser | null) => void>();
  /** Resolves once the stored session (if any) has been restored. */
  readonly ready: Promise<void>;

  /** Wraps `client`; restores any saved session and follows sign-in changes. */
  constructor(private readonly client: SupabaseClient, private readonly config: OnlineConfig) {
    let resolveReady: () => void = () => {};
    this.ready = new Promise((r) => { resolveReady = r; });
    client.auth.onAuthStateChange((_event, session) => {
      const next = session?.user ? { id: session.user.id, email: session.user.email ?? null } : null;
      this.accessToken = session?.access_token ?? null;
      const changed = next?.id !== this.current?.id;
      this.current = next;
      // Private channels authorise with the session token; keep it current.
      void client.realtime.setAuth(this.accessToken);
      resolveReady();
      if (changed) for (const l of this.listeners) l(next);
    });
  }

  /** Returns the signed-in user. */
  user(): AuthUser | null {
    return this.current;
  }

  /** Registers an auth listener. */
  onAuthChange(listener: (user: AuthUser | null) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Creates an account; the username travels as metadata and the database trigger stores it. */
  async signUp(email: string, password: string, username: string, captchaToken?: string): Promise<boolean> {
    const { data, error } = await this.client.auth.signUp({
      email,
      password,
      options: {
        data: { username },
        captchaToken,
        emailRedirectTo: typeof location === 'undefined' ? undefined : location.href.split('?')[0],
      },
    });
    authError(error);
    return !data.session;
  }

  /** Signs in with a password; Supabase checks the Turnstile token with Cloudflare first. */
  async signIn(email: string, password: string, captchaToken?: string): Promise<void> {
    const { error } = await this.client.auth.signInWithPassword({ email, password, options: { captchaToken } });
    authError(error);
  }

  /** Signs out locally. */
  async signOut(): Promise<void> {
    const { error } = await this.client.auth.signOut({ scope: 'local' });
    authError(error);
  }

  /** Reads profiles by id. */
  async profiles(ids: string[]): Promise<Profile[]> {
    if (ids.length === 0) return [];
    const { data, error } = await this.client.from('profiles').select('*').in('id', ids);
    readError(error);
    return (data ?? []) as Profile[];
  }

  /** Updates the caller's username (row-level security limits this to their own row). */
  async rename(username: string): Promise<void> {
    if (!this.current) throw new OnlineError('auth', 'Please sign in first.');
    const { error } = await this.client.from('profiles').update({ username }).eq('id', this.current.id);
    if (error?.code === '23505') throw new OnlineError('conflict', 'That username is taken.');
    readError(error);
  }

  /** Reads the top of the leaderboard. */
  async leaderboard(limit: number): Promise<Profile[]> {
    const { data, error } = await this.client.from('profiles').select('*')
      .gt('games_played', 0).order('rating', { ascending: false }).limit(limit);
    readError(error);
    return (data ?? []) as Profile[];
  }

  /** Reads the caller's waiting and active games. */
  async myOpenGames(limit: number): Promise<OnlineGame[]> {
    if (!this.current) return [];
    const me = this.current.id;
    const { data, error } = await this.client.from('games').select(GAME_COLUMNS)
      .or(`dark.eq.${me},light.eq.${me}`).in('status', ['waiting', 'active'])
      .order('updated_at', { ascending: false }).limit(limit);
    readError(error);
    return Promise.all(((data ?? []) as unknown as OnlineGame[]).map((g) => this.withCode(g)));
  }

  /** Reads one game. */
  async getGame(id: string): Promise<OnlineGame | null> {
    const { data, error } = await this.client.from('games').select(GAME_COLUMNS).eq('id', id).maybeSingle();
    readError(error);
    return data ? this.withCode(data as unknown as OnlineGame) : null;
  }

  /** Reads one match. */
  async getMatch(id: string): Promise<OnlineMatch | null> {
    const { data, error } = await this.client.from('matches').select('*').eq('id', id).maybeSingle();
    readError(error);
    return (data as OnlineMatch | null) ?? null;
  }

  /**
   * Adds the invite code to a game read from the table, which never includes
   * it. Only a waiting game needs one (its link is shown until someone joins),
   * and the database only reveals it to a player seated in that game.
   */
  private async withCode(game: OnlineGame): Promise<OnlineGame> {
    if (game.status !== 'waiting' || !this.current) return { ...game, code: '' };
    const { data, error } = await this.client.rpc('invite_code', { p_game: game.id });
    readError(error);
    return { ...game, code: typeof data === 'string' ? data : '' };
  }

  /** Sends a game request and returns the updated game. */
  async send(req: GameRequest): Promise<OnlineGame> {
    const body = await this.post(req);
    if ('game' in body) return body.game;
    throw new OnlineError('server_error', 'The game server sent an unexpected reply.');
  }

  /** Sends a matchmaking request. */
  seek(mode: GameMode): Promise<SeekReply> {
    return this.post({ action: 'seek', mode });
  }

  /** Leaves the matchmaking queue. */
  unseek(): Promise<SeekReply> {
    return this.post({ action: 'unseek' });
  }

  /** Leaves the queue with a keepalive request, which the browser finishes even after the page is gone. */
  unseekOnExit(): void {
    if (!this.accessToken) return;
    void fetch(this.functionUrl(), {
      method: 'POST', keepalive: true, headers: this.headers(), body: JSON.stringify({ action: 'unseek' } satisfies GameRequest),
    }).catch(() => {});
  }

  /** Subscribes to the signed-in player's private queue channel. */
  watchQueue(onMatched: (gameId: string) => void): () => void {
    const me = this.current?.id;
    if (!me) return () => {};
    let stopped = false;
    const channel = this.client.channel(`queue:${me}`, { config: { private: true } });
    channel
      .on('broadcast', { event: 'matched' }, ({ payload }) => {
        const id = (payload as { game_id?: unknown }).game_id;
        if (!stopped && typeof id === 'string') onMatched(id);
      })
      .subscribe();
    return () => {
      stopped = true;
      void this.client.removeChannel(channel);
    };
  }

  /** The game server function's address. */
  private functionUrl(): string {
    return `${this.config.url}/functions/v1/game`;
  }

  /** Headers for a request to the game function: the session token and the project key. */
  private headers(): Record<string, string> {
    return { Authorization: `Bearer ${this.accessToken}`, apikey: this.config.anonKey, 'Content-Type': 'application/json' };
  }

  /** POSTs a request to the game function with the session token; returns its successful reply or throws an OnlineError. */
  private async post(req: GameRequest): Promise<Exclude<GameResponse, { error: unknown }>> {
    if (!this.accessToken) throw new OnlineError('unauthorized', 'Please sign in to play online.');
    let res: Response;
    try {
      res = await fetch(this.functionUrl(), { method: 'POST', headers: this.headers(), body: JSON.stringify(req) });
    } catch {
      throw new OnlineError('network', 'Could not reach the game server. Check your connection.');
    }
    const body = (await res.json().catch(() => null)) as GameResponse | null;
    if (body && 'error' in body) throw new OnlineError(body.error.code, body.error.message);
    if (body && ('game' in body || 'seeking' in body)) return body;
    throw new OnlineError('server_error', `The game server replied with HTTP ${res.status}.`);
  }

  /** Subscribes to the game's private broadcast channel. */
  watch(gameId: string, onGame: (game: OnlineGame) => void): () => void {
    let stopped = false;
    const channel = this.client.channel(`game:${gameId}`, { config: { private: true } });
    channel
      .on('broadcast', { event: 'game' }, ({ payload }) => {
        // Live updates leave out the private invite code.
        if (!stopped) onGame({ ...(payload as OnlineGame), code: '' });
      })
      .subscribe((status) => {
        // Fill any gap missed while (re)connecting by reading the row once.
        if (status !== 'SUBSCRIBED') return;
        void this.getGame(gameId).then((g) => { if (g && !stopped) onGame(g); }).catch(() => {});
      });
    return () => {
      stopped = true;
      void this.client.removeChannel(channel);
    };
  }
}
