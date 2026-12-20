import { randomUUID } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import {
  AUTH_COOKIE_NAMES,
  calculatePriceEstimate,
  CancelBookingSchema,
  CreateBookingSchema,
  CreateElderSchema,
  encodeGeohash,
  EstimateRequestSchema,
  INDIA_DEFAULT_PRICING_CONFIG,
  InvalidBookingTransitionError,
  LocationSuggestSchema,
  ParseHindiRequestSchema,
  ReverseGeocodeSchema,
  RouteCalculateSchema,
  type BookingRecord,
  type ElderProfile,
  type GeoPoint,
  type PricingConfig,
} from '@saathi/shared';
import { parseCookieHeader } from '../lib/cookies.js';
import { parseHindiRequestWithBedrock } from '../lib/hindiRequestParser.js';
import { LocationServiceAdapter } from '../lib/locationService.js';
import { DynamoRateLimiter } from '../lib/rateLimiter.js';
import { jsonResponse } from '../lib/response.js';
import { DynamoSaathiRepository, type SaathiDataRepository } from '../lib/saathiRepository.js';

export interface BookingHandlerConfig {
  env: string;
  allowedOrigins: string[];
  enableBedrockHindiParser: boolean;
  bedrockModelId: string;
  defaultCountryCode?: string;
  defaultZone?: string;
}

export interface BookingDependencies {
  config: BookingHandlerConfig;
  repo: SaathiDataRepository;
  rateLimiter: DynamoRateLimiter;
  locationService: LocationServiceAdapter;
  nowIso?: () => string;
  resolveCallerUser?: (event: APIGatewayProxyEvent) => { userId: string; lang: 'en' | 'hi' } | null;
  issueBookingOtp?: (
    booking: BookingRecord,
    actorId: string,
  ) => Promise<{ otpId: string; code: string; expiresAtMs: number }>;
  onBookingRequested?: (booking: BookingRecord) => Promise<void>;
}

function defaultResolveCallerUser(
  event: APIGatewayProxyEvent,
): { userId: string; lang: 'en' | 'hi' } | null {
  const cookies = parseCookieHeader(event.headers.cookie ?? event.headers.Cookie);
  const langHeader = (event.headers['accept-language'] ?? event.headers['Accept-Language'] ?? '')
    .toLowerCase();
  const lang: 'en' | 'hi' = langHeader.startsWith('hi') ? 'hi' : 'en';

  // Cognito ID token (production path via HttpOnly cookie)
  const idToken = cookies[AUTH_COOKIE_NAMES.idToken];
  if (idToken) {
    const parts = idToken.split('.');
    if (parts.length === 3 && parts[1]) {
      try {
        const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
          sub?: string;
          exp?: number;
        };
        if (typeof claims.sub === 'string' && (!claims.exp || claims.exp > Date.now() / 1000)) {
          return { userId: claims.sub, lang };
        }
      } catch {
        // fall through
      }
    }
  }

  // Phone OTP session cookie metadata
  const metaRaw = cookies[AUTH_COOKIE_NAMES.sessionMeta];
  if (metaRaw) {
    try {
      const meta = JSON.parse(metaRaw) as { sub?: string; authMethod?: string };
      if (meta.authMethod === 'phone_otp' && meta.sub) {
        return { userId: meta.sub, lang };
      }
    } catch {
      // fall through
    }
  }

  // API Gateway Cognito authorizer fallback (if attached)
  const authClaims = event.requestContext?.authorizer?.claims as { sub?: string } | undefined;
  if (authClaims?.sub) {
    return { userId: authClaims.sub, lang };
  }

  return null;
}

function msg(lang: 'en' | 'hi', en: string, hi: string): string {
  return lang === 'hi' ? hi : en;
}

function withGeohash(point: { text: string; lat: number; lng: number; geohash?: string }): GeoPoint {
  return {
    text: point.text,
    lat: point.lat,
    lng: point.lng,
    geohash: point.geohash || encodeGeohash(point.lat, point.lng, 7),
  };
}

function normalizePath(path: string): string {
  return path.replace(/^\/api/, '');
}

