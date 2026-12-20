import { randomUUID } from 'node:crypto';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import {
  DEFAULT_DISPATCH_CONFIG,
  isVolunteerEffectivelyOnline,
  VolunteerLocationUpdateSchema,
  VolunteerOnboardingSchema,
  VolunteerOnlineToggleSchema,
  type VolunteerExtendedRecord,
} from '@saathi/shared';
import type { DispatchStore } from '../lib/dispatchStore.js';
import type { DynamoRateLimiter } from '../lib/rateLimiter.js';
import { jsonResponse } from '../lib/response.js';
import type { SaathiDataRepository } from '../lib/saathiRepository.js';

export interface VolunteerHandlerDeps {
  allowedOrigins: string[];
  store: DispatchStore;
  repo: SaathiDataRepository;
  rateLimiter: DynamoRateLimiter;
  resolveCallerUser: (event: APIGatewayProxyEvent) => { userId: string; lang: 'en' | 'hi' } | null;
  nowMs?: () => number;
}

function maskPhone(phone: string): string {
  return `+91-XXXXX-${phone.slice(-5)}`;
}

export function createVolunteerHandler(deps: VolunteerHandlerDeps) {
  const nowMs = deps.nowMs ?? (() => Date.now());

  return async function handleVolunteerEvent(
    event: APIGatewayProxyEvent,
  ): Promise<APIGatewayProxyResult> {
    const origin = event.headers.origin ?? event.headers.Origin;
    const method = event.httpMethod.toUpperCase();
    const path = event.path.replace(/^\/api/, '');

    const respond = (statusCode: number, body: unknown, extraHeaders?: Record<string, string>) =>
      jsonResponse(statusCode, body, {
        origin,
        allowedOrigins: deps.allowedOrigins,
        extraHeaders,
      });

    const caller = deps.resolveCallerUser(event);
    if (!caller) {
      return respond(401, { errorCode: 'SESSION_MISSING', message: 'Please sign in first.' });
    }

    const nowIso = new Date(nowMs()).toISOString();

    // POST /volunteers/onboard (starts as PENDING, checks duplicate phone)
    if (method === 'POST' && path === '/volunteers/onboard') {
      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = VolunteerOnboardingSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      const duplicate = await deps.store.getVolunteerByPhone(parsed.data.phoneNumber);
      if (duplicate && duplicate.userId !== caller.userId) {
        return respond(409, {
          errorCode: 'DUPLICATE_PHONE',
          message:
            caller.lang === 'hi'
              ? 'यह मोबाइल नंबर पहले से किसी अन्य सहयोगी खाते से जुड़ा है।'
              : 'This mobile number is already registered to another volunteer account.',
        });
      }

      const existing = await deps.store.getVolunteerByUserId(caller.userId);
      const record: VolunteerExtendedRecord = {
        volunteerId: existing?.volunteerId ?? `vol_${randomUUID().slice(0, 12)}`,
        userId: caller.userId,
        name: parsed.data.name,
        phoneNumber: parsed.data.phoneNumber,
        phoneMasked: maskPhone(parsed.data.phoneNumber),
        isAdultConfirmed: true,
        status: existing?.status ?? 'pending',
        servicesOffered: parsed.data.servicesOffered,
        languages: parsed.data.languages,
        vehicle: parsed.data.vehicle,
        availabilityHours: parsed.data.availabilityHours,
        locationConsentGiven: true,
        guidanceAcknowledgedAtIso: existing?.guidanceAcknowledgedAtIso ?? null,
        online: false,
        lastSeenIso: existing?.lastSeenIso ?? null,
        lastLocation: existing?.lastLocation,
        geohashPrefix5: existing?.geohashPrefix5,
        activeBookingId: existing?.activeBookingId ?? null,
        rating: existing?.rating ?? 5.0,
        completedVisits: existing?.completedVisits ?? 0,
        stats: existing?.stats ?? {
          acceptedCount: 0,
          declinedCount: 0,
          ignoredCount: 0,
          cancelledAfterAcceptCount: 0,
          blockedUntilIso: null,
          flaggedForAdmin: false,
        },
        createdAtIso: existing?.createdAtIso ?? nowIso,
        updatedAtIso: nowIso,
      };

      await deps.store.saveVolunteerExt(record);
      await deps.repo.writeAuditLog({
        entityType: 'VOLUNTEER',
        entityId: record.volunteerId,
        actorId: caller.userId,
        action: existing ? 'VOLUNTEER_PROFILE_UPDATED' : 'VOLUNTEER_ONBOARDED_PENDING',
        timestampIso: nowIso,
      });

      return respond(existing ? 200 : 201, { volunteer: record });
    }

    // GET /volunteers/me
    if (method === 'GET' && path === '/volunteers/me') {
      const volunteer = await deps.store.getVolunteerByUserId(caller.userId);
      if (!volunteer) {
        return respond(404, { errorCode: 'VOLUNTEER_NOT_FOUND' });
      }
      return respond(200, {
        volunteer,
        effectivelyOnline: isVolunteerEffectivelyOnline(volunteer, nowMs()),
      });
    }

    // POST /volunteers/guidance-ack
    if (method === 'POST' && path === '/volunteers/guidance-ack') {
      const volunteer = await deps.store.getVolunteerByUserId(caller.userId);
      if (!volunteer) return respond(404, { errorCode: 'VOLUNTEER_NOT_FOUND' });
      const updated: VolunteerExtendedRecord = {
        ...volunteer,
        guidanceAcknowledgedAtIso: nowIso,
        updatedAtIso: nowIso,
      };
      await deps.store.saveVolunteerExt(updated);
      return respond(200, { volunteer: updated });
    }

    // POST /volunteers/online (only VERIFIED + guidance acknowledged + not blocked)
    if (method === 'POST' && path === '/volunteers/online') {
      const volunteer = await deps.store.getVolunteerByUserId(caller.userId);
      if (!volunteer) return respond(404, { errorCode: 'VOLUNTEER_NOT_FOUND' });

      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = VolunteerOnlineToggleSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      if (parsed.data.online) {
        if (volunteer.status !== 'verified') {
          return respond(403, {
            errorCode: 'NOT_VERIFIED',
            message:
              caller.lang === 'hi'
                ? 'एडमिन द्वारा सत्यापन पूरा होने के बाद ही आप ऑनलाइन जा सकते हैं।'
                : 'You can go online only after an admin verifies your account.',
          });
        }
        if (!volunteer.guidanceAcknowledgedAtIso) {
          return respond(409, {
            errorCode: 'GUIDANCE_REQUIRED',
            message:
              caller.lang === 'hi'
                ? 'कृपया ऑनलाइन जाने से पहले सहयोगी दिशानिर्देश पढ़ें और स्वीकार करें।'
                : 'Please read and accept the volunteer guidance before going online.',
          });
        }
        if (
          volunteer.stats.blockedUntilIso &&
          Date.parse(volunteer.stats.blockedUntilIso) > nowMs()
        ) {
          return respond(403, {
            errorCode: 'TEMP_BLOCKED',
            message:
              caller.lang === 'hi'
                ? 'बार-बार बुकिंग रद्द करने के कारण आपका खाता अस्थायी रूप से रोका गया है।'
                : 'Your account is temporarily paused from going online due to repeated cancellations.',
          });
        }
      }

      const updated = await deps.store.updateVolunteerOnline(
        volunteer.volunteerId,
        parsed.data.online,
        nowIso,
      );
      return respond(200, { volunteer: updated });
    }

    // POST /volunteers/location (rate-limited heartbeat every 15-30s)
    if (method === 'POST' && path === '/volunteers/location') {
      const volunteer = await deps.store.getVolunteerByUserId(caller.userId);
      if (!volunteer) return respond(404, { errorCode: 'VOLUNTEER_NOT_FOUND' });

      const limit = await deps.rateLimiter.consumeAttempt(`vol:${volunteer.volunteerId}:loc`, {
        maxAttempts: 300,
        windowSeconds: 300,
        lockSeconds: 60,
      });
      if (!limit.allowed) {
        return respond(
          429,
          { errorCode: 'RATE_LIMITED', retryAfterSeconds: limit.retryAfterSeconds },
          { 'Retry-After': String(limit.retryAfterSeconds) },
        );
      }

      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = VolunteerLocationUpdateSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      const updated = await deps.store.updateVolunteerLocation(
        volunteer.volunteerId,
        parsed.data.lat,
        parsed.data.lng,
        parsed.data.text,
        nowIso,
      );
      return respond(200, {
        volunteer: updated,
        offlineAfterSeconds: DEFAULT_DISPATCH_CONFIG.volunteerOfflineAfterSeconds,
      });
    }

    // GET /volunteers/requests (polling fallback for incoming request cards)
    if (method === 'GET' && path === '/volunteers/requests') {
      const volunteer = await deps.store.getVolunteerByUserId(caller.userId);
      if (!volunteer) return respond(404, { errorCode: 'VOLUNTEER_NOT_FOUND' });
      const requests = await deps.store.listIncomingRequests(volunteer.volunteerId, nowMs());
      return respond(200, { requests });
    }

    // GET /volunteers/jobs (active & accepted jobs)
    if (method === 'GET' && path === '/volunteers/jobs') {
      const volunteer = await deps.store.getVolunteerByUserId(caller.userId);
      if (!volunteer) return respond(404, { errorCode: 'VOLUNTEER_NOT_FOUND' });
      const activeJob = volunteer.activeBookingId
        ? await deps.repo.getBookingById(volunteer.activeBookingId)
        : null;
      return respond(200, {
        jobs: activeJob
          ? [
              {
                bookingId: activeJob.id,
                serviceType: activeJob.serviceType,
                status: activeJob.status,
                pickupText: activeJob.pickup.text,
                destinationText: activeJob.destination?.text,
                estimatedEarningPaise: activeJob.priceEstimate.subtotalPaise,
                scheduledMode: activeJob.scheduledMode,
                scheduledForIso: activeJob.scheduledForIso,
                // Privacy: NEVER include client phone number
              },
            ]
          : [],
      });
    }

    return respond(404, { errorCode: 'NOT_FOUND' });
  };
}
