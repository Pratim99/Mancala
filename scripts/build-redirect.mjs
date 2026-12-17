/**
 * Writes the "Sown has moved" site for GitHub Pages into a folder:
 *   node scripts/build-redirect.mjs <target-url> <out-dir>
 * index.html and 404.html both forward to <target-url> (see deploy/redirectPage.ts).
 * Used by .github/workflows/deploy.yml after each Cloudflare Pages deploy.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { redirectPage } from '../deploy/redirectPage.ts';

const [target, outDir] = process.argv.slice(2);
if (!target || !outDir) {
  console.error('usage: node scripts/build-redirect.mjs <target-url> <out-dir>');
  process.exit(2);
}
const html = redirectPage(target);
mkdirSync(outDir, { recursive: true });
for (const name of ['index.html', '404.html']) writeFileSync(join(outDir, name), html);
// GitHub Pages runs Jekyll on plain folders unless told not to.
writeFileSync(join(outDir, '.nojekyll'), '');
console.log(`Redirect site for ${target} written to ${outDir}`);
