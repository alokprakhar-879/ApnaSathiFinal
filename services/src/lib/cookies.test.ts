import { describe, expect, it } from 'vitest';
import { AUTH_COOKIE_NAMES, TOKEN_LIFETIMES } from '@saathi/shared';
import {
  buildAuthSetCookieHeaders,
  buildClearAuthCookieHeaders,
  parseCookieHeader,
  signPayload,
  verifySignedPayload,
} from './cookies.js';

describe('auth cookies', () => {
  it('sets HttpOnly, Secure, SameSite=Lax cookies with 365-day refresh lifetime', () => {
    const headers = buildAuthSetCookieHeaders(
      {
        accessToken: 'acc-123',
        idToken: 'id-456',
        refreshToken: 'ref-789',
      },
      true,
    );

    expect(headers).toHaveLength(3);
    expect(headers[0]).toContain(`${AUTH_COOKIE_NAMES.accessToken}=acc-123`);
    expect(headers[0]).toContain('HttpOnly');
    expect(headers[0]).toContain('Secure');
    expect(headers[0]).toContain('SameSite=Lax');
    expect(headers[0]).toContain(`Max-Age=${TOKEN_LIFETIMES.accessTokenSeconds}`);

    expect(headers[2]).toContain(`${AUTH_COOKIE_NAMES.refreshToken}=ref-789`);
    expect(headers[2]).toContain(`Max-Age=${TOKEN_LIFETIMES.refreshTokenSeconds}`);
  });

  it('clears all auth cookies on logout', () => {
    const cleared = buildClearAuthCookieHeaders(true);
    expect(cleared.length).toBeGreaterThanOrEqual(4);
    for (const c of cleared) {
      expect(c).toContain('Max-Age=0');
      expect(c).toContain('HttpOnly');
    }
  });

  it('parses Cookie headers safely', () => {
    const parsed = parseCookieHeader('saathi_access=abc%20123; saathi_refresh=xyz');
    expect(parsed.saathi_access).toBe('abc 123');
    expect(parsed.saathi_refresh).toBe('xyz');
  });

  it('signs and verifies PKCE state payloads and rejects tampering', () => {
    const secret = 'test-signing-secret-at-least-16';
    const token = signPayload(JSON.stringify({ state: 'st1', verifier: 'ver1' }), secret);
    const decoded = verifySignedPayload<{ state: string; verifier: string }>(token, secret);
    expect(decoded).toEqual({ state: 'st1', verifier: 'ver1' });

    const tampered = `${token.slice(0, -2)}AA`;
    expect(verifySignedPayload(tampered, secret)).toBeNull();
  });
});
