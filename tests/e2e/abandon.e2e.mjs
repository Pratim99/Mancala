/**
 * Browser end-to-end test of a player leaving a ranked match: two browsers
 * (two accounts) start a match through the real UI; the player to move then
 * stops touching the page. In real time, with nothing mocked or moved, they
 * are warned after 90 seconds, and once the 2-minute limit has passed the
 * other browser ends the match in its own favour: the stayer wins the whole
 * match and both ratings move once. Takes about two and a half minutes.
 *
 * Needs the same setup as online.e2e.mjs (local stack plus `npm run dev`). Then:
 *   npm run test:e2e:abandon        (E2E_BASE_URL defaults to http://localhost:5173/)
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const BASE = process.env.E2E_BASE_URL ?? 'http://localhost:5173/';
const tag = Math.random().toString(36).slice(2, 7);
const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
const pageErrors = [];

/** Opens a fresh browser context (separate storage = separate account) using the flat board. */
async function newPlayer(name) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript(() => localStorage.setItem('sown.board', 'flat'));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => pageErrors.push(`${name}: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') pageErrors.push(`${name}: ${m.text()}`); });
  return page;
}

/** Creates an account through the sign-up form. */
async function signUp(page, name) {
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.fill('input[name=email]', `${name}-${tag}@example.com`);
  await page.fill('input[name=password]', 'correct-horse-9');
  await page.fill('input[name=username]', `${name}_${tag}`);
  await page.getByRole('button', { name: 'Create account' }).click();
}

try {
  // Alice creates a ranked match as Dark (she moves first); Bob joins by the invite link.
  const alice = await newPlayer('alice');
  await alice.goto(BASE);
  await alice.getByRole('button', { name: 'Sign in to play online' }).click();
  await signUp(alice, 'alice');
  await alice.getByRole('button', { name: 'New game', exact: true }).click();
  const invite = await alice.getByLabel('Invite link').inputValue();
  const bob = await newPlayer('bob');
  await bob.goto(invite);
  await signUp(bob, 'bob');
  await alice.getByText('Ranked match · game 1 of 5 · 10+5').waitFor();
  await bob.getByText(/^Dark's turn · /).waitFor();
  const started = Date.now();

  // Alice walks away. After 90 seconds of her turn her page warns her.
  await alice.getByText(/^Still there\? Move the mouse or tap the board\. In \d+ s you will be counted as having left and lose the match\.$/)
    .waitFor({ timeout: 100_000 });
  assert.ok(Date.now() - started >= 85_000, 'no warning before 90 seconds');
  assert.equal(await bob.getByRole('heading', { name: 'You win' }).count(), 0, 'Bob has not won yet');

  // Past the 2-minute limit, Bob's browser ends the match; he wins it and the ratings move once.
  await bob.getByRole('heading', { name: 'You win' }).waitFor({ timeout: 60_000 });
  assert.ok(Date.now() - started >= 120_000, 'nobody is counted as gone before 2 minutes');
  await bob.getByRole('button', { name: 'View board' }).click();
  await bob.getByText('You won because the other player left (no activity for 2 minutes).').filter({ visible: true }).waitFor();
  await bob.getByText(/^You won the match: alice_\w+ left at 1–0\. Rating \+20\.$/).waitFor();
  await bob.getByRole('button', { name: `bob_${tag} 1220?` }).waitFor();
  await alice.getByRole('button', { name: `alice_${tag} 1180?` }).waitFor({ timeout: 15_000 });
  assert.equal(await bob.getByRole('button', { name: /^Play game 2$/ }).count(), 0, 'no further games after leaving');

  assert.deepEqual(pageErrors, [], 'no errors in either browser console');
  console.log('abandon e2e: passed');
} finally {
  await browser.close();
}
