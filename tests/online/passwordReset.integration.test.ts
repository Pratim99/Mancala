/**
 * Password reset against a real Supabase stack: the reset email is really
 * sent (to the stack's Mailpit inbox), its link is really followed, and the
 * new password really replaces the old one. Nothing is mocked.
 *
 * Needs SUPABASE_TEST_URL, SUPABASE_TEST_ANON_KEY and SUPABASE_TEST_MAILPIT_URL
 * (the stack's email inbox, MAILPIT_URL in `npx supabase status -o env`).
 * The browser flow through the real UI is tests/e2e/passwordReset.e2e.mjs.
 */
import { createClient } from '@supabase/supabase-js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readAuthRedirect } from '../../src/online/authRedirect';
import { OnlineError, createSupabaseBackend } from '../../src/online/backend';

const url = import.meta.env.SUPABASE_TEST_URL as string | undefined;
const anonKey = import.meta.env.SUPABASE_TEST_ANON_KEY as string | undefined;
const mailpit = import.meta.env.SUPABASE_TEST_MAILPIT_URL as string | undefined;

// In CI the stack is always started, so a missing setting must fail loudly instead of skipping.
if (import.meta.env.SUPABASE_TEST_REQUIRED && (!url || !anonKey || !mailpit)) {
  throw new Error('SUPABASE_TEST_REQUIRED is set but SUPABASE_TEST_URL / SUPABASE_TEST_ANON_KEY / SUPABASE_TEST_MAILPIT_URL are missing.');
}

/** The page the emails should send players back to (as if the game were open at this address). */
const PAGE = 'http://localhost:5173/';
const OLD_PASSWORD = 'correct-horse-9';
const NEW_PASSWORD = 'battery-staple-7';

/** Waits up to `ms` for emails to `to` in the stack's inbox and returns their plain-text bodies, newest first. */
async function inbox(to: string, want = 1, ms = 10_000): Promise<string[]> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    const res = await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`);
    const list = (await res.json()) as { messages: { ID: string }[] };
    if (list.messages.length >= want) {
      return Promise.all(list.messages.map(async (m) => {
        const msg = (await (await fetch(`${mailpit}/api/v1/message/${m.ID}`)).json()) as { Text: string };
        return msg.Text;
      }));
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return [];
}

/** Pulls the reset link out of an email body. */
function resetLink(body: string): string {
  const match = /(https?:\/\/\S+\/auth\/v1\/verify\?\S*type=recovery\S*?)(?=[\s)])/.exec(body);
  if (!match) throw new Error(`no reset link in email:\n${body}`);
  return match[1];
}

/** Follows an email link the way a browser would, and returns where the auth server sends the player. */
async function follow(link: string): Promise<string> {
  const res = await fetch(link, { redirect: 'manual' });
  expect(res.status).toBeGreaterThanOrEqual(300);
  expect(res.status).toBeLessThan(400);
  return res.headers.get('location') ?? '';
}

/** Creates an account through the game's backend and signs it out again; returns its email. */
async function newAccount(): Promise<string> {
  const tag = Math.random().toString(36).slice(2, 8);
  const email = `reset-${tag}@example.com`;
  const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
  expect(await backend.signUp(email, OLD_PASSWORD, `reset_${tag}`)).toBe(false);
  await backend.signOut();
  return email;
}

/** Tries a password sign-in with a fresh backend; resolves to true if it worked. */
async function canSignIn(email: string, password: string): Promise<boolean> {
  const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
  try {
    await backend.signIn(email, password);
    return backend.user()?.email === email;
  } catch (err) {
    expect(err).toBeInstanceOf(OnlineError);
    return false;
  }
}

describe.skipIf(!url || !anonKey || !mailpit)('password reset on a real Supabase stack', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('emails a single-use link that returns to the game and lets the player set a new password', async () => {
    const email = await newAccount();
    // The browser asks from the game page; an invite code in the address must not travel into the email.
    vi.stubGlobal('location', new URL(`${PAGE}?game=ABC234`));
    const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
    await backend.requestPasswordReset(email);

    const [body] = await inbox(email);
    expect(body).toMatch(/reset your password/i);
    const link = resetLink(body);
    // The link must name our page as its return address (so it is on the allow-list).
    expect(new URL(link).searchParams.get('redirect_to')).toBe(PAGE);

    // Following it lands on the game page, signed in for recovery.
    const landing = await follow(link);
    expect(landing.startsWith(`${PAGE}#`)).toBe(true);
    expect(readAuthRedirect(landing)).toEqual({ kind: 'recovery' });

    // That session may set a new password without knowing the old one.
    const hash = new URLSearchParams(new URL(landing).hash.slice(1));
    const client = createClient(url!, anonKey!, { auth: { persistSession: false } });
    const { error: sessionError } = await client.auth.setSession({
      access_token: hash.get('access_token')!, refresh_token: hash.get('refresh_token')!,
    });
    expect(sessionError).toBeNull();
    const { error: updateError } = await client.auth.updateUser({ password: NEW_PASSWORD });
    expect(updateError).toBeNull();

    expect(await canSignIn(email, NEW_PASSWORD)).toBe(true);
    expect(await canSignIn(email, OLD_PASSWORD)).toBe(false);

    // The link works once: a second visit comes back as an error the page explains.
    const again = readAuthRedirect(await follow(link));
    expect(again?.kind).toBe('error');
  });

  it('answers the same for an address with no account, and sends nothing', async () => {
    const nobody = `nobody-${Math.random().toString(36).slice(2, 8)}@example.com`;
    const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
    await expect(backend.requestPasswordReset(nobody)).resolves.toBeUndefined();
    expect(await inbox(nobody, 1, 1500)).toEqual([]);
  });

  it('refuses a second reset email for the same address straight away, with a clear message', async () => {
    const email = await newAccount();
    const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
    await backend.requestPasswordReset(email);
    const second = backend.requestPasswordReset(email);
    await expect(second).rejects.toBeInstanceOf(OnlineError);
    await expect(second).rejects.toThrow(/request this after \d+ seconds?|Too many/);
  });

  it('changes the password of a signed-in player, and refuses the same password again', async () => {
    const email = await newAccount();
    const backend = await createSupabaseBackend({ url: url!, anonKey: anonKey! });
    await backend.signIn(email, OLD_PASSWORD);
    expect(backend.inPasswordRecovery()).toBe(false);
    await expect(backend.updatePassword(OLD_PASSWORD)).rejects.toThrow(/already your password/);
    await backend.updatePassword(NEW_PASSWORD);
    expect(await canSignIn(email, NEW_PASSWORD)).toBe(true);
  });
});
