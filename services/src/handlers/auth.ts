import { createHash, randomBytes } from 'node:crypto';
import {
  AdminAddUserToGroupCommand,
  CognitoIdentityProviderClient,
  GlobalSignOutCommand,
  RevokeTokenCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import {
  AUTH_COOKIE_NAMES,
  type AuthIntent,
  type AuthUser,
  type SessionState,
  TOKEN_LIFETIMES,
  type UserGroup,
} from '@saathi/shared';
import { OtpService } from '@saathi/shared/otp';
import {
  buildAuthSetCookieHeaders,
  buildClearAuthCookieHeaders,
  parseCookieHeader,
  serializeCookie,
  signPayload,
  verifySignedPayload,
} from '../lib/cookies.js';
import { DynamoOtpRepository } from '../lib/dynamoOtpRepository.js';
import { DynamoRateLimiter } from '../lib/rateLimiter.js';
import { jsonResponse } from '../lib/response.js';
import { getSecretValue } from '../lib/secrets.js';

export interface AuthConfig {
  env: string;
  cognitoDomain: string;
  cognitoClientId: string;
  cognitoUserPoolId: string;
  googleClientId?: string;
  googleClientSecretConfigured?: boolean;
  redirectUri: string;
  allowedOrigins: string[];
  secureCookies: boolean;
  rateLimitTableName: string;
  auditTableName: string;
  otpSecretArn?: string;
  otpDevSecret?: string;
}

function hasRealConfig(value?: string): boolean {
  return Boolean(value && value.trim().length > 0 && !value.includes('REPLACE'));
}

function isDirectGoogleDevMode(config: AuthConfig): boolean {
  return (
    config.env === 'dev' &&
    (!hasRealConfig(config.cognitoDomain) || !hasRealConfig(config.cognitoClientId)) &&
    hasRealConfig(config.googleClientId)
  );
}

function getOAuthClientId(config: AuthConfig): string {
  return isDirectGoogleDevMode(config) ? config.googleClientId! : config.cognitoClientId;
}

export interface CognitoTokenResponse {
  access_token: string;
  id_token: string;
  refresh_token?: string;
  expires_in: number;
  token_type: string;
}

export interface AuthDependencies {
  config: AuthConfig;
  rateLimiter: DynamoRateLimiter;
  otpService: OtpService;
  cognitoClient: {
    revokeToken(refreshToken: string): Promise<void>;
    globalSignOut(accessToken: string): Promise<void>;
    assignSelfServiceGroup?(subOrUsername: string, group: Exclude<UserGroup, 'admin'>): Promise<void>;
  };
  exchangeToken(params: Record<string, string>): Promise<CognitoTokenResponse>;
  getSigningSecret(): Promise<string>;
  nowEpochSec?: () => number;
}

interface PkceCookiePayload {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  issuedAtSec: number;
}

interface SessionMetaPayload {
  authMethod: 'google' | 'phone_otp';
  selectedIntent?: AuthIntent;
  phoneNumber?: string;
  sub?: string;
}

const VALID_INTENTS: Record<AuthIntent, Exclude<UserGroup, 'admin'>> = {
  need_help: 'client',
  book_for_parent: 'family',
  want_to_help: 'volunteer',
};

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  const parts = jwt.split('.');
  if (parts.length !== 3 || !parts[1]) {
    return null;
  }
  try {
    return JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }
}

function userFromIdToken(
  idToken: string,
  meta: SessionMetaPayload | null,
): { user: AuthUser; exp: number } | null {
  const claims = decodeJwtPayload(idToken);
  if (!claims || typeof claims.sub !== 'string' || typeof claims.exp !== 'number') {
    return null;
  }
  const rawGroups = Array.isArray(claims['cognito:groups']) ? claims['cognito:groups'] : [];
  const groups = rawGroups.filter(
    (g): g is UserGroup =>
      g === 'client' || g === 'family' || g === 'volunteer' || g === 'admin',
  );

  const name =
    typeof claims.name === 'string'
      ? claims.name
      : typeof claims.email === 'string'
        ? claims.email.split('@')[0] ?? 'Saathi User'
        : 'Saathi User';

  return {
    user: {
      sub: claims.sub,
      email: typeof claims.email === 'string' ? claims.email : undefined,
      phoneNumber:
        typeof claims.phone_number === 'string' ? claims.phone_number : meta?.phoneNumber,
      name,
      picture: typeof claims.picture === 'string' ? claims.picture : undefined,
      groups,
      selectedIntent: meta?.selectedIntent,
      authMethod: meta?.authMethod ?? 'google',
    },
    exp: claims.exp,
  };
}

