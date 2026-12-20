import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  createDevSeedElders,
  createDevSeedVolunteers,
  EMERGENCY_HELPLINES_CONFIG,
  INDIA_DEFAULT_PRICING_CONFIG,
} from '@saathi/shared';
import { InMemoryOtpRepository, OtpService } from '@saathi/shared/otp';
import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { GetCommand, type UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { createAdminHandler } from './handlers/admin.js';
import { createAuthHandler } from './handlers/auth.js';
import { createBookingHandler } from './handlers/booking.js';
import { createDispatchHttpHandler } from './handlers/dispatch.js';
import { createPrivacyAndKycHandler } from './handlers/privacy.js';
import { createVisitHandler } from './handlers/visit.js';
import { createVolunteerHandler } from './handlers/volunteer.js';
import { InMemoryAdminPrivacyStore } from './lib/adminPrivacyStore.js';
import { InMemoryDispatchStore } from './lib/dispatchStore.js';
import { LocationServiceAdapter } from './lib/locationService.js';
import { RazorpayTestPaymentProvider } from './lib/paymentProvider.js';
import { DynamoRateLimiter, type RateLimitDocClient } from './lib/rateLimiter.js';
import { InMemoryRealtimePublisher } from './lib/realtimePublisher.js';
import { InMemorySaathiRepository } from './lib/saathiRepository.js';
import { SequentialDispatchOrchestrator } from './lib/sequentialDispatch.js';
import { InMemoryVisitStore } from './lib/visitStore.js';

class LocalRateDb implements RateLimitDocClient {
  private rows = new Map<string, Record<string, unknown>>();
  async send(command: GetCommand | UpdateCommand) {
    if (command instanceof GetCommand) {
      return { Item: this.rows.get(String(command.input.Key?.pk)) };
    }
    const pk = String(command.input.Key?.pk);
    const existing = this.rows.get(pk);
    const vals = command.input.ExpressionAttributeValues ?? {};
    const cond = command.input.ConditionExpression ?? '';
    const upd = command.input.UpdateExpression ?? '';
    const now = Number(vals[':now'] ?? Math.floor(Date.now() / 1000));
    const windowCutoff = Number(vals[':windowCutoff'] ?? 0);
    const maxAttempts = Number(vals[':maxAttempts'] ?? 999999);
    const lockedUntil =
      typeof existing?.lockedUntilEpochSec === 'number' ? existing.lockedUntilEpochSec : null;
    const windowStart =
      typeof existing?.windowStartEpochSec === 'number' ? existing.windowStartEpochSec : null;
    const attempts = Number(existing?.attempts ?? 0);

    // Enforce active lock checks faithfully
    if (cond.includes('lockedUntilEpochSec <= :now')) {
      if (lockedUntil !== null && lockedUntil > now) {
        throw new ConditionalCheckFailedException({ message: 'locked', $metadata: {} });
      }
    }

    // Step 1: Increment within active window
    if (cond.includes('attempts < :maxAttempts')) {
      if (windowStart !== null && windowStart <= windowCutoff) {
        throw new ConditionalCheckFailedException({ message: 'window expired', $metadata: {} });
      }
      if (existing && attempts >= maxAttempts) {
        throw new ConditionalCheckFailedException({ message: 'limit reached', $metadata: {} });
      }
      const next: Record<string, unknown> = {
        ...(existing ?? { pk }),
        attempts: attempts + 1,
        windowStartEpochSec: windowStart ?? now,
        ttlEpochSec: vals[':ttl'],
      };
      this.rows.set(pk, next);
      return { Attributes: next };
    }

    // Step 2: Reset expired window (previously threw unconditionally — caused permanent 429 on Render!)
    if (cond.includes('windowStartEpochSec <= :windowCutoff')) {
      if (windowStart === null || windowStart > windowCutoff) {
        throw new ConditionalCheckFailedException({ message: 'not expired', $metadata: {} });
      }
      const next: Record<string, unknown> = {
        pk,
        attempts: Number(vals[':one'] ?? 1),
        windowStartEpochSec: now,
        ttlEpochSec: vals[':ttl'],
      };
      this.rows.set(pk, next);
      return { Attributes: next };
    }

    // Step 3: Lock key when attempts >= maxAttempts within active window
    if (upd.includes('lockedUntilEpochSec = :lockUntil')) {
      if (!existing || attempts < maxAttempts || windowStart === null || windowStart <= windowCutoff) {
        throw new ConditionalCheckFailedException({ message: 'cannot lock', $metadata: {} });
      }
      const next: Record<string, unknown> = {
        ...existing,
        lockedUntilEpochSec: vals[':lockUntil'],
        ttlEpochSec: vals[':lockTtl'],
      };
      this.rows.set(pk, next);
      return { Attributes: next };
    }

    // Step 4: resetKey()
    if (upd.includes('REMOVE lockedUntilEpochSec')) {
      const next: Record<string, unknown> = {
        pk,
        attempts: Number(vals[':zero'] ?? 0),
        windowStartEpochSec: now,
        ttlEpochSec: vals[':ttl'],
      };
      this.rows.set(pk, next);
      return { Attributes: next };
    }

    const next: Record<string, unknown> = existing ? { ...existing } : { pk };
    this.rows.set(pk, next);
    return { Attributes: next };
  }
}

function cleanEnv(val?: string): string {
  return (val ?? '').trim().replace(/^["']|["']$/g, '');
}

const port = Number(process.env.PORT ?? process.env.AUTH_DEV_PORT ?? 3001);
const renderExternalUrl = cleanEnv(process.env.RENDER_EXTERNAL_URL).replace(/\/$/, '');
const allowedOrigins = Array.from(
  new Set([
    'http://localhost:5173',
    `http://localhost:${port}`,
    ...(renderExternalUrl ? [renderExternalUrl] : []),
    ...cleanEnv(process.env.ALLOWED_ORIGINS)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  ]),
);
const secret = cleanEnv(process.env.OTP_HMAC_DEV_SECRET) || 'local-dev-secret-minimum-32-characters!!';
const cognitoDomain = cleanEnv(process.env.COGNITO_DOMAIN);
const cognitoClientId = cleanEnv(process.env.COGNITO_CLIENT_ID);
const googleClientId = cleanEnv(process.env.GOOGLE_CLIENT_ID);
const googleClientSecret = cleanEnv(process.env.GOOGLE_CLIENT_SECRET);
const useDirectGoogle =
  (!cognitoDomain ||
    cognitoDomain.includes('REPLACE') ||
    !cognitoClientId ||
    cognitoClientId.includes('REPLACE')) &&
  Boolean(googleClientId && !googleClientId.includes('REPLACE'));
const webDistDir = path.resolve(process.cwd(), 'apps/web/dist');

const rateLimiter = new DynamoRateLimiter(new LocalRateDb(), 'local-rate-limits');
const repo = new InMemorySaathiRepository();
const dispatchStore = new InMemoryDispatchStore(repo);
const visitStore = new InMemoryVisitStore();
const adminStore = new InMemoryAdminPrivacyStore();
const publisher = new InMemoryRealtimePublisher();
const otpService = new OtpService(new InMemoryOtpRepository(), () => secret);
const sequentialDispatch = new SequentialDispatchOrchestrator({
  repo,
  store: dispatchStore,
  publisher,
  async sendAdminEmail(payload) {
    visitStore.notifications.push({
      id: `${payload.bookingId}-escalation`,
      recipientUserId: payload.to,
      channel: 'ses',
      language: 'en',
      subject: payload.subject,
      body: payload.body,
      sentAtIso: payload.sentAtIso,
    });
    console.warn(`[EMAIL -> ${payload.to}] ${payload.subject}\n${payload.body}`);
    const webhookUrl = cleanEnv(process.env.ADMIN_EMAIL_WEBHOOK_URL);
    if (webhookUrl) {
      await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).catch((err) => console.error('Admin email webhook error:', err));
    }
  },
});
const paymentProvider = new RazorpayTestPaymentProvider(async () => ({
  keyId: process.env.RAZORPAY_TEST_KEY_ID ?? 'rzp_test_local_demo',
  keySecret: process.env.RAZORPAY_TEST_KEY_SECRET ?? 'rzp_test_secret',
  webhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? 'rzp_test_webhook_secret_32chars!!',
}));

void repo.savePricingConfig(INDIA_DEFAULT_PRICING_CONFIG);
void repo.saveEmergencyNumbers('IN', EMERGENCY_HELPLINES_CONFIG);
for (const elder of createDevSeedElders('dev-local-user')) {
  void repo.createElder(elder);
}
for (const vol of createDevSeedVolunteers()) {
  void repo.saveVolunteer(vol);
  void dispatchStore.saveVolunteerExt({
    volunteerId: vol.volunteerId,
    userId: `user-${vol.volunteerId}`,
    name: vol.name,
    phoneNumber: `+9198765000${vol.volunteerId.slice(-2)}`,
    phoneMasked: vol.phoneMasked,
    isAdultConfirmed: true,
    status: vol.status,
    servicesOffered: vol.servicesOffered,
    languages: vol.languages,
    vehicle: 'bike',
    availabilityHours: '08:00-20:00',
    locationConsentGiven: true,
    guidanceAcknowledgedAtIso: vol.createdAtIso,
    online: vol.online,
    lastSeenIso: vol.online ? new Date().toISOString() : null,
    lastLocation: vol.lastLocation,
    geohashPrefix5: vol.geohashPrefix5,
    activeBookingId: null,
    rating: 4.8,
    completedVisits: 8,
    stats: {
      acceptedCount: 4,
      declinedCount: 1,
      ignoredCount: 0,
      cancelledAfterAcceptCount: 0,
      blockedUntilIso: null,
      flaggedForAdmin: false,
    },
    createdAtIso: vol.createdAtIso,
    updatedAtIso: vol.updatedAtIso,
  });
}

function resolveDevUser(event: { headers: Record<string, string | undefined> }) {
  const demoUser = event.headers['x-demo-user'];
  const langHeader = (event.headers['accept-language'] ?? '').toLowerCase();
  const lang: 'en' | 'hi' = langHeader.startsWith('hi') ? 'hi' : 'en';
  return { userId: demoUser || 'dev-local-user', lang };
}

const authHandler = createAuthHandler({
  config: {
    env: 'dev',
    cognitoDomain,
    cognitoClientId,
    cognitoUserPoolId: process.env.COGNITO_USER_POOL_ID ?? '',
    googleClientId,
    googleClientSecretConfigured: Boolean(
      googleClientSecret && !googleClientSecret.includes('REPLACE'),
    ),
    redirectUri:
      cleanEnv(process.env.REDIRECT_URI) ||
      (renderExternalUrl
        ? `${renderExternalUrl}/auth/callback`
        : 'http://localhost:5173/auth/callback'),
    allowedOrigins,
    secureCookies: cleanEnv(process.env.COOKIE_SECURE) === 'true' || Boolean(process.env.RENDER),
    rateLimitTableName: 'local-rate-limits',
    auditTableName: 'local-auth-audit',
  },
  rateLimiter,
  otpService: new OtpService(new InMemoryOtpRepository(), () => secret),
  getSigningSecret: async () => secret,
  cognitoClient: {
    async revokeToken(refreshToken: string) {
      if (useDirectGoogle && refreshToken) {
        await fetch('https://oauth2.googleapis.com/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ token: refreshToken }).toString(),
        });
      }
    },
    async globalSignOut() {},
  },
  async exchangeToken(params) {
    if (useDirectGoogle) {
      const form = new URLSearchParams(params);
      if (googleClientSecret && !googleClientSecret.includes('REPLACE')) {
        form.set('client_secret', googleClientSecret);
      }
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        console.error('Google OAuth token exchange failed:', res.status, errBody);
        throw new Error(`Google OAuth exchange failed: ${res.status}`);
      }
      return (await res.json()) as {
        access_token: string;
        id_token: string;
        refresh_token?: string;
        expires_in: number;
        token_type: string;
      };
    }

    const res = await fetch(`${cognitoDomain.replace(/\/$/, '')}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
    });
    if (!res.ok) throw new Error(`Cognito exchange failed: ${res.status}`);
    return (await res.json()) as {
      access_token: string;
      id_token: string;
      refresh_token?: string;
      expires_in: number;
      token_type: string;
    };
  },
});

const bookingHandler = createBookingHandler({
  config: {
    env: 'dev',
    allowedOrigins,
    enableBedrockHindiParser: process.env.ENABLE_BEDROCK_HINDI_PARSER === 'true',
    bedrockModelId: process.env.BEDROCK_MODEL_ID ?? 'anthropic.claude-3-haiku-20240307-v1:0',
  },
  repo,
  rateLimiter,
  locationService: new LocationServiceAdapter(repo, '', ''),
  resolveCallerUser: resolveDevUser,
  async issueBookingOtp(booking, actorId) {
    const issued = await otpService.issueOtp({
      subjectKey: `booking:${booking.id}`,
      purpose: 'door_confirmation',
      actorId,
      ttlMs: 24 * 60 * 60 * 1000,
    });
    const visit = visitStore.getOrInitVisit(booking.id);
    visit.doorOtpId = issued.otpId;
    visit.doorHelperConfirmed = true;
    visitStore.saveVisit(visit);
    visitStore.activeDoorOtpDisplay.set(booking.id, {
      otpId: issued.otpId,
      code: issued.plainCode,
      expiresAtMs: issued.expiresAtMs,
    });
    return {
      otpId: issued.otpId,
      code: issued.plainCode,
      expiresAtMs: issued.expiresAtMs,
    };
  },
  async onBookingRequested(booking) {
    // Refresh seeded verified volunteers so local testing has active nearby helpers ready
    const nowIso = new Date().toISOString();
    const allVols = await dispatchStore.listAllVolunteersExt();
    for (const v of allVols) {
      if (v.status === 'verified' && v.online) {
        await dispatchStore.saveVolunteerExt({ ...v, lastSeenIso: nowIso });
      }
    }
    await sequentialDispatch.startAdminHoldAndDispatch(booking.id);
  },
});

const volunteerHandler = createVolunteerHandler({
  allowedOrigins,
  store: dispatchStore,
  repo,
  rateLimiter,
  resolveCallerUser: resolveDevUser,
});

const dispatchHandler = createDispatchHttpHandler({
  allowedOrigins,
  store: dispatchStore,
  repo,
  rateLimiter,
  publisher,
  sequentialDispatch,
  resolveCallerUser: resolveDevUser,
});

const visitHandler = createVisitHandler({
  allowedOrigins,
  repo,
  dispatchStore,
  visitStore,
  otpService,
  rateLimiter,
  publisher,
  paymentProvider,
  bedrockConfig: {
    enabled: process.env.ENABLE_BEDROCK_VISIT_SUMMARY === 'true',
    modelId: process.env.BEDROCK_MODEL_ID ?? 'anthropic.claude-3-haiku-20240307-v1:0',
  },
  resolveCallerUser: resolveDevUser,
});

const adminHandler = createAdminHandler({
  allowedOrigins,
  repo,
  dispatchStore,
  visitStore,
  adminStore,
  rateLimiter,
  sequentialDispatch,
  resolveAdminCaller: (ev) => ({
    ...resolveDevUser(ev),
    groups: ['admin'],
    mfaVerified: true,
  }),
});

const privacyHandler = createPrivacyAndKycHandler({
  allowedOrigins,
  repo,
  dispatchStore,
  visitStore,
  adminStore,
  rateLimiter,
  kycConfig: {
    kycBucketName: '',
    similarityThreshold: 80,
    enableTextract: process.env.ENABLE_TEXTRACT_ID_EXTRACTION === 'true',
    useAwsApis: false,
  },
  resolveCallerUser: resolveDevUser,
});

const STATIC_MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function tryServeWebStatic(rawPathname: string, res: http.ServerResponse): boolean {
  if (!fs.existsSync(webDistDir)) return false;
  let pathname = rawPathname;
  try {
    pathname = decodeURIComponent(rawPathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return true;
  }
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const candidate = path.resolve(webDistDir, rel);
  const insideDist = candidate.startsWith(webDistDir + path.sep) || candidate === path.join(webDistDir, 'index.html');
  if (!insideDist) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return true;
  }
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    const ext = path.extname(candidate).toLowerCase();
    res.writeHead(200, {
      'Content-Type': STATIC_MIME_TYPES[ext] ?? 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(candidate).pipe(res);
    return true;
  }
  // Never serve index.html for missing static assets (prevents JS/CSS MIME errors)
  if (path.extname(pathname)) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
    return true;
  }
  const indexHtml = path.join(webDistDir, 'index.html');
  if (fs.existsSync(indexHtml)) {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(indexHtml).pipe(res);
    return true;
  }
  return false;
}

const server = http.createServer(async (req, res) => {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : null;
    const url = new URL(req.url ?? '/', `http://localhost:${port}`);

    if (req.method === 'OPTIONS') {
      const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
      const allowOrigin = allowedOrigins.includes(reqOrigin) ? reqOrigin : allowedOrigins[0]!;
      res.writeHead(204, {
        'Access-Control-Allow-Origin': allowOrigin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Headers': 'Content-Type, X-Demo-User',
        'Access-Control-Allow-Methods': 'GET,POST,PUT,OPTIONS',
      });
      res.end();
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(
        JSON.stringify({
          status: 'ok',
          env: process.env.SAATHI_ENV ?? 'dev',
          authMode: useDirectGoogle ? 'direct_google_oauth' : 'cognito',
          timestampIso: new Date().toISOString(),
        }),
      );
      return;
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && !url.pathname.startsWith('/api')) {
      if (tryServeWebStatic(url.pathname, res)) {
        return;
      }
    }

    const queryStringParameters: Record<string, string> = {};
    url.searchParams.forEach((v, k) => {
      queryStringParameters[k] = v;
    });

    const event = {
      httpMethod: req.method ?? 'GET',
      path: url.pathname,
      headers: Object.fromEntries(
        Object.entries(req.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join('; ') : (v ?? '')]),
      ),
      multiValueHeaders: {},
      queryStringParameters:
        Object.keys(queryStringParameters).length > 0 ? queryStringParameters : null,
      multiValueQueryStringParameters: null,
      pathParameters: null,
      stageVariables: null,
      body,
      isBase64Encoded: false,
      resource: url.pathname,
      requestContext: {
        accountId: 'local',
        apiId: 'local',
        authorizer: null,
        protocol: 'HTTP/1.1',
        httpMethod: req.method ?? 'GET',
        identity: { sourceIp: req.socket.remoteAddress ?? '127.0.0.1' } as never,
        path: url.pathname,
        stage: 'dev',
        requestId: 'local',
        requestTimeEpoch: Date.now(),
        resourceId: 'local',
        resourcePath: url.pathname,
      },
    };

    let result;
    if (url.pathname.startsWith('/api/auth')) {
      result = await authHandler(event);
    } else if (url.pathname.startsWith('/api/admin')) {
      result = await adminHandler(event);
    } else if (
      url.pathname.startsWith('/api/privacy') ||
      url.pathname.startsWith('/api/profile/health-needs') ||
      url.pathname.startsWith('/api/volunteers/kyc') ||
      /\/api\/bookings\/[^/]+\/visit-health-needs$/.test(url.pathname)
    ) {
      result = await privacyHandler(event);
    } else if (url.pathname === '/api/volunteers/earnings') {
      result = await visitHandler(event);
    } else if (url.pathname.startsWith('/api/volunteers')) {
      result = await volunteerHandler(event);
    } else if (
      url.pathname === '/api/payments/razorpay/webhook' ||
      /\/api\/bookings\/[^/]+\/(visit-details|visit-status|checklist|door-confirm|door-verify-otp|bills|confirm-total|pay|receipt|report|rating|chat)/.test(
        url.pathname,
      )
    ) {
      result = await visitHandler(event);
    } else if (
      url.pathname.startsWith('/api/share/') ||
      /\/api\/bookings\/[^/]+\/(accept|decline|volunteer-cancel|live-status|share)$/.test(url.pathname)
    ) {
      result = await dispatchHandler(event);
    } else {
      result = await bookingHandler(event);
    }

    const headers: Record<string, string | string[]> = {};
    for (const [k, v] of Object.entries(result.headers ?? {})) {
      headers[k] = String(v);
    }
    if (result.multiValueHeaders?.['Set-Cookie']) {
      headers['Set-Cookie'] = result.multiValueHeaders['Set-Cookie'].map(String);
    }
    res.writeHead(result.statusCode, headers);
    res.end(result.body);
  } catch (err) {
    console.error('Unhandled devServer error:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ errorCode: 'INTERNAL_ERROR', message: 'Something went wrong.' }));
    } else {
      res.end();
    }
  }
});

server.listen(port, () => {
  const authMode = useDirectGoogle ? 'direct Google OAuth (dev fallback)' : 'Amazon Cognito';
  console.info(
    `Saathi local dev API listening on http://localhost:${port} [auth=${authMode}]`,
  );
});
