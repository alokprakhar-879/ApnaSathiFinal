import type { APIGatewayProxyEvent } from 'aws-lambda';
import { describe, expect, it, vi } from 'vitest';
import { InMemoryOtpRepository, OtpService } from '@saathi/shared/otp';
import { createAuthHandler } from './auth.js';
import { DynamoRateLimiter, type RateLimitDocClient } from '../lib/rateLimiter.js';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { GetCommand, type UpdateCommand } from '@aws-sdk/lib-dynamodb';

class SimpleRateDb implements RateLimitDocClient {
  private rows = new Map<string, Record<string, unknown>>();
  async send(command: GetCommand | UpdateCommand) {
    if (command instanceof GetCommand) {
      return { Item: this.rows.get(String(command.input.Key?.pk)) };
    }
    const pk = String(command.input.Key?.pk);
    const existing = this.rows.get(pk);
    const vals = command.input.ExpressionAttributeValues ?? {};
    const cond = command.input.ConditionExpression ?? '';
    const now = Number(vals[':now']);
    const maxAttempts = Number(vals[':maxAttempts']);
    if (cond.includes('attempts < :maxAttempts')) {
      const cur = Number(existing?.attempts ?? 0);
      if (cur >= maxAttempts) {
        throw new ConditionalCheckFailedException({ message: 'limit', $metadata: {} });
      }
    } else if (cond.includes('windowStartEpochSec <= :windowCutoff')) {
      throw new ConditionalCheckFailedException({ message: 'not expired', $metadata: {} });
    }
    const next: Record<string, unknown> = existing ? { ...existing } : { pk };
    if (command.input.UpdateExpression?.includes('if_not_exists(attempts')) {
      next.attempts = Number(next.attempts ?? 0) + 1;
      next.windowStartEpochSec = next.windowStartEpochSec ?? now;
    } else if (command.input.UpdateExpression?.includes('lockedUntilEpochSec = :lockUntil')) {
      next.lockedUntilEpochSec = vals[':lockUntil'];
    }
    this.rows.set(pk, next);
    return { Attributes: next };
  }
}

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.sig`;
}

function makeEvent(overrides: Partial<APIGatewayProxyEvent>): APIGatewayProxyEvent {
  return {
    httpMethod: 'GET',
    path: '/api/auth/session',
    headers: { origin: 'https://app.saathi.in' },
    multiValueHeaders: {},
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    pathParameters: null,
    stageVariables: null,
    body: null,
    isBase64Encoded: false,
    requestContext: {
      accountId: '1',
      apiId: '1',
      authorizer: null,
      protocol: 'HTTP/1.1',
      httpMethod: overrides.httpMethod ?? 'GET',
      identity: { sourceIp: '203.0.113.5' } as APIGatewayProxyEvent['requestContext']['identity'],
      path: overrides.path ?? '/api/auth/session',
      stage: 'dev',
      requestId: 'req-1',
      requestTimeEpoch: Date.now(),
      resourceId: 'res-1',
      resourcePath: overrides.path ?? '/api/auth/session',
    },
    resource: overrides.path ?? '/api/auth/session',
    ...overrides,
  };
}

describe('Auth Lambda Handler', () => {
  const signingSecret = 'test-auth-signing-secret-min-32-chars!!';

  function setup(nowSec = 1_700_000_000) {
    const rateLimiter = new DynamoRateLimiter(new SimpleRateDb(), 'rate-table', () => nowSec);
    const otpRepo = new InMemoryOtpRepository();
    const otpService = new OtpService(otpRepo, () => signingSecret, () => nowSec * 1000);
    const revokeToken = vi.fn(async () => undefined);
    const globalSignOut = vi.fn(async () => undefined);
    const exchangeToken = vi.fn(async (params: Record<string, string>) => {
      if (params.grant_type === 'refresh_token' && params.refresh_token === 'revoked-ref') {
        throw new Error('invalid_grant');
      }
      return {
        access_token: 'acc-token-1',
        id_token: makeJwt({
          sub: 'user-123',
          email: 'asha@example.com',
          name: 'Asha Devi',
          'cognito:groups': ['client'],
          exp: nowSec + 3600,
        }),
        refresh_token: 'ref-token-365d',
        expires_in: 3600,
        token_type: 'Bearer',
      };
    });

    const handler = createAuthHandler({
      config: {
        env: 'dev',
        cognitoDomain: 'https://saathi-dev.auth.ap-south-1.amazoncognito.com',
        cognitoClientId: 'client-123',
        cognitoUserPoolId: 'ap-south-1_pool',
        redirectUri: 'https://app.saathi.in/auth/callback',
        allowedOrigins: ['https://app.saathi.in'],
        secureCookies: true,
        rateLimitTableName: 'rate-table',
        auditTableName: 'audit-table',
      },
      rateLimiter,
      otpService,
      cognitoClient: { revokeToken, globalSignOut },
      exchangeToken,
      getSigningSecret: async () => signingSecret,
      nowEpochSec: () => nowSec,
    });

    return { handler, revokeToken, globalSignOut, exchangeToken, otpRepo };
  }

  it('locks CORS strictly to configured domain', async () => {
    const { handler } = setup();
    const okRes = await handler(makeEvent({ headers: { origin: 'https://app.saathi.in' } }));
    expect(okRes.headers?.['Access-Control-Allow-Origin']).toBe('https://app.saathi.in');

    const badRes = await handler(makeEvent({ headers: { origin: 'https://evil.example.com' } }));
    expect(badRes.headers?.['Access-Control-Allow-Origin']).toBeUndefined();
  });

  it('runs PKCE login-url -> callback -> HttpOnly cookies -> silent session refresh -> logout revocation', async () => {
    const nowSec = 1_700_000_000;
    const { handler, revokeToken, globalSignOut } = setup(nowSec);

    // 1. Login URL
    const loginRes = await handler(makeEvent({ httpMethod: 'GET', path: '/api/auth/login-url' }));
    expect(loginRes.statusCode).toBe(200);
    const loginBody = JSON.parse(loginRes.body) as { url: string };
    expect(loginBody.url).toContain('code_challenge_method=S256');
    expect(loginBody.url).toContain('identity_provider=Google');

    const urlObj = new URL(loginBody.url);
    const state = urlObj.searchParams.get('state')!;
    const pkceCookieHeader = String(loginRes.multiValueHeaders?.['Set-Cookie']?.[0] ?? '');
    const pkceCookiePair = pkceCookieHeader.split(';')[0]!;

    // 2. Callback exchange
    const cbRes = await handler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/auth/callback',
        headers: { origin: 'https://app.saathi.in', cookie: pkceCookiePair },
        body: JSON.stringify({ code: 'auth-code-1', state }),
      }),
    );
    expect(cbRes.statusCode).toBe(200);
    const cbBody = JSON.parse(cbRes.body);
    expect(cbBody.authenticated).toBe(true);
    expect(cbBody.user.name).toBe('Asha Devi');
    // Ensure no tokens leaked in response body
    expect(cbRes.body).not.toContain('acc-token-1');
    expect(cbRes.body).not.toContain('ref-token-365d');

    const setCookies = (cbRes.multiValueHeaders?.['Set-Cookie'] ?? []).map(String);
    const refreshCookie = setCookies.find((c) => c.startsWith('saathi_refresh='))!;
    expect(refreshCookie).toContain('HttpOnly');
    expect(refreshCookie).toContain('Secure');
    expect(refreshCookie).toContain('SameSite=Lax');
    expect(refreshCookie).toContain('Max-Age=31536000');

    // 3. Browser restarted with only refresh cookie -> /session refreshes silently
    const refreshPair = refreshCookie.split(';')[0]!;
    const sessionRes = await handler(
      makeEvent({
        httpMethod: 'GET',
        path: '/api/auth/session',
        headers: { origin: 'https://app.saathi.in', cookie: refreshPair },
      }),
    );
    expect(sessionRes.statusCode).toBe(200);
    expect(JSON.parse(sessionRes.body).authenticated).toBe(true);

    // 4. Logout this device revokes refresh token & clears cookies
    const logoutRes = await handler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/auth/logout',
        headers: { origin: 'https://app.saathi.in', cookie: refreshPair },
      }),
    );
    expect(logoutRes.statusCode).toBe(200);
    expect(revokeToken).toHaveBeenCalledWith('ref-token-365d');
    expect(
      (logoutRes.multiValueHeaders?.['Set-Cookie'] ?? []).map(String).every((c) => c.includes('Max-Age=0')),
    ).toBe(true);

    // 5. Logout everywhere calls globalSignOut + revokeToken
    const accessPair = setCookies.find((c) => c.startsWith('saathi_access='))!.split(';')[0]!;
    const logoutAllRes = await handler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/auth/logout-all',
        headers: { origin: 'https://app.saathi.in', cookie: `${accessPair}; ${refreshPair}` },
      }),
    );
    expect(logoutAllRes.statusCode).toBe(200);
    expect(globalSignOut).toHaveBeenCalledWith('acc-token-1');
    expect(revokeToken).toHaveBeenCalledTimes(2);
  });

  it('handles revoked refresh token gracefully with SESSION_REVOKED and clears cookies', async () => {
    const { handler } = setup();
    const res = await handler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/auth/refresh',
        headers: { origin: 'https://app.saathi.in', cookie: 'saathi_refresh=revoked-ref' },
      }),
    );
    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res.body).errorCode).toBe('SESSION_REVOKED');
    expect(
      (res.multiValueHeaders?.['Set-Cookie'] ?? []).map(String).some((c) => c.includes('Max-Age=0')),
    ).toBe(true);
  });

  it('uses direct Google OAuth PKCE fallback in dev when Cognito is still a placeholder', async () => {
    const rateLimiter = new DynamoRateLimiter(new SimpleRateDb(), 'rate-table', () => 1_700_000_000);
    const otpService = new OtpService(new InMemoryOtpRepository(), () => signingSecret, () => 1_700_000_000_000);
    const exchangeToken = vi.fn(async () => ({
      access_token: 'google-acc',
      id_token: makeJwt({
        sub: 'google-sub-1',
        email: 'ankit@example.com',
        name: 'Ankit',
        exp: 1_700_003_600,
      }),
      refresh_token: 'google-ref',
      expires_in: 3600,
      token_type: 'Bearer',
    }));

    const missingSecretHandler = createAuthHandler({
      config: {
        env: 'dev',
        cognitoDomain: 'https://saathi-dev-REPLACE.auth.ap-south-1.amazoncognito.com',
        cognitoClientId: 'REPLACE_WITH_COGNITO_APP_CLIENT_ID',
        cognitoUserPoolId: 'ap-south-1_REPLACE_ME',
        googleClientId: 'demo-google-client.apps.googleusercontent.com',
        googleClientSecretConfigured: false,
        redirectUri: 'http://localhost:5173/auth/callback',
        allowedOrigins: ['http://localhost:5173'],
        secureCookies: false,
        rateLimitTableName: 'rate-table',
        auditTableName: 'audit-table',
      },
      rateLimiter,
      otpService,
      cognitoClient: { revokeToken: async () => undefined, globalSignOut: async () => undefined },
      exchangeToken,
      getSigningSecret: async () => signingSecret,
      nowEpochSec: () => 1_700_000_000,
    });

    const missingRes = await missingSecretHandler(
      makeEvent({
        httpMethod: 'GET',
        path: '/api/auth/login-url',
        headers: { origin: 'http://localhost:5173' },
      }),
    );
    expect(missingRes.statusCode).toBe(400);
    expect(JSON.parse(missingRes.body).errorCode).toBe('GOOGLE_SECRET_MISSING');

    const readyHandler = createAuthHandler({
      config: {
        env: 'dev',
        cognitoDomain: 'https://saathi-dev-REPLACE.auth.ap-south-1.amazoncognito.com',
        cognitoClientId: 'REPLACE_WITH_COGNITO_APP_CLIENT_ID',
        cognitoUserPoolId: 'ap-south-1_REPLACE_ME',
        googleClientId: 'demo-google-client.apps.googleusercontent.com',
        googleClientSecretConfigured: true,
        redirectUri: 'http://localhost:5173/auth/callback',
        allowedOrigins: ['http://localhost:5173'],
        secureCookies: false,
        rateLimitTableName: 'rate-table',
        auditTableName: 'audit-table',
      },
      rateLimiter: new DynamoRateLimiter(new SimpleRateDb(), 'rate-table', () => 1_700_000_000),
      otpService,
      cognitoClient: { revokeToken: async () => undefined, globalSignOut: async () => undefined },
      exchangeToken,
      getSigningSecret: async () => signingSecret,
      nowEpochSec: () => 1_700_000_000,
    });

    const loginRes = await readyHandler(
      makeEvent({
        httpMethod: 'GET',
        path: '/api/auth/login-url',
        headers: { origin: 'http://localhost:5173' },
      }),
    );
    expect(loginRes.statusCode).toBe(200);
    const parsedUrl = new URL(JSON.parse(loginRes.body).url as string);
    expect(parsedUrl.origin).toBe('https://accounts.google.com');
    expect(parsedUrl.searchParams.get('client_id')).toBe(
      'demo-google-client.apps.googleusercontent.com',
    );
    const state = parsedUrl.searchParams.get('state')!;
    const pkceCookie = String((loginRes.multiValueHeaders?.['Set-Cookie'] ?? [])[0]).split(';')[0]!;

    const cbRes = await readyHandler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/auth/callback',
        headers: { origin: 'http://localhost:5173', cookie: pkceCookie },
        body: JSON.stringify({ code: 'google-code-123', state }),
      }),
    );
    expect(cbRes.statusCode).toBe(200);
    expect(exchangeToken).toHaveBeenCalledWith(
      expect.objectContaining({
        client_id: 'demo-google-client.apps.googleusercontent.com',
        code: 'google-code-123',
      }),
    );
    expect(JSON.parse(cbRes.body).user.email).toBe('ankit@example.com');
  });
});
