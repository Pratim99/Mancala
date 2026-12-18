/**
 * Browser end-to-end test of online play: two separate browsers (two
 * accounts) play through the real UI, a real Supabase stack and the real
 * game server function. Every check throws on failure; nothing is mocked.
 *
 * Needs: the local stack running (`npx supabase start`, after
 * `npm run build:functions`) and the dev server started with the stack's URL
 * and key in .env.local (`npm run dev`). Then:
 *   npm run test:e2e                 (E2E_BASE_URL defaults to http://localhost:5173/)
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

/** The move-log lines shown in the panel. */
async function moveLog(page) {
  return page.locator('ol li').filter({ hasText: /^\d+\. / }).allTextContents();
}

/** Plays one full turn (place, then sow) by clicking the first highlighted cells. */
async function playTurn(page) {
  await page.locator('rect.hit.clickable').first().click({ timeout: 10_000 }); // place on the ring
  await page.waitForTimeout(600);
  await page.locator('rect.hit.clickable').first().click({ timeout: 10_000 }); // pick a sow origin
  await page.locator('[data-dir]').first().click();                            // pick a direction
  await page.waitForTimeout(900);
}

try {
  // Alice starts a ranked match (the default game type) and invites Bob.
  const alice = await newPlayer('alice');
  await alice.goto(BASE);
  // The header's account button is the visible way in: it opens the sign-in form.
  await alice.getByRole('button', { name: 'Sign in to play online' }).click();
  await signUp(alice, 'alice');
  await alice.getByRole('button', { name: `alice_${tag} 1200` }).waitFor();
  assert.match(await alice.getByLabel('Game type').locator('option:checked').textContent(), /^Ranked match · best of 5 · 10\+5$/);
  await alice.getByRole('button', { name: 'New game', exact: true }).click();
  const invite = await alice.getByLabel('Invite link').inputValue();
  assert.match(invite, /\?game=[A-Z2-9]{6}$/, 'invite link carries a 6-character code');

  const bob = await newPlayer('bob');
  await bob.goto(invite);
  await signUp(bob, 'bob');
  await bob.getByRole('button', { name: 'Resign game' }).waitFor();
  await alice.getByRole('button', { name: 'Resign game' }).waitFor();

  // Both see game 1 of the match, the 0–0 score and Dark's 10-minute clock running.
  await alice.getByText('Ranked match · game 1 of 5 · 10+5').waitFor();
  await bob.getByText(`alice_${tag} 0 – 0 bob_${tag}`).waitFor();
  await alice.getByText(/^Your turn · (10:00|9:\d\d) left$/).waitFor();
  await bob.getByText(/^Dark's turn · (10:00|9:\d\d) left$/).waitFor();
  // Bob (Light) must not be able to act on Alice's turn.
  assert.equal(await bob.locator('rect.hit.clickable').count(), 0, 'no clickable cells on the opponent\'s turn');

  for (let turn = 0; turn < 4; turn++) await playTurn(turn % 2 === 0 ? alice : bob);
  await alice.waitForTimeout(1000);
  const logA = await moveLog(alice);
  const logB = await moveLog(bob);
  assert.equal(logA.length, 4, 'four turns in Alice\'s log');
  assert.deepEqual(logB, logA, 'both players see the same moves');
  // Each finished turn added the 5-second increment: Dark's clock is not running now and shows more than 9 minutes.
  assert.match(await bob.locator('[data-clock=Dark]').textContent(), /^(10:0\d|9:\d\d)$/);

  // A reload resumes the same game from the server.
  await bob.reload();
  await bob.getByRole('button', { name: 'Resign game' }).waitFor();
  await bob.waitForTimeout(500);
  assert.deepEqual(await moveLog(bob), logA, 'the game is restored after a reload');

  // Bob resigns game 1: the match goes on to game 2 with colours swapped, and nobody's rating moves yet.
  await bob.getByRole('button', { name: 'Resign game' }).click();
  await bob.getByRole('button', { name: 'Confirm resign game' }).click();
  await alice.getByRole('heading', { name: 'You win' }).waitFor();
  await alice.getByRole('button', { name: 'View board' }).click();
  await alice.getByText(`alice_${tag} 1 – 0 bob_${tag}`).waitFor();
  await alice.getByText("Game 2 of the match is ready; you play Light. Dark's clock starts 30 seconds after the last game ended, or at Dark's first move.").waitFor();
  await alice.getByText('Dark · 1200').waitFor();
  await alice.getByRole('button', { name: `alice_${tag} 1200` }).waitFor();
  await bob.getByRole('button', { name: 'Play game 2' }).click();
  await alice.getByRole('button', { name: 'Play game 2' }).click();
  await bob.getByText('Ranked match · game 2 of 5 · 10+5').waitFor();
  // The break between games: Bob's clock waits for him (up to 30 s) and shows his full 10 minutes.
  await bob.getByText(/^Your turn · your clock starts in 0:[0-3]\d or at your first move$/).waitFor();
  await alice.getByText(/^Dark's turn · their clock starts in 0:[0-3]\d or at their first move$/).waitFor();
  assert.equal(await bob.locator('[data-clock="Dark"]').textContent(), '10:00', 'the break takes nothing off the clock');
  assert.equal(await alice.locator('rect.hit.clickable').count(), 0, 'Alice is Light in game 2 and waits');

  // Alice concedes the match at 1–1: Bob wins it, and only now are ratings moved, once.
  await alice.getByRole('button', { name: 'Concede match' }).click();
  await alice.getByRole('button', { name: 'Confirm concede match' }).click();
  await bob.getByRole('heading', { name: 'You win' }).waitFor();
  await bob.getByRole('button', { name: 'View board' }).click();
  await bob.getByText(`You won the match: alice_${tag} conceded at 1–1. Rating +20.`).waitFor();
  await alice.getByText(`bob_${tag} won the match: you conceded at 1–1. Rating -20.`).waitFor();

  await bob.getByRole('button', { name: `bob_${tag} 1220?` }).waitFor();
  await alice.getByRole('button', { name: `alice_${tag} 1180?` }).waitFor();
  await bob.getByRole('button', { name: 'Back to lobby' }).click();
  await bob.getByText('Rating 1220? · 1–0–0').waitFor();

  assert.deepEqual(pageErrors, [], 'no errors in either browser console');
  console.log('online e2e: passed');
} finally {
  await browser.close();
}
