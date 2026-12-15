/**
 * Unit tests for the Turnstile human check in the browser (src/online/turnstile)
 * and the friendly message for a refused token. Cloudflare's script is
 * replaced by a fake that behaves like its documented API: render() returns
 * a widget id and later calls back with a token, reset() starts over.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { OnlineError, authError } from '../../src/online/backend';
import {
  Captcha, TURNSTILE_SCRIPT_URL, loadTurnstile, resetTurnstileLoaderForTests,
  type CaptchaStatus, type ScriptHost, type TurnstileApi, type TurnstileRenderOptions,
} from '../../src/online/turnstile';

/** A stand-in for window.turnstile that records calls and lets the test fire callbacks. */
class FakeTurnstile implements TurnstileApi {
  readonly widgets = new Map<string, TurnstileRenderOptions>();
  readonly resets: string[] = [];
  readonly removed: string[] = [];
  private next = 1;

  /** Remembers the widget's options and returns a new id. */
  render(_container: HTMLElement, options: TurnstileRenderOptions): string {
    const id = `w${this.next++}`;
    this.widgets.set(id, options);
    return id;
  }

  /** Records a reset. */
  reset(id: string): void {
    this.resets.push(id);
  }

  /** Records a removal. */
  remove(id: string): void {
    this.removed.push(id);
    this.widgets.delete(id);
  }

  /** The options of the only widget rendered so far. */
  only(): TurnstileRenderOptions {
    expect(this.widgets.size).toBe(1);
    return [...this.widgets.values()][0];
  }
}

/** Creates a Captcha over a fake API and records every status it reports. */
function setup(): { api: FakeTurnstile; captcha: Captcha; statuses: CaptchaStatus[] } {
  const api = new FakeTurnstile();
  const statuses: CaptchaStatus[] = [];
  const captcha = new Captcha(api, {} as HTMLElement, 'site-key-123', 'auth', (s) => statuses.push(s));
  return { api, captcha, statuses };
}

/** A fake page: records the script tag it is given, and can play the script loading or failing. */
function fakeHost(): { host: ScriptHost; scripts: { src: string; onload: (() => void) | null; onerror: (() => void) | null }[] } {
  const scripts: { src: string; async: boolean; onload: (() => void) | null; onerror: (() => void) | null }[] = [];
  const host: ScriptHost = {
    win: {},
    doc: {
      createElement: () => ({ src: '', async: false, onload: null, onerror: null }),
      head: { appendChild: (node) => scripts.push(node as (typeof scripts)[number]) },
    },
  };
  return { host, scripts };
}

afterEach(() => resetTurnstileLoaderForTests());

describe('Captcha widget', () => {
  it('renders one widget with the site key and starts out pending', () => {
    const { api, captcha, statuses } = setup();
    const opts = api.only();
    expect(opts).toMatchObject({ sitekey: 'site-key-123', action: 'auth', theme: 'dark', size: 'flexible' });
    expect(statuses).toEqual(['pending']);
    expect(captcha.token()).toBeNull();
  });

  it('holds the token Cloudflare hands back and reports ready', () => {
    const { api, captcha, statuses } = setup();
    api.only().callback!('tok-1');
    expect(captcha.token()).toBe('tok-1');
    expect(statuses.at(-1)).toBe('ready');
  });

  it('gives each token out once and restarts the check', () => {
    const { api, captcha, statuses } = setup();
    api.only().callback!('tok-1');
    expect(captcha.take()).toBe('tok-1');
    expect(captcha.token()).toBeNull();
    expect(captcha.take()).toBeNull();
    expect(api.resets).toEqual(['w1', 'w1']);
    expect(statuses.at(-1)).toBe('pending');
    api.only().callback!('tok-2');
    expect(captcha.take()).toBe('tok-2');
  });

  it('drops the token when it expires, times out or errors', () => {
    const { api, captcha, statuses } = setup();
    const opts = api.only();
    opts.callback!('tok-1');
    opts['expired-callback']!();
    expect(captcha.token()).toBeNull();
    expect(statuses.at(-1)).toBe('expired');
    opts.callback!('tok-2');
    opts['timeout-callback']!();
    expect(captcha.token()).toBeNull();
    opts.callback!('tok-3');
    opts['error-callback']!('300030');
    expect(captcha.token()).toBeNull();
    expect(statuses.at(-1)).toBe('error');
  });

  it('removes its widget', () => {
    const { api, captcha } = setup();
    api.only().callback!('tok-1');
    captcha.remove();
    expect(api.removed).toEqual(['w1']);
    expect(captcha.token()).toBeNull();
  });
});

describe('loadTurnstile', () => {
  it('adds Cloudflare\'s script once and resolves to window.turnstile when it loads', async () => {
    const { host, scripts } = fakeHost();
    const first = loadTurnstile(host);
    const second = loadTurnstile(host);
    expect(scripts).toHaveLength(1);
    expect(scripts[0].src).toBe(TURNSTILE_SCRIPT_URL);
    const api = new FakeTurnstile();
    host.win.turnstile = api;
    scripts[0].onload!();
    await expect(first).resolves.toBe(api);
    await expect(second).resolves.toBe(api);
    // Once loaded, later calls use the global directly.
    await expect(loadTurnstile(host)).resolves.toBe(api);
    expect(scripts).toHaveLength(1);
  });

  it('rejects when the script is blocked, and tries again next time', async () => {
    const { host, scripts } = fakeHost();
    const failed = loadTurnstile(host);
    scripts[0].onerror!();
    await expect(failed).rejects.toThrow('Could not load');
    const retry = loadTurnstile(host);
    expect(scripts).toHaveLength(2);
    host.win.turnstile = new FakeTurnstile();
    scripts[1].onload!();
    await expect(retry).resolves.toBe(host.win.turnstile);
  });

  it('rejects when the script loads but does not define turnstile', async () => {
    const { host, scripts } = fakeHost();
    const p = loadTurnstile(host);
    scripts[0].onload!();
    await expect(p).rejects.toThrow('did not start');
  });
});

describe('auth errors', () => {
  it('explains a refused human check in plain words', () => {
    expect(() => authError({ code: 'captcha_failed', message: 'captcha protection: request disallowed (invalid-input-response)' }))
      .toThrow(/are you human/);
    expect(() => authError({ code: 'invalid_credentials', message: 'Invalid login credentials' }))
      .toThrow(new OnlineError('auth', 'Invalid login credentials'));
    expect(() => authError(null)).not.toThrow();
  });
});
