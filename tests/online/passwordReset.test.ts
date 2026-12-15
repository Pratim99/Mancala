/**
 * Password reset, browser side, without a server: reading the result of an
 * email link from the page address, and turning Supabase Auth errors into
 * messages for the player. The whole flow against a real Supabase stack is in
 * passwordReset.integration.test.ts and tests/e2e/passwordReset.e2e.mjs.
 */
import { describe, expect, it } from 'vitest';
import { authReturnUrl, readAuthRedirect, withoutAuthParams } from '../../src/online/authRedirect';
import { OnlineError, authError } from '../../src/online/backend';

const PAGE = 'https://sown-7ih.pages.dev/';

describe('readAuthRedirect', () => {
  it('returns null for an ordinary page address', () => {
    expect(readAuthRedirect(PAGE)).toBeNull();
    expect(readAuthRedirect(`${PAGE}?game=ABC234`)).toBeNull();
    expect(readAuthRedirect(`${PAGE}#rules`)).toBeNull();
  });

  it('recognises a working password reset link', () => {
    const href = `${PAGE}#access_token=eyJ.a.b&expires_at=1&expires_in=3600&refresh_token=r1&token_type=bearer&type=recovery`;
    expect(readAuthRedirect(href)).toEqual({ kind: 'recovery' });
  });

  it('treats other working links (confirm your email) as a plain sign-in', () => {
    expect(readAuthRedirect(`${PAGE}#access_token=eyJ.a.b&refresh_token=r1&type=signup`)).toEqual({ kind: 'signin' });
  });

  it('explains an expired or reused link in plain words', () => {
    const href = `${PAGE}#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`;
    const result = readAuthRedirect(href);
    expect(result).toMatchObject({ kind: 'error', code: 'otp_expired' });
    expect(result?.kind === 'error' && result.message).toMatch(/expired or was already used/);
  });

  it('falls back to the server description for an unknown error, read from the query string too', () => {
    const result = readAuthRedirect(`${PAGE}?error=server_error&error_description=Something+odd`);
    expect(result).toEqual({ kind: 'error', code: 'server_error', message: 'Something odd' });
  });

  it('ignores an address that is not a URL', () => {
    expect(readAuthRedirect('not a url')).toBeNull();
  });
});

describe('auth link addresses', () => {
  it('sends email links back to the page without query or fragment', () => {
    expect(authReturnUrl(`${PAGE}?game=ABC234#x`)).toBe(PAGE);
    expect(authReturnUrl('http://localhost:5173/Sown/index.html?a=1')).toBe('http://localhost:5173/Sown/index.html');
  });

  it('strips the auth fragment and error parameters but keeps other parameters', () => {
    expect(withoutAuthParams(`${PAGE}?game=ABC234&error=access_denied&error_code=otp_expired#error=access_denied`))
      .toBe(`${PAGE}?game=ABC234`);
  });
});

describe('authError', () => {
  /** Runs authError and returns the message it throws. */
  function messageFor(err: { message: string; code?: string }): string {
    try {
      authError(err);
    } catch (e) {
      expect(e).toBeInstanceOf(OnlineError);
      return (e as OnlineError).message;
    }
    throw new Error('authError did not throw');
  }

  it('does nothing without an error', () => {
    expect(() => authError(null)).not.toThrow();
  });

  it('maps known codes to friendly messages', () => {
    expect(messageFor({ code: 'captcha_failed', message: 'captcha protection: request disallowed' })).toMatch(/are you human/);
    expect(messageFor({ code: 'over_email_send_rate_limit', message: 'email rate limit exceeded' })).toMatch(/Too many emails/);
    expect(messageFor({ code: 'same_password', message: 'New password should be different' })).toMatch(/already your password/);
  });

  it('keeps the server message when it already names the wait', () => {
    const message = 'For security purposes, you can only request this after 42 seconds.';
    expect(messageFor({ code: 'over_email_send_rate_limit', message })).toBe(message);
  });

  it('passes unknown errors through', () => {
    expect(messageFor({ code: 'invalid_credentials', message: 'Invalid login credentials' })).toBe('Invalid login credentials');
    expect(messageFor({ message: '' })).toBe('Sign-in failed.');
  });
});
