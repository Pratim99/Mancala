/**
 * Tests for the page that replaces the old GitHub Pages copy
 * (deploy/redirectPage.ts). The redirect in a real browser is tested by
 * tests/e2e/redirect.e2e.mjs.
 */
import { describe, expect, it } from 'vitest';
import { redirectPage, redirectTarget } from '../../deploy/redirectPage';

const TARGET = 'https://sown-7ih.pages.dev';

describe('redirectTarget', () => {
  it('accepts an https address and drops any query or fragment', () => {
    expect(redirectTarget(TARGET)).toBe(`${TARGET}/`);
    expect(redirectTarget(`${TARGET}/play/?x=1#y`)).toBe(`${TARGET}/play/`);
  });

  it('refuses anything but an absolute https address', () => {
    expect(() => redirectTarget('http://sown-7ih.pages.dev')).toThrow(/https/);
    expect(() => redirectTarget('javascript:alert(1)')).toThrow(/https/);
    expect(() => redirectTarget('/relative')).toThrow();
  });
});

describe('redirectPage', () => {
  const html = redirectPage(TARGET);

  it('forwards with the query string and fragment kept, and has a no-script fallback', () => {
    expect(html).toContain(`location.replace("${TARGET}/" + location.search + location.hash)`);
    expect(html).toContain(`<meta http-equiv="refresh" content="0; url=${TARGET}/">`);
    expect(html).toContain(`<a href="${TARGET}/"`);
  });

  it('points search engines at the new address and keeps the old one out of results', () => {
    expect(html).toContain(`<link rel="canonical" href="${TARGET}/">`);
    expect(html).toContain('<meta name="robots" content="noindex">');
  });

  it('escapes the address so it cannot break out of the page', () => {
    const odd = redirectPage('https://example.com/a"b<c>/</script>');
    expect(odd).not.toContain('</script>/');
    expect(odd).not.toContain('a"b');
    expect(odd.match(/<script>/g)).toHaveLength(1);
  });
});
