/**
 * Browser end-to-end test of matchmaking: separate browsers (separate
 * accounts) press "Find opponent" in the real UI and are paired by the real
 * game server function and database, then play. Also checks cancelling, and
 * that closing a tab mid-search takes the player out of the queue. Every
 * check throws on failure; nothing is mocked.
 *
 * Needs the same setup as online.e2e.mjs (local stack plus `npm run dev`).
 * Run it on its own, not next to another matchmaking test against the same
 * stack, because the queue is shared. Then:
 *   npm run test:e2e:matchmaking     (E2E_BASE_URL defaults to http://localhost:5173/)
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

/** Opens the site and creates an account through the sign-up form; waits for the lobby. */
async function signUp(page, name) {
  await page.goto(BASE);
  await page.getByRole('button', { name: 'Sign in to play online' }).click();
  await page.getByRole('button', { name: 'New here? Create an account' }).click();
  await page.fill('input[name=email]', `${name}-${tag}@example.com`);
  await page.fill('input[name=password]', 'correct-horse-9');
  await page.fill('input[name=username]', `${name}_${tag}`);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.getByRole('button', { name: 'Find opponent' }).waitFor();
}

/** Picks the game type in the lobby. */
async function chooseMode(page, mode) {
  await page.getByLabel('Game type').selectOption(mode);
}

/** The move-log lines shown in the panel. */
async function moveLog(page) {
  return page.locator('ol li').filter({ hasText: /^\d+\. / }).allTextContents();
}

/** Plays one full turn (place, then sow) by clicking the first highlighted cells. */
async function playTurn(page) {
  await page.locator('rect.hit.clickable').first().click({ timeout: 10_000 });
  await page.waitForTimeout(600);
  await page.locator('rect.hit.clickable').first().click({ timeout: 10_000 });
  await page.locator('[data-dir]').first().click();
  await page.waitForTimeout(900);
}

try {
  const alice = await newPlayer('alice');
  const bob = await newPlayer('bob');
  await signUp(alice, 'alice');
  await signUp(bob, 'bob');

  // Alice looks for a ranked match (the default type): the search shows her rating range. She cancels, then searches again.
  await alice.getByRole('button', { name: 'Find opponent' }).click();
  await alice.getByText(/^Looking for an opponent… 0:0\d$/).waitFor();
  await alice.getByText('Your rating 1200 · opponents 1100–1300').waitFor();
  await alice.getByRole('button', { name: 'Cancel search' }).click();
  await alice.getByRole('button', { name: 'Find opponent' }).waitFor();
  await alice.getByRole('button', { name: 'Find opponent' }).click();
  await alice.getByText(/^Looking for an opponent…/).waitFor();
  await alice.waitForTimeout(1500);

  // Bob looks too: both land in game 1 of the same ranked match at once, Alice (who waited longer) as player A.
  await bob.getByRole('button', { name: 'Find opponent' }).click();
  for (const page of [alice, bob]) {
    await page.getByText('Ranked match · game 1 of 5 · 10+5').waitFor({ timeout: 10_000 });
    await page.getByText(`alice_${tag} 0 – 0 bob_${tag}`).waitFor();
    await page.getByRole('button', { name: 'Resign game' }).waitFor();
  }
  // Colours were drawn at random: exactly one of them is Dark and may act now.
  await alice.waitForTimeout(800);
  const aliceDark = (await alice.locator('rect.hit.clickable').count()) > 0;
  const bobDark = (await bob.locator('rect.hit.clickable').count()) > 0;
  assert.notEqual(aliceDark, bobDark, 'exactly one player moves first');
  const [dark, light] = aliceDark ? [alice, bob] : [bob, alice];
  await dark.getByText(/^Your turn · (10:00|9:\d\d) left$/).waitFor();
  await light.getByText(/^Dark's turn · (10:00|9:\d\d) left$/).waitFor();

  // They really play each other: a turn by Dark shows up for Light.
  await playTurn(dark);
  await light.waitForTimeout(1000);
  assert.equal((await moveLog(light)).length, 1, 'Light sees Dark\'s turn');
  assert.deepEqual(await moveLog(light), await moveLog(dark), 'both see the same move');

  // Carol looks for a casual game, then closes her tab mid-search: she leaves the queue,
  // so Dave (searching soon after, well within the 15-second heartbeat window) is not paired with her.
  const carol = await newPlayer('carol');
  await signUp(carol, 'carol');
  await chooseMode(carol, 'casual');
  await carol.getByRole('button', { name: 'Find opponent' }).click();
  await carol.getByText('The first player looking for a casual game.').waitFor();
  await carol.waitForTimeout(1000);
  await carol.close({ runBeforeUnload: true });

  const dave = await newPlayer('dave');
  await signUp(dave, 'dave');
  await chooseMode(dave, 'casual');
  await dave.getByRole('button', { name: 'Find opponent' }).click();
  await dave.getByText(/^Looking for an opponent…/).waitFor();
  await dave.waitForTimeout(7000); // past at least one heartbeat
  assert.equal(await dave.getByRole('button', { name: 'Resign' }).count(), 0, 'Dave was not paired with Carol, who left');
  await dave.getByRole('button', { name: 'Cancel search' }).click();
  await dave.getByRole('button', { name: 'Find opponent' }).waitFor();

  assert.deepEqual(pageErrors, [], 'no errors in any browser console');
  console.log('matchmaking e2e: passed');
} finally {
  await browser.close();
}