function getClientIp(event: APIGatewayProxyEvent): string {
  const forwarded = event.headers['x-forwarded-for'] ?? event.headers['X-Forwarded-For'];
  if (forwarded) {
    return forwarded.split(',')[0]?.trim() || 'unknown';
  }
  return event.requestContext?.identity?.sourceIp ?? 'unknown';
}

function getRequestOrigin(event: APIGatewayProxyEvent): string | undefined {
  return event.headers.origin ?? event.headers.Origin;
}

function normalizePath(path: string): string {
  return path.replace(/^\/api/, '');
}

export function createAuthHandler(deps: AuthDependencies) {
  const nowSec = deps.nowEpochSec ?? (() => Math.floor(Date.now() / 1000));

  return async function handleAuthEvent(
    event: APIGatewayProxyEvent,
  ): Promise<APIGatewayProxyResult> {
    const origin = getRequestOrigin(event);
    const allowedOrigins = deps.config.allowedOrigins;
    const method = event.httpMethod.toUpperCase();
    const path = normalizePath(event.path);
    const cookies = parseCookieHeader(event.headers.cookie ?? event.headers.Cookie);
    const ip = getClientIp(event);

    const respond = (
      statusCode: number,
      body: unknown,
      setCookies?: string[],
      extraHeaders?: Record<string, string>,
    ) =>
      jsonResponse(statusCode, body, {
        origin,
        allowedOrigins,
        setCookies,
        extraHeaders,
      });

    try {
      // 1. GET /auth/login-url -> start Google OAuth PKCE flow
      if (method === 'GET' && path === '/auth/login-url') {
        const limit = await deps.rateLimiter.consumeAttempt(`ip:${ip}:login_url`, {
          maxAttempts: 10,
          windowSeconds: 300,
          lockSeconds: 300,
        });
        if (!limit.allowed) {
          return respond(
            429,
            { errorCode: 'RATE_LIMITED', retryAfterSeconds: limit.retryAfterSeconds },
            undefined,
            { 'Retry-After': String(limit.retryAfterSeconds) },
          );
        }

        const state = randomBytes(16).toString('base64url');
        const codeVerifier = randomBytes(32).toString('base64url');
        const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
        const signingSecret = await deps.getSigningSecret();

        const pkceToken = signPayload(
          JSON.stringify({
            state,
            codeVerifier,
            redirectUri: deps.config.redirectUri,
            issuedAtSec: nowSec(),
          } satisfies PkceCookiePayload),
          signingSecret,
        );

        let url: string;
        if (isDirectGoogleDevMode(deps.config)) {
          if (deps.config.googleClientSecretConfigured === false) {
            return respond(400, {
              errorCode: 'GOOGLE_SECRET_MISSING',
              message:
                'Add GOOGLE_CLIENT_SECRET in .env (from Google Cloud Console -> OAuth 2.0 Web Client) and add http://localhost:5173/auth/callback as an Authorized redirect URI.',
            });
          }
          const params = new URLSearchParams({
            client_id: deps.config.googleClientId!,
            redirect_uri: deps.config.redirectUri,
            response_type: 'code',
            scope: 'openid email profile',
            state,
            code_challenge: codeChallenge,
            code_challenge_method: 'S256',
            access_type: 'offline',
            prompt: 'consent select_account',
          });
          url = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
        } else {
          if (
            !hasRealConfig(deps.config.cognitoDomain) ||
            !hasRealConfig(deps.config.cognitoClientId)
          ) {
            return respond(400, {
              errorCode: 'AUTH_NOT_CONFIGURED',
              message: 'Configure Amazon Cognito or Google OAuth credentials in .env.',
            });
          }
          const params = new URLSearchParams({
            client_id: deps.config.cognitoClientId,
            response_type: 'code',
            scope: 'openid email profile',
            redirect_uri: deps.config.redirectUri,
            state,
            code_challenge: codeChallenge,
            code_challenge_method: 'S256',
            identity_provider: 'Google',
          });
          url = `${deps.config.cognitoDomain.replace(/\/$/, '')}/oauth2/authorize?${params.toString()}`;
        }
        const pkceCookie = serializeCookie('saathi_pkce', pkceToken, {
          maxAgeSeconds: 600,
          httpOnly: true,
          secure: deps.config.secureCookies,
          sameSite: 'Lax',
        });

        return respond(200, { url }, [pkceCookie]);
      }

      // 2. POST /auth/callback -> exchange code + PKCE verifier, set HttpOnly cookies
      if (method === 'POST' && path === '/auth/callback') {
        const limit = await deps.rateLimiter.consumeAttempt(`ip:${ip}:callback`, {
          maxAttempts: 10,
          windowSeconds: 300,
          lockSeconds: 300,
        });
        if (!limit.allowed) {
          return respond(
            429,
            { errorCode: 'RATE_LIMITED', retryAfterSeconds: limit.retryAfterSeconds },
            undefined,
            { 'Retry-After': String(limit.retryAfterSeconds) },
          );
        }

        const body = event.body ? (JSON.parse(event.body) as { code?: string; state?: string }) : {};
        if (!body.code || !body.state) {
          return respond(400, { errorCode: 'INVALID_REQUEST', message: 'Missing code or state' });
        }

        const rawPkce = cookies.saathi_pkce;
        const signingSecret = await deps.getSigningSecret();
        const pkce = rawPkce
          ? verifySignedPayload<PkceCookiePayload>(rawPkce, signingSecret)
          : null;

        if (!pkce || pkce.state !== body.state || nowSec() - pkce.issuedAtSec > 600) {
          return respond(400, {
            errorCode: 'INVALID_REQUEST',
            message: 'Invalid or expired login state',
          });
        }

        const tokens = await deps.exchangeToken({
          grant_type: 'authorization_code',
          client_id: getOAuthClientId(deps.config),
          code: body.code,
          redirect_uri: pkce.redirectUri,
          code_verifier: pkce.codeVerifier,
        });

        const meta: SessionMetaPayload = { authMethod: 'google' };
        const decoded = userFromIdToken(tokens.id_token, meta);
        if (!decoded) {
          return respond(401, { errorCode: 'SESSION_EXPIRED' });
        }

        const clearPkce = serializeCookie('saathi_pkce', '', {
          maxAgeSeconds: 0,
          httpOnly: true,
          secure: deps.config.secureCookies,
          sameSite: 'Lax',
        });

        const authCookies = buildAuthSetCookieHeaders(
          {
            accessToken: tokens.access_token,
            idToken: tokens.id_token,
            refreshToken: tokens.refresh_token,
            expiresInSeconds: tokens.expires_in ?? TOKEN_LIFETIMES.accessTokenSeconds,
            sessionMetaJson: JSON.stringify(meta),
          },
          deps.config.secureCookies,
        );

        const session: SessionState = {
          authenticated: true,
          user: decoded.user,
          expiresAtEpochSec: decoded.exp,
        };
        return respond(200, session, [...authCookies, clearPkce]);
      }

      // 3. GET /auth/session -> return active user or silently refresh using 365-day refresh cookie
      if (method === 'GET' && path === '/auth/session') {
        const metaRaw = cookies[AUTH_COOKIE_NAMES.sessionMeta];
        let meta: SessionMetaPayload | null = null;
        if (metaRaw) {
          try {
            meta = JSON.parse(metaRaw) as SessionMetaPayload;
          } catch {
            meta = null;
          }
        }

        const idToken = cookies[AUTH_COOKIE_NAMES.idToken];
        if (idToken) {
          const decoded = userFromIdToken(idToken, meta);
          if (decoded && decoded.exp > nowSec() + 30) {
            return respond(200, {
              authenticated: true,
              user: decoded.user,
              expiresAtEpochSec: decoded.exp,
            } satisfies SessionState);
          }
        }

        const refreshToken = cookies[AUTH_COOKIE_NAMES.refreshToken];
        if (!refreshToken) {
          // Handle phone-only local session metadata if no Cognito refresh token
          if (meta?.authMethod === 'phone_otp' && meta.sub) {
            return respond(200, {
              authenticated: true,
              user: {
                sub: meta.sub,
                phoneNumber: meta.phoneNumber,
                name: meta.phoneNumber ?? 'Saathi User',
                groups: meta.selectedIntent ? [VALID_INTENTS[meta.selectedIntent]] : [],
                selectedIntent: meta.selectedIntent,
                authMethod: 'phone_otp',
              },
              expiresAtEpochSec: nowSec() + TOKEN_LIFETIMES.accessTokenSeconds,
            } satisfies SessionState);
          }

          return respond(200, {
            authenticated: false,
            user: null,
          } satisfies SessionState);
        }

        try {
          const refreshed = await deps.exchangeToken({
            grant_type: 'refresh_token',
            client_id: getOAuthClientId(deps.config),
            refresh_token: refreshToken,
          });
          const decoded = userFromIdToken(refreshed.id_token, meta);
          if (!decoded) {
            return respond(
              401,
              { authenticated: false, user: null, errorCode: 'SESSION_EXPIRED' } satisfies SessionState,
              buildClearAuthCookieHeaders(deps.config.secureCookies),
            );
          }
          const newCookies = buildAuthSetCookieHeaders(
            {
              accessToken: refreshed.access_token,
              idToken: refreshed.id_token,
              expiresInSeconds: refreshed.expires_in ?? TOKEN_LIFETIMES.accessTokenSeconds,
            },
            deps.config.secureCookies,
          );
          return respond(
            200,
            {
              authenticated: true,
              user: decoded.user,
              expiresAtEpochSec: decoded.exp,
            } satisfies SessionState,
            newCookies,
          );
        } catch {
          return respond(
            401,
            { authenticated: false, user: null, errorCode: 'SESSION_REVOKED' } satisfies SessionState,
            buildClearAuthCookieHeaders(deps.config.secureCookies),
          );
        }
      }

      // 4. POST /auth/refresh -> silent token refresh before expiry
      if (method === 'POST' && path === '/auth/refresh') {
        const refreshToken = cookies[AUTH_COOKIE_NAMES.refreshToken];
        if (!refreshToken) {
          return respond(
            401,
            { authenticated: false, user: null, errorCode: 'SESSION_MISSING' } satisfies SessionState,
            buildClearAuthCookieHeaders(deps.config.secureCookies),
          );
        }

        try {
          const refreshed = await deps.exchangeToken({
            grant_type: 'refresh_token',
            client_id: getOAuthClientId(deps.config),
            refresh_token: refreshToken,
          });
          const metaRaw = cookies[AUTH_COOKIE_NAMES.sessionMeta];
          const meta = metaRaw ? (JSON.parse(metaRaw) as SessionMetaPayload) : null;
          const decoded = userFromIdToken(refreshed.id_token, meta);
          if (!decoded) {
            return respond(
              401,
              { authenticated: false, user: null, errorCode: 'SESSION_EXPIRED' } satisfies SessionState,
              buildClearAuthCookieHeaders(deps.config.secureCookies),
            );
          }

          const setCookies = buildAuthSetCookieHeaders(
            {
              accessToken: refreshed.access_token,
              idToken: refreshed.id_token,
              expiresInSeconds: refreshed.expires_in ?? TOKEN_LIFETIMES.accessTokenSeconds,
            },
            deps.config.secureCookies,
          );

          return respond(
            200,
            {
              authenticated: true,
              user: decoded.user,
              expiresAtEpochSec: decoded.exp,
            } satisfies SessionState,
            setCookies,
          );
        } catch {
          return respond(
            401,
            { authenticated: false, user: null, errorCode: 'SESSION_REVOKED' } satisfies SessionState,
            buildClearAuthCookieHeaders(deps.config.secureCookies),
          );
        }
      }

      // 5. POST /auth/intent -> save post-login selection ("need_help" | "book_for_parent" | "want_to_help")
      if (method === 'POST' && path === '/auth/intent') {
        const body = event.body ? (JSON.parse(event.body) as { intent?: AuthIntent }) : {};
        if (!body.intent || !(body.intent in VALID_INTENTS)) {
          return respond(400, { errorCode: 'INVALID_REQUEST' });
        }

        const idToken = cookies[AUTH_COOKIE_NAMES.idToken];
        const metaRaw = cookies[AUTH_COOKIE_NAMES.sessionMeta];
        const existingMeta: SessionMetaPayload = metaRaw
          ? (JSON.parse(metaRaw) as SessionMetaPayload)
          : { authMethod: 'google' };

        const decoded = idToken ? userFromIdToken(idToken, existingMeta) : null;
        if (!decoded && !(existingMeta.authMethod === 'phone_otp' && existingMeta.sub)) {
          return respond(401, { authenticated: false, user: null, errorCode: 'SESSION_EXPIRED' });
        }

        const nextMeta: SessionMetaPayload = {
          ...existingMeta,
          selectedIntent: body.intent,
        };
        const targetGroup = VALID_INTENTS[body.intent];
        if (decoded && deps.cognitoClient.assignSelfServiceGroup) {
          await deps.cognitoClient.assignSelfServiceGroup(decoded.user.sub, targetGroup);
        }

        const metaCookie = serializeCookie(
          AUTH_COOKIE_NAMES.sessionMeta,
          JSON.stringify(nextMeta),
          {
            maxAgeSeconds: TOKEN_LIFETIMES.refreshTokenSeconds,
            httpOnly: true,
            secure: deps.config.secureCookies,
            sameSite: 'Lax',
          },
        );

        const updatedUser: AuthUser = decoded
          ? {
              ...decoded.user,
              selectedIntent: body.intent,
              groups: Array.from(new Set([...decoded.user.groups, targetGroup])),
            }
          : {
              sub: existingMeta.sub ?? 'phone-user',
              phoneNumber: existingMeta.phoneNumber,
              name: existingMeta.phoneNumber ?? 'Saathi User',
              groups: [targetGroup],
              selectedIntent: body.intent,
              authMethod: 'phone_otp',
            };

        return respond(200, { authenticated: true, user: updatedUser }, [metaCookie]);
      }

      // 6. POST /auth/logout -> clear cookies AND revoke refresh token in Cognito
      if (method === 'POST' && path === '/auth/logout') {
        const refreshToken = cookies[AUTH_COOKIE_NAMES.refreshToken];
        if (refreshToken) {
          try {
            await deps.cognitoClient.revokeToken(refreshToken);
          } catch {
            // Still clear cookies even if token was already expired/revoked
          }
        }
        return respond(
          200,
          { authenticated: false, user: null } satisfies SessionState,
          buildClearAuthCookieHeaders(deps.config.secureCookies),
        );
      }

      // 7. POST /auth/logout-all -> global sign-out + revoke refresh token + clear cookies
      if (method === 'POST' && path === '/auth/logout-all') {
        const accessToken = cookies[AUTH_COOKIE_NAMES.accessToken];
        const refreshToken = cookies[AUTH_COOKIE_NAMES.refreshToken];

        if (accessToken) {
          try {
            await deps.cognitoClient.globalSignOut(accessToken);
          } catch {
            // Continue clearing cookies and revoking refresh token
          }
        }
        if (refreshToken) {
          try {
            await deps.cognitoClient.revokeToken(refreshToken);
          } catch {
            // Ignore already-revoked token errors
          }
        }

        return respond(
          200,
          { authenticated: false, user: null, globalSignOut: true },
          buildClearAuthCookieHeaders(deps.config.secureCookies),
        );
      }

      // 8. POST /auth/phone/start -> optional phone OTP sign-in for users without Google
      if (method === 'POST' && path === '/auth/phone/start') {
        const limit = await deps.rateLimiter.consumeAttempt(`ip:${ip}:phone_otp_start`, {
          maxAttempts: 10,
          windowSeconds: 300,
          lockSeconds: 900,
        });
        if (!limit.allowed) {
          return respond(
            429,
            { errorCode: 'RATE_LIMITED', retryAfterSeconds: limit.retryAfterSeconds },
            undefined,
            { 'Retry-After': String(limit.retryAfterSeconds) },
          );
        }

        const body = event.body ? (JSON.parse(event.body) as { phoneNumber?: string }) : {};
        const phone = (body.phoneNumber ?? '').replace(/\s+/g, '');
        if (!/^\+91[6-9]\d{9}$/.test(phone)) {
          return respond(400, {
            errorCode: 'INVALID_REQUEST',
            message: 'Enter a valid Indian mobile number (+91XXXXXXXXXX)',
          });
        }

        const phoneLimit = await deps.rateLimiter.consumeAttempt(`phone:${phone}:otp_issue`, {
          maxAttempts: 5,
          windowSeconds: 900,
          lockSeconds: 900,
        });
        if (!phoneLimit.allowed) {
          return respond(
            429,
            { errorCode: 'RATE_LIMITED', retryAfterSeconds: phoneLimit.retryAfterSeconds },
            undefined,
            { 'Retry-After': String(phoneLimit.retryAfterSeconds) },
          );
        }

        const issued = await deps.otpService.issueOtp({
          subjectKey: `phone:${phone}`,
          purpose: 'phone_login',
          ipAddress: ip,
        });

        // In production, SNS delivers issued.plainCode to the phone. Never expose in prod responses.
        const payload: Record<string, unknown> = {
          otpId: issued.otpId,
          expiresAtMs: issued.expiresAtMs,
        };
        if (deps.config.env === 'dev' && process.env.ALLOW_DEV_OTP_PREVIEW === 'true') {
          payload.devOtpPreview = issued.plainCode;
        }
        return respond(200, payload);
      }

      // 9. POST /auth/phone/verify -> verify 4-digit OTP and issue HttpOnly session cookie
      if (method === 'POST' && path === '/auth/phone/verify') {
        const limit = await deps.rateLimiter.consumeAttempt(`ip:${ip}:phone_otp_verify`, {
          maxAttempts: 10,
          windowSeconds: 300,
          lockSeconds: 900,
        });
        if (!limit.allowed) {
          return respond(
            429,
            { errorCode: 'RATE_LIMITED', retryAfterSeconds: limit.retryAfterSeconds },
            undefined,
            { 'Retry-After': String(limit.retryAfterSeconds) },
          );
        }

        const body = event.body
          ? (JSON.parse(event.body) as { otpId?: string; code?: string; phoneNumber?: string })
          : {};
        if (!body.otpId || !body.code || !body.phoneNumber) {
          return respond(400, { errorCode: 'INVALID_REQUEST' });
        }

        const result = await deps.otpService.verifyOtp({
          otpId: body.otpId,
          candidateCode: body.code,
          ipAddress: ip,
        });

        if (!result.valid) {
          const status = result.outcome === 'LOCKED' ? 429 : 401;
          return respond(
            status,
            {
              verified: false,
              outcome: result.outcome,
              remainingAttempts: result.remainingAttempts,
              retryAfterSeconds: result.retryAfterSeconds,
            },
            undefined,
            result.retryAfterSeconds > 0
              ? { 'Retry-After': String(result.retryAfterSeconds) }
              : undefined,
          );
        }

        const phone = body.phoneNumber.replace(/\s+/g, '');
        const sub = `phone_${createHash('sha256').update(phone).digest('hex').slice(0, 16)}`;
        const meta: SessionMetaPayload = {
          authMethod: 'phone_otp',
          phoneNumber: phone,
          sub,
        };
        const metaCookie = serializeCookie(
          AUTH_COOKIE_NAMES.sessionMeta,
          JSON.stringify(meta),
          {
            maxAgeSeconds: TOKEN_LIFETIMES.refreshTokenSeconds,
            httpOnly: true,
            secure: deps.config.secureCookies,
            sameSite: 'Lax',
          },
        );

        const session: SessionState = {
          authenticated: true,
          user: {
            sub,
            phoneNumber: phone,
            name: phone,
            groups: [],
            authMethod: 'phone_otp',
          },
          expiresAtEpochSec: nowSec() + TOKEN_LIFETIMES.accessTokenSeconds,
        };
        return respond(200, session, [metaCookie]);
      }

      return respond(404, { errorCode: 'NOT_FOUND' });
    } catch (error) {
      console.error('Auth handler error', error);
      return respond(500, { errorCode: 'INTERNAL_ERROR' });
    }
  };
}

