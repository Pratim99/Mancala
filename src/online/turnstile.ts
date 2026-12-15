/**
 * Cloudflare Turnstile: the "are you human?" check on the sign-in and
 * create-account form. It stops scripts from creating accounts in bulk or
 * guessing passwords.
 *
 * How it fits together: the widget runs in the browser and hands us a
 * one-time token. We pass that token to Supabase Auth with the sign-in or
 * sign-up call, and Supabase checks it with Cloudflare (using the secret key
 * set in the Supabase dashboard) before it does anything. So the protection
 * is enforced on the server; a modified browser cannot skip it.
 *
 * Cloudflare's script is loaded only when the form is shown, and only when
 * a site key was configured (VITE_TURNSTILE_SITE_KEY).
 */

/** Cloudflare's script, in explicit-render mode (we decide when and where the widget appears). */
export const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/** Options passed to turnstile.render (the subset we use). */
export interface TurnstileRenderOptions {
  sitekey: string;
  /** Label shown in Cloudflare's analytics, e.g. 'login' or 'signup'. */
  action?: string;
  theme?: 'auto' | 'light' | 'dark';
  size?: 'normal' | 'flexible' | 'compact';
  callback?: (token: string) => void;
  'expired-callback'?: () => void;
  'error-callback'?: (code?: string) => void;
  'timeout-callback'?: () => void;
}

/** The part of Cloudflare's `window.turnstile` object we use. */
export interface TurnstileApi {
  /** Draws a widget into `container`; returns its id. */
  render(container: HTMLElement, options: TurnstileRenderOptions): string | undefined;
  /** Starts the check again for a fresh token (tokens are single-use). */
  reset(widgetId: string): void;
  /** Removes the widget. */
  remove(widgetId: string): void;
}

/** The parts of `window` and `document` the loader touches; injectable for tests. */
export interface ScriptHost {
  win: { turnstile?: TurnstileApi };
  doc: {
    createElement(tag: 'script'): { src: string; async: boolean; onload: (() => void) | null; onerror: (() => void) | null };
    head: { appendChild(node: unknown): unknown };
  };
}

/** The pending or finished script load, shared by every caller. */
let loading: Promise<TurnstileApi> | null = null;

/**
 * Loads Cloudflare's Turnstile script once and resolves to its API.
 * A failed load (offline, blocked by an extension) rejects and is retried on
 * the next call.
 */
export function loadTurnstile(host: ScriptHost = { win: window as ScriptHost['win'], doc: document as unknown as ScriptHost['doc'] }): Promise<TurnstileApi> {
  if (host.win.turnstile) return Promise.resolve(host.win.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = host.doc.createElement('script');
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.onload = () => (host.win.turnstile ? resolve(host.win.turnstile) : reject(new Error('Turnstile did not start.')));
    script.onerror = () => reject(new Error('Could not load the Turnstile script.'));
    host.doc.head.appendChild(script);
  }).catch((err: unknown) => {
    loading = null;
    throw err;
  });
  return loading;
}

/** Forgets a cached script load. Only for tests. */
export function resetTurnstileLoaderForTests(): void {
  loading = null;
}

/** What the form shows about the check. */
export type CaptchaStatus = 'pending' | 'ready' | 'expired' | 'error';

/**
 * One Turnstile widget and its latest token. Reports every status change, so
 * the form can enable its submit button only while a fresh token is held.
 */
export class Captcha {
  private readonly id: string | undefined;
  private current: string | null = null;

  /** Renders the widget into `container` and starts the check. */
  constructor(
    private readonly api: TurnstileApi,
    container: HTMLElement,
    siteKey: string,
    action: string,
    private readonly onStatus: (status: CaptchaStatus) => void,
  ) {
    this.id = api.render(container, {
      sitekey: siteKey,
      action,
      theme: 'dark',
      size: 'flexible',
      callback: (token) => this.set(token, 'ready'),
      'expired-callback': () => this.set(null, 'expired'),
      'error-callback': () => this.set(null, 'error'),
      'timeout-callback': () => this.set(null, 'expired'),
    });
    onStatus('pending');
  }

  /** The current token, or null if there is none (not yet solved, expired or used). */
  token(): string | null {
    return this.current;
  }

  /**
   * Takes the token for one sign-in attempt and starts a fresh check, since
   * Cloudflare accepts each token only once. Returns null if there is none.
   */
  take(): string | null {
    const token = this.current;
    this.reset();
    return token;
  }

  /** Drops the token and runs the check again. */
  reset(): void {
    this.set(null, 'pending');
    if (this.id !== undefined) this.api.reset(this.id);
  }

  /** Removes the widget from the page. */
  remove(): void {
    this.current = null;
    if (this.id !== undefined) this.api.remove(this.id);
  }

  /** Stores a token (or none) and reports the new status. */
  private set(token: string | null, status: CaptchaStatus): void {
    this.current = token;
    this.onStatus(status);
  }
}
