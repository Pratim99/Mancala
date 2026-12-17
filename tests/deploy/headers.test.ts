/**
 * Tests for the generated `_headers` file (deploy/headers.ts): the security
 * policy allows exactly the services the build uses, and the file is in the
 * format Cloudflare Pages reads.
 */
import { describe, expect, it } from 'vitest';
import {
  TURNSTILE_ORIGIN,
  WEB_ANALYTICS_BEACON_ORIGIN,
  WEB_ANALYTICS_SCRIPT_ORIGIN,
  contentSecurityPolicy,
  headersFile,
  supabaseOrigins,
} from '../../deploy/headers';

/** Splits a CSP string into a map of directive name to its values. */
function parseCsp(csp: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const part of csp.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) out.set(name, values);
  }
  return out;
}

const SUPABASE = 'https://abcdefgh.supabase.co';

describe('supabaseOrigins', () => {
  it('allows the project over https and its realtime socket over wss', () => {
    expect(supabaseOrigins(`${SUPABASE}/`)).toEqual([SUPABASE, 'wss://abcdefgh.supabase.co']);
    expect(supabaseOrigins('http://127.0.0.1:54321')).toEqual(['http://127.0.0.1:54321', 'ws://127.0.0.1:54321']);
    expect(supabaseOrigins(null)).toEqual([]);
  });

  it('fails the build for a URL that is not http(s)', () => {
    expect(() => supabaseOrigins('ftp://example.com')).toThrow(/http\(s\)/);
    expect(() => supabaseOrigins('not a url')).toThrow();
  });
});

describe('contentSecurityPolicy', () => {
  it('locks an offline-only build to its own files and Cloudflare Web Analytics', () => {
    const csp = parseCsp(contentSecurityPolicy({ supabaseUrl: null, turnstile: false }));
    expect(csp.get('default-src')).toEqual(["'self'"]);
    expect(csp.get('script-src')).toEqual(["'self'", WEB_ANALYTICS_SCRIPT_ORIGIN]);
    expect(csp.get('connect-src')).toEqual(["'self'", WEB_ANALYTICS_BEACON_ORIGIN]);
    expect(csp.get('frame-src')).toEqual(["'none'"]);
    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.has('upgrade-insecure-requests')).toBe(true);
    // No inline or eval'd scripts are ever allowed.
    expect(csp.get('script-src')!.join(' ')).not.toMatch(/unsafe/);
  });

  it('adds Supabase and Turnstile when the build uses them', () => {
    const csp = parseCsp(contentSecurityPolicy({ supabaseUrl: SUPABASE, turnstile: true }));
    expect(csp.get('connect-src')).toEqual(["'self'", SUPABASE, 'wss://abcdefgh.supabase.co', WEB_ANALYTICS_BEACON_ORIGIN]);
    expect(csp.get('script-src')).toEqual(["'self'", TURNSTILE_ORIGIN, WEB_ANALYTICS_SCRIPT_ORIGIN]);
    expect(csp.get('frame-src')).toEqual([TURNSTILE_ORIGIN]);
  });

  it('keeps http requests to a local backend working', () => {
    const csp = parseCsp(contentSecurityPolicy({ supabaseUrl: 'http://127.0.0.1:54321', turnstile: false }));
    expect(csp.has('upgrade-insecure-requests')).toBe(false);
  });
});

describe('headersFile', () => {
  it('applies the security headers to every path and long caching to hashed assets', () => {
    const file = headersFile({ supabaseUrl: SUPABASE, turnstile: true });
    const lines = file.split('\n');
    const all = lines.indexOf('/*');
    const assets = lines.indexOf('/assets/*');
    expect(all).toBeGreaterThan(-1);
    expect(assets).toBeGreaterThan(all);
    const rootHeaders = lines.slice(all + 1, assets).filter((l) => l.startsWith('  ')).map((l) => l.trim().split(':')[0]);
    expect(rootHeaders).toEqual([
      'Content-Security-Policy', 'Strict-Transport-Security', 'X-Content-Type-Options', 'X-Frame-Options',
      'Referrer-Policy', 'Permissions-Policy', 'Cross-Origin-Opener-Policy',
    ]);
    expect(lines[assets + 1]).toBe('  Cache-Control: public, max-age=31536000, immutable');
    // Cloudflare Pages: header lines are indented under their path, and comments start with '#'.
    for (const line of lines) expect(line === '' || line.startsWith('#') || line.startsWith('/') || line.startsWith('  ')).toBe(true);
  });
});