let cachedDefaultHandler: ((event: APIGatewayProxyEvent) => Promise<APIGatewayProxyResult>) | null =
  null;

function buildDefaultHandler() {
  if (cachedDefaultHandler) {
    return cachedDefaultHandler;
  }

  const env = process.env.SAATHI_ENV ?? 'dev';
  const config: AuthConfig = {
    env,
    cognitoDomain: process.env.COGNITO_DOMAIN ?? '',
    cognitoClientId: process.env.COGNITO_CLIENT_ID ?? '',
    cognitoUserPoolId: process.env.COGNITO_USER_POOL_ID ?? '',
    redirectUri: process.env.REDIRECT_URI ?? 'http://localhost:5173/auth/callback',
    allowedOrigins: (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    secureCookies: process.env.COOKIE_SECURE !== 'false',
    rateLimitTableName: process.env.RATE_LIMIT_TABLE_NAME ?? 'saathi-dev-rate-limits',
    auditTableName: process.env.AUTH_AUDIT_TABLE_NAME ?? 'saathi-dev-auth-audit',
    otpSecretArn: process.env.OTP_HMAC_SECRET_ARN,
    otpDevSecret: process.env.OTP_HMAC_DEV_SECRET,
  };

  const ddbDoc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const cognito = new CognitoIdentityProviderClient({});
  const rateLimiter = new DynamoRateLimiter(ddbDoc, config.rateLimitTableName);
  const otpRepo = new DynamoOtpRepository(ddbDoc, config.auditTableName);
  const getHmacSecret = () =>
    getSecretValue({
      secretArn: config.otpSecretArn,
      devFallback: config.otpDevSecret,
    });

  const otpService = new OtpService(otpRepo, getHmacSecret);

  cachedDefaultHandler = createAuthHandler({
    config,
    rateLimiter,
    otpService,
    getSigningSecret: getHmacSecret,
    cognitoClient: {
      async revokeToken(token: string) {
        await cognito.send(
          new RevokeTokenCommand({
            ClientId: config.cognitoClientId,
            Token: token,
          }),
        );
      },
      async globalSignOut(accessToken: string) {
        await cognito.send(new GlobalSignOutCommand({ AccessToken: accessToken }));
      },
      async assignSelfServiceGroup(username: string, group: Exclude<UserGroup, 'admin'>) {
        if (!config.cognitoUserPoolId) return;
        await cognito.send(
          new AdminAddUserToGroupCommand({
            UserPoolId: config.cognitoUserPoolId,
            Username: username,
            GroupName: group,
          }),
        );
      },
    },
    async exchangeToken(params: Record<string, string>): Promise<CognitoTokenResponse> {
      const tokenUrl = `${config.cognitoDomain.replace(/\/$/, '')}/oauth2/token`;
      const res = await fetch(tokenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params).toString(),
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(`Cognito token exchange failed (${res.status}): ${text}`);
      }
      return (await res.json()) as CognitoTokenResponse;
    },
  });

  return cachedDefaultHandler;
}

export async function handler(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  return buildDefaultHandler()(event);
}
