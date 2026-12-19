import http from 'node:http';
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
import { createDispatchHttpHandler, executeDispatchRound } from './handlers/dispatch.js';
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

const port = Number(process.env.AUTH_DEV_PORT ?? 3001);
const secret = process.env.OTP_HMAC_DEV_SECRET ?? 'local-dev-secret-minimum-32-characters!!';
const cognitoDomain = process.env.COGNITO_DOMAIN ?? '';
const cognitoClientId = process.env.COGNITO_CLIENT_ID ?? '';

const rateLimiter = new DynamoRateLimiter(new LocalRateDb(), 'local-rate-limits');
const repo = new InMemorySaathiRepository();
const dispatchStore = new InMemoryDispatchStore(repo);
const visitStore = new InMemoryVisitStore();
const adminStore = new InMemoryAdminPrivacyStore();
const publisher = new InMemoryRealtimePublisher();
const otpService = new OtpService(new InMemoryOtpRepository(), () => secret);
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
    redirectUri: process.env.REDIRECT_URI ?? 'http://localhost:5173/auth/callback',
    allowedOrigins: ['http://localhost:5173'],
    secureCookies: process.env.COOKIE_SECURE === 'true',
    rateLimitTableName: 'local-rate-limits',
    auditTableName: 'local-auth-audit',
  },
  rateLimiter,
  otpService: new OtpService(new InMemoryOtpRepository(), () => secret),
  getSigningSecret: async () => secret,
  cognitoClient: {
    async revokeToken() {},
    async globalSignOut() {},
  },
  async exchangeToken(params) {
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
    allowedOrigins: ['http://localhost:5173'],
    enableBedrockHindiParser: process.env.ENABLE_BEDROCK_HINDI_PARSER === 'true',
    bedrockModelId: process.env.BEDROCK_MODEL_ID ?? 'anthropic.claude-3-haiku-20240307-v1:0',
  },
  repo,
  rateLimiter,
  locationService: new LocationServiceAdapter(repo, '', ''),
  resolveCallerUser: resolveDevUser,
});

const volunteerHandler = createVolunteerHandler({
  allowedOrigins: ['http://localhost:5173'],
  store: dispatchStore,
  repo,
  rateLimiter,
  resolveCallerUser: resolveDevUser,
});

const dispatchHandler = createDispatchHttpHandler({
  allowedOrigins: ['http://localhost:5173'],
  store: dispatchStore,
  repo,
  rateLimiter,
  publisher,
  resolveCallerUser: resolveDevUser,
});

const visitHandler = createVisitHandler({
  allowedOrigins: ['http://localhost:5173'],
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
  allowedOrigins: ['http://localhost:5173'],
  repo,
  dispatchStore,
  visitStore,
  adminStore,
  rateLimiter,
  resolveAdminCaller: (ev) => ({
    ...resolveDevUser(ev),
    groups: ['admin'],
    mfaVerified: true,
  }),
});

const privacyHandler = createPrivacyAndKycHandler({
  allowedOrigins: ['http://localhost:5173'],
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

const server = http.createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const body = chunks.length > 0 ? Buffer.concat(chunks).toString('utf8') : null;
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': 'http://localhost:5173',
      'Access-Control-Allow-Credentials': 'true',
      'Access-Control-Allow-Headers': 'Content-Type, X-Demo-User',
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    });
    res.end();
    return;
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
    // In local dev, auto-trigger dispatch Round 1 when booking transitions to SEARCHING
    const reqMatch = url.pathname.match(/^\/api\/bookings\/([^/]+)\/request$/);
    if (reqMatch && result.statusCode === 200) {
      await executeDispatchRound({
        bookingId: decodeURIComponent(reqMatch[1]!),
        roundNumber: 1,
        deps: { store: dispatchStore, repo, publisher },
      });
    }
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
});

server.listen(port, () => {
  console.info(
    `Saathi local dev API listening on http://localhost:${port} (auth + booking + location + volunteer + dispatch)`,
  );
});
