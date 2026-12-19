import { createHmac, timingSafeEqual } from 'node:crypto';
import { AUTH_COOKIE_NAMES, TOKEN_LIFETIMES } from '@saathi/shared';

export interface CookieOptions {
  maxAgeSeconds: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Lax' | 'Strict' | 'None';
  path?: string;
}

export function serializeCookie(name: string, value: string, options: CookieOptions): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path ?? '/'}`);
  parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`);

  if (options.maxAgeSeconds === 0) {
    parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  }
  if (options.httpOnly !== false) {
    parts.push('HttpOnly');
  }
  if (options.secure !== false) {
    parts.push('Secure');
  }
  parts.push(`SameSite=${options.sameSite ?? 'Lax'}`);

  return parts.join('; ');
}

export function parseCookieHeader(cookieHeader?: string | null): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }
  const result: Record<string, string> = {};
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) {
      continue;
    }
    const key = pair.slice(0, eqIndex).trim();
    const rawVal = pair.slice(eqIndex + 1).trim();
    if (!key) {
      continue;
    }
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

export interface AuthTokenBundle {
  accessToken: string;
  idToken: string;
  refreshToken?: string;
  expiresInSeconds?: number;
  sessionMetaJson?: string;
}

export function buildAuthSetCookieHeaders(
  bundle: AuthTokenBundle,
  secureCookies: boolean,
): string[] {
  const shortMaxAge = bundle.expiresInSeconds ?? TOKEN_LIFETIMES.accessTokenSeconds;
  const cookies: string[] = [
    serializeCookie(AUTH_COOKIE_NAMES.accessToken, bundle.accessToken, {
      maxAgeSeconds: shortMaxAge,
      httpOnly: true,
      secure: secureCookies,
      sameSite: 'Lax',
    }),
    serializeCookie(AUTH_COOKIE_NAMES.idToken, bundle.idToken, {
      maxAgeSeconds: shortMaxAge,
      httpOnly: true,
      secure: secureCookies,
      sameSite: 'Lax',
    }),
  ];

  if (bundle.refreshToken) {
    cookies.push(
      serializeCookie(AUTH_COOKIE_NAMES.refreshToken, bundle.refreshToken, {
        maxAgeSeconds: TOKEN_LIFETIMES.refreshTokenSeconds,
        httpOnly: true,
        secure: secureCookies,
        sameSite: 'Lax',
      }),
    );
  }

  if (bundle.sessionMetaJson) {
    cookies.push(
      serializeCookie(AUTH_COOKIE_NAMES.sessionMeta, bundle.sessionMetaJson, {
        maxAgeSeconds: TOKEN_LIFETIMES.refreshTokenSeconds,
        httpOnly: true,
        secure: secureCookies,
        sameSite: 'Lax',
      }),
    );
  }

  return cookies;
}

export function buildClearAuthCookieHeaders(secureCookies: boolean): string[] {
  return [
    AUTH_COOKIE_NAMES.accessToken,
    AUTH_COOKIE_NAMES.idToken,
    AUTH_COOKIE_NAMES.refreshToken,
    AUTH_COOKIE_NAMES.sessionMeta,
    'saathi_pkce',
  ].map((name) =>
    serializeCookie(name, '', {
      maxAgeSeconds: 0,
      httpOnly: true,
      secure: secureCookies,
      sameSite: 'Lax',
    }),
  );
}

export function signPayload(payloadJson: string, secret: string): string {
  const payloadB64 = Buffer.from(payloadJson, 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(payloadB64).digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifySignedPayload<T>(token: string, secret: string): T | null {
  const parts = token.split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) {
    return null;
  }
  const expectedSig = createHmac('sha256', secret).update(payloadB64).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}
