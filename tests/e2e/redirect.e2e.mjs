/**
 * Browser test of the "Sown has moved" page that replaces the old GitHub
 * Pages copy: in a real Chromium, old addresses (the home page, an invite
 * link, an email link with a token in the fragment, an unknown path served
 * by 404.html) all end up on the new address with their query and fragment.
 * Both hosts are answered locally by the test, so no network is used.
 *   node tests/e2e/redirect.e2e.mjs
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const OLD = 'https://pratim99.github.io/Sown/';
const NEW = 'https://sown-7ih.pages.dev/';
const dir = mkdtempSync(join(tmpdir(), 'sown-redirect-'));
execFileSync(process.execPath, ['scripts/build-redirect.mjs', NEW, dir]);
const index = readFileSync(join(dir, 'index.html'), 'utf8');
const notFound = readFileSync(join(dir, '404.html'), 'utf8');

const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});

/** Opens `from` in a fresh browser and returns the address it ends up on. */
async function landing(from, javaScriptEnabled = true) {
  const ctx = await browser.newContext({ javaScriptEnabled });
  // The old host serves the generated site the way GitHub Pages does: index.html for the folder, 404.html otherwise.
  await ctx.route('https://pratim99.github.io/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const isIndex = path === '/Sown/' || path === '/Sown/index.html';
    return route.fulfill({ status: isIndex ? 200 : 404, contentType: 'text/html', body: isIndex ? index : notFound });
  });
  await ctx.route(`${NEW}**`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p id="new">new site</p>' }));
  const page = await ctx.newPage();
  await page.goto(from);
  await page.locator('#new').waitFor({ timeout: 5000 });
  const url = page.url();
  await ctx.close();
  return url;
}

try {
  assert.equal(await landing(OLD), NEW);
  assert.equal(await landing(`${OLD}?game=ABC234`), `${NEW}?game=ABC234`, 'invite links keep their code');
  const token = '#access_token=eyJ.a.b&refresh_token=r1&type=recovery';
  assert.equal(await landing(`${OLD}${token}`), `${NEW}${token}`, 'email links keep their fragment');
  assert.equal(await landing(`${OLD}assets/old-file.js`), NEW, 'unknown old paths land on the game');
  assert.equal(await landing(OLD, false), NEW, 'without JavaScript the meta refresh still forwards');
  console.log('redirect e2e: passed');
} finally {
  await browser.close();
}