function getClientIp(event: APIGatewayProxyEvent): string {
  const forwarded = event.headers['x-forwarded-for'] ?? event.headers['X-Forwarded-For'];
  if (forwarded) {
    return forwarded.split(',')[0]?.trim() || 'unknown';
  }
  return event.requestContext?.identity?.sourceIp ?? 'unknown';
}

export function createBookingHandler(deps: BookingDependencies) {
  const nowIso = deps.nowIso ?? (() => new Date().toISOString());
  const resolveCaller = deps.resolveCallerUser ?? defaultResolveCallerUser;
  const defaultCountry = deps.config.defaultCountryCode ?? 'IN';
  const defaultZone = deps.config.defaultZone ?? 'default';

  const getPricing = async (countryCode = defaultCountry, zone = defaultZone): Promise<PricingConfig> => {
    const stored = await deps.repo.getPricingConfig(countryCode, zone);
    return stored ?? INDIA_DEFAULT_PRICING_CONFIG;
  };

  return async function handleBookingEvent(
    event: APIGatewayProxyEvent,
  ): Promise<APIGatewayProxyResult> {
    const origin = event.headers.origin ?? event.headers.Origin;
    const method = event.httpMethod.toUpperCase();
    const path = normalizePath(event.path);
    const ip = getClientIp(event);

    const respond = (
      statusCode: number,
      body: unknown,
      extraHeaders?: Record<string, string>,
    ) =>
      jsonResponse(statusCode, body, {
        origin,
        allowedOrigins: deps.config.allowedOrigins,
        extraHeaders,
      });

    try {
      // Rate limit every request (sized for live location autocomplete + active polling)
      const rateLimit = await deps.rateLimiter.consumeAttempt(`ip:${ip}:booking_api`, {
        maxAttempts: 300,
        windowSeconds: 300,
        lockSeconds: 60,
      });
      if (!rateLimit.allowed) {
        return respond(
          429,
          {
            errorCode: 'RATE_LIMITED',
            retryAfterSeconds: rateLimit.retryAfterSeconds,
            message: 'Too many requests. Please wait a moment and try again.',
          },
          { 'Retry-After': String(rateLimit.retryAfterSeconds) },
        );
      }

      // Public-safe location & estimate helpers (still rate-limited)
      if (method === 'GET' && path === '/location/suggest') {
        const query = event.queryStringParameters?.q ?? '';
        const biasLatRaw = event.queryStringParameters?.lat;
        const biasLngRaw = event.queryStringParameters?.lng;
        const parsed = LocationSuggestSchema.safeParse({
          query,
          biasLat: biasLatRaw ? Number(biasLatRaw) : undefined,
          biasLng: biasLngRaw ? Number(biasLngRaw) : undefined,
        });
        if (!parsed.success) {
          return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
        }
        const suggestions = await deps.locationService.suggestPlaces(
          parsed.data.query,
          parsed.data.biasLat,
          parsed.data.biasLng,
        );
        return respond(200, { suggestions });
      }

      if (method === 'POST' && path === '/location/route') {
        const body = event.body ? JSON.parse(event.body) : {};
        const parsed = RouteCalculateSchema.safeParse(body);
        if (!parsed.success) {
          return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
        }
        const route = await deps.locationService.calculateRoute(
          parsed.data.originLat,
          parsed.data.originLng,
          parsed.data.destLat,
          parsed.data.destLng,
        );
        return respond(200, route);
      }

      if (method === 'POST' && path === '/location/reverse') {
        const body = event.body ? JSON.parse(event.body) : {};
        const parsed = ReverseGeocodeSchema.safeParse(body);
        if (!parsed.success) {
          return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
        }
        const location = await deps.locationService.reverseGeocode(
          parsed.data.lat,
          parsed.data.lng,
        );
        return respond(200, { location });
      }

      if (method === 'POST' && path === '/bookings/estimate') {
        const body = event.body ? JSON.parse(event.body) : {};
        const parsed = EstimateRequestSchema.safeParse(body);
        if (!parsed.success) {
          return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
        }
        const pricingConfig = await getPricing(parsed.data.countryCode, parsed.data.zone);
        const estimate = calculatePriceEstimate(pricingConfig, {
          serviceType: parsed.data.serviceType,
          durationMinutes: parsed.data.durationMinutes,
          distanceKm: parsed.data.distanceKm,
          waitingMinutes: parsed.data.waitingMinutes,
        });
        return respond(200, { estimate });
      }

      // All remaining endpoints require an authenticated caller
      const caller = resolveCaller(event);
      if (!caller) {
        return respond(401, {
          errorCode: 'SESSION_MISSING',
          message: 'Please sign in to continue.',
        });
      }

      // Optional Bedrock Hindi request parser (feature flagged)
      if (method === 'POST' && path === '/bookings/parse-hindi') {
        if (!deps.config.enableBedrockHindiParser) {
          return respond(404, {
            errorCode: 'FEATURE_DISABLED',
            message: msg(
              caller.lang,
              'Hindi smart parsing is not enabled yet.',
              'हिंदी स्मार्ट पार्सिंग अभी चालू नहीं है।',
            ),
          });
        }
        const body = event.body ? JSON.parse(event.body) : {};
        const parsed = ParseHindiRequestSchema.safeParse(body);
        if (!parsed.success) {
          return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
        }
        const result = await parseHindiRequestWithBedrock(parsed.data.text, {
          enabled: true,
          modelId: deps.config.bedrockModelId,
        });
        return respond(200, { draft: result, requiresUserConfirmation: true });
      }

      // Elders: GET /elders, POST /elders
      if (method === 'GET' && path === '/elders') {
        const elders = await deps.repo.listEldersByUser(caller.userId);
        return respond(200, { elders });
      }

      if (method === 'POST' && path === '/elders') {
        const body = event.body ? JSON.parse(event.body) : {};
        const parsed = CreateElderSchema.safeParse(body);
        if (!parsed.success) {
          return respond(400, {
            errorCode: 'INVALID_REQUEST',
            message: msg(
              caller.lang,
              'Please check the elder details and try again.',
              'कृपया बुजुर्ग का विवरण सही से जांचें।',
            ),
            issues: parsed.error.issues,
          });
        }
        const ts = nowIso();
        const elder: ElderProfile = {
          elderId: randomUUID(),
          ownerUserId: caller.userId,
          displayName: parsed.data.displayName,
          age: parsed.data.age,
          preferredLanguage: parsed.data.preferredLanguage,
          notes: parsed.data.notes,
          defaultPickup: parsed.data.defaultPickup
            ? withGeohash(parsed.data.defaultPickup)
            : undefined,
          createdAtIso: ts,
          updatedAtIso: ts,
        };
        await deps.repo.createElder(elder);
        await deps.repo.writeAuditLog({
          entityType: 'ELDER',
          entityId: elder.elderId,
          actorId: caller.userId,
          action: 'ELDER_CREATED',
          timestampIso: ts,
        });
        return respond(201, { elder });
      }

      // Bookings: GET /bookings
      if (method === 'GET' && path === '/bookings') {
        const bookings = await deps.repo.listBookingsByUser(caller.userId);
        return respond(200, { bookings });
      }

      // Bookings: POST /bookings (creates DRAFT)
      if (method === 'POST' && path === '/bookings') {
        const body = event.body ? JSON.parse(event.body) : {};
        const parsed = CreateBookingSchema.safeParse(body);
        if (!parsed.success) {
          return respond(400, {
            errorCode: 'INVALID_REQUEST',
            message: msg(
              caller.lang,
              'Please check your booking details and try again.',
              'कृपया अपनी बुकिंग की जानकारी जांचें और फिर प्रयास करें।',
            ),
            issues: parsed.error.issues,
          });
        }

        let elderName = parsed.data.elderName;
        if (parsed.data.forWhom === 'elder' && parsed.data.elderId) {
          const elder = await deps.repo.getElderById(caller.userId, parsed.data.elderId);
          if (!elder) {
            return respond(404, {
              errorCode: 'ELDER_NOT_FOUND',
              message: msg(
                caller.lang,
                'Selected elder profile was not found in your account.',
                'चुनी गई बुजुर्ग प्रोफ़ाइल आपके खाते में नहीं मिली।',
              ),
            });
          }
          elderName = elder.displayName;
        }

        const pricingConfig = await getPricing(defaultCountry, defaultZone);
        const estimate = calculatePriceEstimate(pricingConfig, {
          serviceType: parsed.data.serviceType,
          durationMinutes: parsed.data.durationMinutes,
          distanceKm: parsed.data.distanceKm,
        });

        const ts = nowIso();
        const booking: BookingRecord = {
          id: randomUUID(),
          createdBy: caller.userId,
          forWhom: parsed.data.forWhom,
          elderId: parsed.data.elderId,
          elderName,
          serviceType: parsed.data.serviceType,
          pickup: withGeohash(parsed.data.pickup),
          destination: parsed.data.destination ? withGeohash(parsed.data.destination) : undefined,
          scheduledMode: parsed.data.scheduledMode,
          scheduledForIso: parsed.data.scheduledForIso,
          reasonForVisit: parsed.data.reasonForVisit,
          notes: parsed.data.notes,
          status: 'DRAFT',
          priceEstimate: estimate,
          currency: 'INR',
          paymentMethod: parsed.data.paymentMethod,
          version: 1,
          createdAtIso: ts,
          updatedAtIso: ts,
        };

        await deps.repo.createBooking(booking);
        await deps.repo.writeAuditLog({
          entityType: 'BOOKING',
          entityId: booking.id,
          actorId: caller.userId,
          action: 'BOOKING_CREATED_DRAFT',
          timestampIso: ts,
          details: { serviceType: booking.serviceType, totalPaise: estimate.totalPaise },
        });
        return respond(201, { booking });
      }

      // Route matching for /bookings/{id}, /bookings/{id}/request, /bookings/{id}/cancel
      const bookingMatch = path.match(/^\/bookings\/([^/]+)(?:\/(request|cancel))?$/);
      if (bookingMatch) {
        const bookingId = decodeURIComponent(bookingMatch[1]!);
        const subAction = bookingMatch[2];

        const existing = await deps.repo.getBookingById(bookingId);
        if (!existing) {
          return respond(404, {
            errorCode: 'BOOKING_NOT_FOUND',
            message: msg(caller.lang, 'Booking not found.', 'बुकिंग नहीं मिली।'),
          });
        }

        // Strict ownership check
        if (existing.createdBy !== caller.userId) {
          return respond(403, {
            errorCode: 'FORBIDDEN',
            message: msg(
              caller.lang,
              'You do not have permission to access this booking.',
              'आपको इस बुकिंग तक पहुँचने की अनुमति नहीं है।',
            ),
          });
        }

        if (method === 'GET' && !subAction) {
          return respond(200, { booking: existing });
        }

        // POST /bookings/{id}/request -> DRAFT -> SEARCHING (Part 3 dispatch stub)
        if (method === 'POST' && subAction === 'request') {
          const ts = nowIso();
          try {
            const updated = await deps.repo.transitionBooking({
              bookingId: existing.id,
              expectedStatus: existing.status,
              expectedVersion: existing.version,
              toStatus: 'SEARCHING',
              nowIso: ts,
              dispatchIntentRecordedAtIso: ts,
            });
            const issuedDoorOtp = deps.issueBookingOtp
              ? await deps.issueBookingOtp(updated, caller.userId)
              : null;
            if (deps.onBookingRequested) {
              await deps.onBookingRequested(updated);
            }
            await deps.repo.writeAuditLog({
              entityType: 'BOOKING',
              entityId: updated.id,
              actorId: caller.userId,
              action: 'BOOKING_REQUESTED_SEARCHING',
              timestampIso: ts,
              details: {
                dispatchMode: deps.onBookingRequested ? 'ADMIN_FIRST_SEQUENTIAL' : 'PART_3_PENDING',
                geohash: updated.pickup.geohash,
                doorOtpIssued: Boolean(issuedDoorOtp),
              },
            });
            return respond(200, {
              booking: updated,
              doorOtpPreview: issuedDoorOtp?.code,
              dispatchStatus: deps.onBookingRequested
                ? 'ADMIN_REVIEW_HOLD_10S'
                : 'SEARCHING_STUB_RECORDED',
              message: msg(
                caller.lang,
                'Sent to admin review (10s), then nearest available helper will be notified.',
                'एडमिन समीक्षा (10 सेकंड) के लिए भेजा गया, फिर सबसे नज़दीकी सहयोगी को भेजा जाएगा।',
              ),
            });
          } catch (err) {
            if (err instanceof InvalidBookingTransitionError) {
              return respond(409, {
                errorCode: 'INVALID_TRANSITION',
                message: msg(
                  caller.lang,
                  `Cannot request helper from current status (${existing.status}).`,
                  `मौजूदा स्थिति (${existing.status}) से सहयोगी का अनुरोध नहीं किया जा सकता।`,
                ),
              });
            }
            throw err;
          }
        }

        // POST /bookings/{id}/cancel
        if (method === 'POST' && subAction === 'cancel') {
          const body = event.body ? JSON.parse(event.body) : {};
          const parsed = CancelBookingSchema.safeParse(body);
          if (!parsed.success) {
            return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
          }
          const ts = nowIso();
          try {
            const updated = await deps.repo.transitionBooking({
              bookingId: existing.id,
              expectedStatus: existing.status,
              expectedVersion: existing.version,
              toStatus: 'CANCELLED',
              nowIso: ts,
              cancellationReason: parsed.data.reason,
            });
            await deps.repo.writeAuditLog({
              entityType: 'BOOKING',
              entityId: updated.id,
              actorId: caller.userId,
              action: 'BOOKING_CANCELLED',
              timestampIso: ts,
              details: { fromStatus: existing.status, reason: parsed.data.reason },
            });
            return respond(200, { booking: updated });
          } catch (err) {
            if (err instanceof InvalidBookingTransitionError) {
              return respond(409, {
                errorCode: 'INVALID_TRANSITION',
                message: msg(
                  caller.lang,
                  'This booking can no longer be cancelled.',
                  'यह बुकिंग अब रद्द नहीं की जा सकती।',
                ),
              });
            }
            throw err;
          }
        }
      }

      return respond(404, { errorCode: 'NOT_FOUND' });
    } catch (error) {
      console.error('Booking handler error', error);
      return respond(500, { errorCode: 'INTERNAL_ERROR' });
    }
  };
}

