/**
 * The page that replaces the old GitHub Pages copy of the game
 * (https://pratim99.github.io/Sown/). The game now lives on Cloudflare Pages;
 * old bookmarks, shared invite links (?game=CODE) and links in emails sent
 * before the move (#access_token=…) are forwarded there with their query and
 * fragment intact, so nothing a player saved stops working.
 *
 * The same page is published as index.html and 404.html, so any old address
 * under /Sown/ lands on the game. Search engines are told the new address
 * (canonical link) and not to index the old one.
 */

/** Checks that `target` is an absolute https address and returns it without any query string or fragment. */
export function redirectTarget(target: string): string {
  const url = new URL(target);
  if (url.protocol !== 'https:') throw new Error(`The redirect target must be an https URL, got ${target}`);
  url.search = '';
  url.hash = '';
  return url.toString();
}

/** Escapes text for use inside an HTML attribute or element. */
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Builds the redirect page for `target` (the game's new address). With
 * JavaScript it forwards at once, keeping the query string and fragment;
 * without, a meta refresh and a plain link go to the new address.
 */
export function redirectPage(target: string): string {
  const to = redirectTarget(target);
  const attr = escapeHtml(to);
  // JSON.stringify makes a safe JS string; "<" is escaped so "</script>" can't end the script early.
  const js = JSON.stringify(to).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Sown has moved</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<link rel="canonical" href="${attr}">
<script>location.replace(${js} + location.search + location.hash);</script>
<meta http-equiv="refresh" content="0; url=${attr}">
</head>
<body style="font-family: system-ui, sans-serif; background: #1a120b; color: #f2e6d0; padding: 2rem">
<p>Sown has moved to <a href="${attr}" style="color: #e3b85b">${escapeHtml(to)}</a>.</p>
</body>
</html>
`;
}
