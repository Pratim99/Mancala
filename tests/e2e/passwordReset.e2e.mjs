/**
 * Browser end-to-end test of password reset: a player who forgot their
 * password asks for a reset email through the real UI, opens the real email
 * (from the local stack's Mailpit inbox), follows its link, chooses a new
 * password and is signed in; the old password stops working and the link
 * cannot be used twice. Every check throws on failure; nothing is mocked.
 *
 * Needs the same setup as online.e2e.mjs (local stack + `npm run dev`), plus
 * the stack's inbox address in E2E_MAILPIT_URL (default http://127.0.0.1:54324).
 *   node tests/e2e/passwordReset.e2e.mjs
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:5173/';
const MAILPIT = process.env.E2E_MAILPIT_URL ?? 'http://127.0.0.1:54324';
const tag = Math.random().toString(36).slice(2, 7);
const email = `forgetful-${tag}@example.com`;
const username = `forgetful_${tag}`;
const OLD_PASSWORD = 'correct-horse-9';
const NEW_PASSWORD = 'battery-staple-7';
const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
const pageErrors = [];

/** Waits for the reset email to `to` and returns the link in it. */
async function resetLinkFor(to) {
  for (let i = 0; i < 50; i++) {
    const list = await (await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)).json();
    if (list.messages.length > 0) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${list.messages[0].ID}`)).json();
      const match = /(https?:\/\/\S+\/auth\/v1\/verify\?\S*type=recovery\S*?)(?=[\s)])/.exec(msg.Text);
      assert.ok(match, `the email holds a reset link:\n${msg.Text}`);
      return match[1];
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`no reset email reached ${to}`);
}

/** Signs in through the form (the card must show it). */
async function signIn(page, password) {
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript(() => localStorage.setItem('sown.board', 'flat'));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => {
    // The deliberate old-password sign-in below is answered with HTTP 400, and the card logs the
    // refusal; those two lines are expected. Anything else is a failure.
    if (m.type() === 'error' && !/status of 400|^OnlineError: Invalid login credentials/.test(m.text())) pageErrors.push(m.text());
  });

  // Create the account, then sign out: the player has "forgotten" the password.
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Sign in to play online' }).click();
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.fill('input[name=email]', email);
  await page.fill('input[name=password]', OLD_PASSWORD);
  await page.fill('input[name=username]', username);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: `${username} 1200` }).waitFor();
  await page.getByRole('button', { name: 'Sign out' }).click();

  // "Forgot your password?" carries the typed email over and sends the email.
  await page.fill('input[name=email]', email);
  await page.getByRole('button', { name: 'Forgot your password?' }).click();
  assert.equal(await page.inputValue('input[name=email]'), email, 'the typed email is carried over');
  await page.getByRole('button', { name: 'Email me a reset link' }).click();
  await page.getByText(`If an account uses ${email}, a reset link is on its way.`, { exact: false }).waitFor();
  await page.getByRole('button', { name: 'Back to sign in' }).click();
  await page.getByRole('button', { name: 'Forgot your password?' }).waitFor();

  // The email's link opens the game, signed in, on the "choose a new password" screen.
  const link = await resetLinkFor(email);
  await page.goto(link);
  await page.getByText(`Choose a new password for ${email}.`).waitFor();
  assert.ok(!page.url().includes('access_token'), 'the session token is cleared from the address bar');

  // Mismatched passwords are caught before anything is sent.
  await page.fill('input[name=new-password]', NEW_PASSWORD);
  await page.fill('input[name=confirm-password]', `${NEW_PASSWORD}x`);
  await page.getByRole('button', { name: 'Save new password' }).click();
  await page.getByText('The two passwords do not match.').waitFor();

  await page.fill('input[name=confirm-password]', NEW_PASSWORD);
  await page.getByRole('button', { name: 'Save new password' }).click();
  await page.getByText('Your password has been changed.').waitFor();
  await page.getByRole('button', { name: `${username} 1200` }).waitFor();
  await page.getByRole('button', { name: 'New game', exact: true }).waitFor();

  // Signed out again: the old password fails, the new one works.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await signIn(page, OLD_PASSWORD);
  await page.getByText('Invalid login credentials').waitFor();
  await signIn(page, NEW_PASSWORD);
  await page.getByRole('button', { name: 'New game', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Sign out' }).click();

  // The link was single-use: opening it again explains that and offers the sign-in form.
  await page.goto(link);
  await page.getByText('That email link has expired or was already used. Please ask for a new one.').waitFor();
  await page.getByRole('button', { name: 'Forgot your password?' }).waitFor();
  assert.ok(!page.url().includes('error'), 'the error is cleared from the address bar');

  assert.deepEqual(pageErrors, [], 'no errors in the browser console');
  console.log('password reset e2e: passed');
} finally {
  await browser.close();
}