let cachedHandler: ((event: APIGatewayProxyEvent) => Promise<APIGatewayProxyResult>) | null = null;

function buildDefaultHandler() {
  if (cachedHandler) return cachedHandler;

  const ddbDoc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const appTableName = process.env.APP_TABLE_NAME ?? 'saathi-dev-app';
  const rateLimitTableName = process.env.RATE_LIMIT_TABLE_NAME ?? 'saathi-dev-rate-limits';
  const repo = new DynamoSaathiRepository(ddbDoc, appTableName);
  const rateLimiter = new DynamoRateLimiter(ddbDoc, rateLimitTableName);
  const locationService = new LocationServiceAdapter(
    repo,
    process.env.LOCATION_PLACE_INDEX_NAME ?? '',
    process.env.LOCATION_ROUTE_CALCULATOR_NAME ?? '',
  );

  cachedHandler = createBookingHandler({
    config: {
      env: process.env.SAATHI_ENV ?? 'dev',
      allowedOrigins: (process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      enableBedrockHindiParser: process.env.ENABLE_BEDROCK_HINDI_PARSER === 'true',
      bedrockModelId:
        process.env.BEDROCK_MODEL_ID ?? 'anthropic.claude-3-haiku-20240307-v1:0',
    },
    repo,
    rateLimiter,
    locationService,
  });

  return cachedHandler;
}

export async function handler(event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> {
  return buildDefaultHandler()(event);
}
