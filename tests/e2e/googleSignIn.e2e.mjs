/**
 * Browser end-to-end test of Google sign-in, through the real UI and a real
 * Supabase stack with Google turned on (supabase/config.jsonc):
 * - "Continue with Google" appears and sends the browser to Supabase and on
 *   to Google's sign-in page, with our page as the return address. The test
 *   stops at Google's door: choosing a Google account needs a real Google
 *   account, so the test reads Supabase's real redirect and does not follow it.
 * - An account created by Google is asked for a username before anything
 *   else; a taken name is refused; once chosen it is not asked again.
 *
 * Needs the setup of online.e2e.mjs, plus the stack's secret key in
 * SUPABASE_TEST_SERVICE_KEY (to create an account the way Google sign-up does).
 *   node tests/e2e/googleSignIn.e2e.mjs
 */
import assert from 'node:assert/strict';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:5173/';
const SUPABASE_URL = process.env.VITE_SUPABASE_URL ?? 'http://127.0.0.1:54321';
const SERVICE_KEY = process.env.SUPABASE_TEST_SERVICE_KEY;
assert.ok(SERVICE_KEY, 'SUPABASE_TEST_SERVICE_KEY must be set');
const tag = Math.random().toString(36).slice(2, 7);
const PASSWORD = 'correct-horse-9';
const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
const pageErrors = [];

/** Opens a fresh browser (own storage) on the flat board. */
async function newPage() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  // The cancelled trip to Google leaves an error page, which has no localStorage; skip it there.
  await ctx.addInitScript(() => { if (location.protocol.startsWith('http')) localStorage.setItem('sown.board', 'flat'); });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => {
    // Expected: the cancelled trip to Google, and the deliberately refused username (a 409 and the
    // card's error line). Anything else fails.
    const expected = /status of 409|^OnlineError: That username is taken|net::ERR_FAILED/;
    if (m.type() === 'error' && !expected.test(m.text())) pageErrors.push(m.text());
  });
  return page;
}


try {
  // 1. The button leads to Google with our page as the return address.
  const page = await newPage();
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Sign in to play online' }).click();
  const google = page.getByRole('button', { name: 'Continue with Google' });
  await google.waitFor();
  // Let the real Supabase answer the authorize request, but stop before following its redirect to Google.
  let reachGoogle;
  const atGoogle = new Promise((resolve) => { reachGoogle = resolve; });
  await page.route(`${SUPABASE_URL}/auth/v1/authorize**`, async (route) => {
    const res = await route.fetch({ maxRedirects: 0 });
    reachGoogle({ start: route.request().url(), status: res.status(), location: res.headers().location });
    await route.abort();
  });
  await google.click();
  const hop = await atGoogle;
  const start = new URL(hop.start);
  assert.equal(start.searchParams.get('provider'), 'google');
  assert.equal(start.searchParams.get('redirect_to'), BASE, 'Google sends the player back to this page');
  assert.equal(hop.status, 302, 'Supabase redirects to Google');
  const googleUrl = new URL(hop.location);
  assert.equal(googleUrl.origin, 'https://accounts.google.com');
  assert.equal(googleUrl.searchParams.get('redirect_uri'), `${SUPABASE_URL}/auth/v1/callback`);

  // 2. A Google-made account chooses its username first.
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const email = `google-${tag}@example.com`;
  const { error } = await admin.auth.admin.createUser({
    email, password: PASSWORD, email_confirm: true,
    app_metadata: { provider: 'google', providers: ['google'] },
    user_metadata: { full_name: 'Ada Lovelace', name: 'Ada Lovelace', email_verified: true },
  });
  assert.equal(error, null);
  const taken = `taken_${tag}`;
  const { error: otherError } = await admin.auth.admin.createUser({
    email: `taken-${tag}@example.com`, password: PASSWORD, email_confirm: true, user_metadata: { username: taken },
  });
  assert.equal(otherError, null);

  const player = await newPage();
  await player.goto(BASE);
  await player.getByRole('button', { name: 'Sign in to play online' }).click();
  await player.fill('input[name=email]', email);
  await player.fill('input[name=password]', PASSWORD);
  await player.getByRole('button', { name: 'Sign in', exact: true }).click();
  await player.getByText('Welcome! Choose the name other players will see').waitFor();
  assert.equal(await player.inputValue('input[name=username]'), '', 'the Google name is not filled in');
  await player.getByRole('button', { name: /^Keep player_[0-9a-f]{8}$/ }).waitFor();
  assert.equal(await player.getByRole('button', { name: 'New game', exact: true }).count(), 0, 'no lobby before a name is chosen');

  await player.fill('input[name=username]', taken);
  await player.getByRole('button', { name: 'Save username' }).click();
  await player.getByText('That username is taken.').waitFor();

  const chosen = `ada_${tag}`;
  await player.fill('input[name=username]', chosen);
  await player.getByRole('button', { name: 'Save username' }).click();
  await player.getByRole('button', { name: `${chosen} 1200` }).waitFor();
  await player.getByRole('button', { name: 'New game', exact: true }).waitFor();

  // Reloading goes straight to the lobby: the name is remembered.
  await player.reload();
  await player.getByRole('button', { name: 'New game', exact: true }).waitFor();
  assert.equal(await player.getByText('Welcome! Choose the name').count(), 0);

  assert.deepEqual(pageErrors, [], 'no errors in the browser consoles');
  console.log('google sign-in e2e: passed');
} finally {
  await browser.close();
}
