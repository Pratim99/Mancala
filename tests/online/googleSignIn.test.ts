/**
 * Google sign-in, browser side, without a server: deciding from a session
 * whether the account still has to choose its public username. The server
 * side is in googleSignIn.integration.test.ts, the button in
 * tests/e2e/googleSignIn.e2e.mjs.
 */
import { describe, expect, it } from 'vitest';
import { authUserOf } from '../../src/online/backend';

/** A session whose user has the given metadata (and email; null leaves it out). */
function session(appMetadata: Record<string, unknown>, userMetadata: Record<string, unknown>, email: string | null = 'a@example.com') {
  const user = { id: 'u1', app_metadata: appMetadata, user_metadata: userMetadata, ...(email === null ? {} : { email }) };
  return { user } as unknown as Parameters<typeof authUserOf>[0];
}

describe('authUserOf', () => {
  it('is null when signed out', () => {
    expect(authUserOf(null)).toBeNull();
  });

  it('an email account always has its username (chosen at sign-up)', () => {
    expect(authUserOf(session({ provider: 'email' }, { username: 'ada' }))).toEqual({ id: 'u1', email: 'a@example.com', needsUsername: false });
    // Even if the metadata lost it, the sign-up trigger gave the profile a name; don't nag.
    expect(authUserOf(session({ provider: 'email' }, {}))?.needsUsername).toBe(false);
  });

  it('a new Google account must choose a username; its Google name is not used', () => {
    const user = authUserOf(session({ provider: 'google', providers: ['google'] }, { full_name: 'Ada Lovelace', name: 'Ada Lovelace' }));
    expect(user?.needsUsername).toBe(true);
  });

  it('a Google account that chose a username is done', () => {
    expect(authUserOf(session({ provider: 'google' }, { username: 'ada' }))?.needsUsername).toBe(false);
  });

  it('tolerates a user with no email or metadata', () => {
    expect(authUserOf(session({}, {}, null))).toEqual({ id: 'u1', email: null, needsUsername: false });
  });
});
