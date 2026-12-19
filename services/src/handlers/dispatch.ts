import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import {
  AcceptBookingSchema,
  DEFAULT_DISPATCH_CONFIG,
  DeclineBookingSchema,
  filterEligibleVolunteers,
  type DispatchConfig,
  type IncomingRequestCard,
  type WsEventMessage,
} from '@saathi/shared';
import type { DispatchStore } from '../lib/dispatchStore.js';
import type { DynamoRateLimiter } from '../lib/rateLimiter.js';
import {
  broadcastToUser,
  broadcastToVolunteer,
  type RealtimePublisher,
} from '../lib/realtimePublisher.js';
import { jsonResponse } from '../lib/response.js';
import type { SaathiDataRepository } from '../lib/saathiRepository.js';
import type { SequentialDispatchOrchestrator } from '../lib/sequentialDispatch.js';

export interface DispatchEngineDeps {
  allowedOrigins: string[];
  store: DispatchStore;
  repo: SaathiDataRepository;
  rateLimiter: DynamoRateLimiter;
  publisher: RealtimePublisher;
  sequentialDispatch?: SequentialDispatchOrchestrator;
  config?: DispatchConfig;
  resolveCallerUser: (event: APIGatewayProxyEvent) => { userId: string; lang: 'en' | 'hi' } | null;
  nowMs?: () => number;
}

/**
 * Step Functions task: execute a single dispatch round (e.g. 3km, 5km, 8km).
 * Broadcasts NEW_REQUEST simultaneously to all eligible volunteers (and SNS fallback if socket closed).
 */
export async function executeDispatchRound(params: {
  bookingId: string;
  roundNumber: number;
  deps: Pick<DispatchEngineDeps, 'store' | 'repo' | 'publisher' | 'config' | 'nowMs'>;
}): Promise<{
  bookingStatus: string;
  shouldStop: boolean;
  roundNumber: number;
  radiusKm: number;
  notifiedCount: number;
}> {
  const cfg = params.deps.config ?? DEFAULT_DISPATCH_CONFIG;
  const nowMs = (params.deps.nowMs ?? (() => Date.now()))();
  const nowIso = new Date(nowMs).toISOString();

  const booking = await params.deps.repo.getBookingById(params.bookingId);
  if (!booking) {
    return {
      bookingStatus: 'NOT_FOUND',
      shouldStop: true,
      roundNumber: params.roundNumber,
      radiusKm: 0,
      notifiedCount: 0,
    };
  }

  // Stop immediately if booking was already accepted or cancelled
  if (booking.status !== 'SEARCHING') {
    return {
      bookingStatus: booking.status,
      shouldStop: true,
      roundNumber: params.roundNumber,
      radiusKm: 0,
      notifiedCount: 0,
    };
  }

  const round =
    cfg.rounds.find((r) => r.roundNumber === params.roundNumber) ??
    cfg.rounds[cfg.rounds.length - 1]!;

  await params.deps.store.setSearchState(booking.id, round.roundNumber, round.radiusKm);

  const allVolunteers = await params.deps.store.listAllVolunteersExt();
  const excludedVolunteerIds = await params.deps.store.getExcludedVolunteers(booking.id);

  const candidates = filterEligibleVolunteers({
    volunteers: allVolunteers,
    serviceType: booking.serviceType,
    pickupLat: booking.pickup.lat,
    pickupLng: booking.pickup.lng,
    radiusKm: round.radiusKm,
    excludedVolunteerIds,
    nowMs,
    config: cfg,
  });

  const expiresAtIso = new Date(nowMs + cfg.requestCountdownSeconds * 1000).toISOString();

  // Broadcast to ALL eligible volunteers concurrently (target < 2s)
  await Promise.all(
    candidates.map(async (c) => {
      // Privacy: NEVER include client's phone number in IncomingRequestCard
      const card: IncomingRequestCard = {
        bookingId: booking.id,
        serviceType: booking.serviceType,
        pickupText: booking.pickup.text,
        pickupLat: booking.pickup.lat,
        pickupLng: booking.pickup.lng,
        destinationText: booking.destination?.text,
        distanceKm: c.distanceKm,
        etaMinutes: c.estimatedEtaMinutes,
        scheduledMode: booking.scheduledMode,
        scheduledForIso: booking.scheduledForIso,
        estimatedEarningPaise: booking.priceEstimate.subtotalPaise,
        currency: 'INR',
        roundNumber: round.roundNumber,
        radiusKm: round.radiusKm,
        expiresAtIso,
        countdownSeconds: cfg.requestCountdownSeconds,
      };

      await params.deps.store.putIncomingRequest(c.volunteer.volunteerId, card);

      const eventMsg: WsEventMessage<IncomingRequestCard> = {
        type: 'NEW_REQUEST',
        bookingId: booking.id,
        timestampIso: nowIso,
        payload: card,
      };

      await broadcastToVolunteer(
        params.deps.store,
        params.deps.publisher,
        c.volunteer.volunteerId,
        eventMsg,
        {
          channel: cfg.alertFallbackChannel,
          subject: 'New Saathi request nearby',
          body: `New ${booking.serviceType} visit near ${booking.pickup.text} (${c.distanceKm} km away).`,
        },
      );
    }),
  );

  // Notify client/family of current searching radius
  await broadcastToUser(params.deps.store, params.deps.publisher, booking.createdBy, {
    type: 'STATUS_CHANGED',
    bookingId: booking.id,
    timestampIso: nowIso,
    payload: {
      status: 'SEARCHING',
      searchRound: round.roundNumber,
      searchRadiusKm: round.radiusKm,
    },
  });

  await params.deps.repo.writeAuditLog({
    entityType: 'BOOKING',
    entityId: booking.id,
    actorId: 'dispatch-engine',
    action: 'DISPATCH_ROUND_BROADCAST',
    timestampIso: nowIso,
    details: {
      roundNumber: round.roundNumber,
      radiusKm: round.radiusKm,
      notifiedCount: candidates.length,
    },
  });

  return {
    bookingStatus: 'SEARCHING',
    shouldStop: false,
    roundNumber: round.roundNumber,
    radiusKm: round.radiusKm,
    notifiedCount: candidates.length,
  };
}

/**
 * Step Functions final fallback when all rounds complete without acceptance.
 */
export async function markNoVolunteerFound(params: {
  bookingId: string;
  deps: Pick<DispatchEngineDeps, 'store' | 'repo' | 'publisher' | 'nowMs'>;
}): Promise<{ status: string }> {
  const nowIso = new Date((params.deps.nowMs ?? (() => Date.now()))()).toISOString();
  const booking = await params.deps.repo.getBookingById(params.bookingId);
  if (!booking || booking.status !== 'SEARCHING') {
    return { status: booking?.status ?? 'NOT_FOUND' };
  }

  await params.deps.repo.transitionBooking({
    bookingId: booking.id,
    expectedStatus: 'SEARCHING',
    expectedVersion: booking.version,
    toStatus: 'NO_VOLUNTEER_FOUND',
    nowIso,
  });

  await broadcastToUser(params.deps.store, params.deps.publisher, booking.createdBy, {
    type: 'NO_VOLUNTEER_FOUND',
    bookingId: booking.id,
    timestampIso: nowIso,
    payload: { status: 'NO_VOLUNTEER_FOUND' },
  });

  await params.deps.publisher.notifyAdminNoVolunteer({
    bookingId: booking.id,
    message: `No volunteer accepted booking ${booking.id} near ${booking.pickup.text}`,
  });

  await params.deps.repo.writeAuditLog({
    entityType: 'BOOKING',
    entityId: booking.id,
    actorId: 'dispatch-engine',
    action: 'NO_VOLUNTEER_FOUND',
    timestampIso: nowIso,
  });

  return { status: 'NO_VOLUNTEER_FOUND' };
}

export function createDispatchHttpHandler(deps: DispatchEngineDeps) {
  const cfg = deps.config ?? DEFAULT_DISPATCH_CONFIG;
  const nowMs = deps.nowMs ?? (() => Date.now());

  return async function handleDispatchHttpEvent(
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

    // Public read-only share status link: GET /share/{token}
    const shareMatch = path.match(/^\/share\/([^/]+)$/);
    if (method === 'GET' && shareMatch) {
      const token = decodeURIComponent(shareMatch[1]!);
      const record = await deps.store.getShareToken(token, nowMs());
      if (!record) {
        return respond(404, { errorCode: 'SHARE_EXPIRED', message: 'Share link expired or invalid.' });
      }
      const view = await deps.store.buildLiveStatusView(record.bookingId, nowMs());
      if (!view) {
        return respond(404, { errorCode: 'BOOKING_NOT_FOUND' });
      }
      return respond(200, { statusView: { ...view, expiresAtIso: record.expiresAtIso } });
    }

    const caller = deps.resolveCallerUser(event);
    if (!caller) {
      return respond(401, { errorCode: 'SESSION_MISSING', message: 'Please sign in first.' });
    }

    const now = nowMs();
    const nowIso = new Date(now).toISOString();

    // GET /bookings/{id}/live-status
    const liveMatch = path.match(/^\/bookings\/([^/]+)\/live-status$/);
    if (method === 'GET' && liveMatch) {
      const bookingId = decodeURIComponent(liveMatch[1]!);
      const booking = await deps.repo.getBookingById(bookingId);
      if (!booking) return respond(404, { errorCode: 'BOOKING_NOT_FOUND' });
      if (booking.createdBy !== caller.userId) {
        return respond(403, { errorCode: 'FORBIDDEN' });
      }
      const view = await deps.store.buildLiveStatusView(bookingId, now);
      const dispatchState = deps.sequentialDispatch?.getState(bookingId) ?? null;
      return respond(200, { statusView: view, dispatchState });
    }

    // POST /bookings/{id}/share -> creates read-only family status token
    const createShareMatch = path.match(/^\/bookings\/([^/]+)\/share$/);
    if (method === 'POST' && createShareMatch) {
      const bookingId = decodeURIComponent(createShareMatch[1]!);
      const booking = await deps.repo.getBookingById(bookingId);
      if (!booking) return respond(404, { errorCode: 'BOOKING_NOT_FOUND' });
      if (booking.createdBy !== caller.userId) {
        return respond(403, { errorCode: 'FORBIDDEN' });
      }
      const share = await deps.store.createShareToken(bookingId, caller.userId, cfg.shareTokenExpiryHours);
      return respond(201, {
        token: share.token,
        sharePath: `/share/${share.token}`,
        expiresAtIso: share.expiresAtIso,
      });
    }

    // POST /bookings/{id}/accept -> FIRST ACCEPT WINS (atomic + idempotent + rate-limited)
    const acceptMatch = path.match(/^\/bookings\/([^/]+)\/accept$/);
    if (method === 'POST' && acceptMatch) {
      const bookingId = decodeURIComponent(acceptMatch[1]!);
      const volunteer = await deps.store.getVolunteerByUserId(caller.userId);
      if (!volunteer) {
        return respond(403, { errorCode: 'VOLUNTEER_NOT_FOUND' });
      }

      const limit = await deps.rateLimiter.consumeAttempt(`vol:${volunteer.volunteerId}:accept`, {
        maxAttempts: 20,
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
      const parsed = AcceptBookingSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      const outcome = await deps.store.acceptBookingFirstWins({
        bookingId,
        volunteerId: volunteer.volunteerId,
        expectedVersion: parsed.data.expectedVersion,
        nowIso,
      });

      if (outcome.status === 'ALREADY_TAKEN') {
        return respond(409, {
          errorCode: 'ALREADY_TAKEN',
          message:
            caller.lang === 'hi'
              ? 'यह अनुरोध पहले ही किसी अन्य सहयोगी ने स्वीकार कर लिया है।'
              : 'Already taken',
        });
      }
      if (outcome.status === 'VOLUNTEER_BUSY') {
        return respond(409, { errorCode: 'VOLUNTEER_BUSY', message: outcome.reason });
      }
      if (outcome.status === 'NOT_VERIFIED') {
        return respond(403, { errorCode: 'NOT_VERIFIED', message: outcome.reason });
      }
      if (outcome.status === 'NOT_FOUND') {
        return respond(404, { errorCode: 'NOT_FOUND', message: outcome.reason });
      }

      // Only fan-out events on the first successful acceptance (safe on idempotent replay)
      if (!outcome.idempotentReplay) {
        deps.sequentialDispatch?.handleVolunteerAccepted(bookingId, volunteer.volunteerId);
        const losers = await deps.store.markRequestTakenForOthers(bookingId, volunteer.volunteerId);

        await Promise.all(
          losers.map((volId) =>
            broadcastToVolunteer(deps.store, deps.publisher, volId, {
              type: 'REQUEST_TAKEN',
              bookingId,
              timestampIso: nowIso,
              payload: { message: 'Already taken' },
            }),
          ),
        );

        await broadcastToUser(deps.store, deps.publisher, outcome.booking.createdBy, {
          type: 'BOOKING_ACCEPTED',
          bookingId,
          timestampIso: nowIso,
          payload: {
            volunteerId: outcome.volunteer.volunteerId,
            name: outcome.volunteer.name,
            verifiedBadge: true,
            rating: outcome.volunteer.rating,
            etaMinutes: 12,
          },
        });

        await deps.repo.writeAuditLog({
          entityType: 'BOOKING',
          entityId: bookingId,
          actorId: volunteer.volunteerId,
          action: 'BOOKING_ACCEPTED_FIRST_WINS',
          timestampIso: nowIso,
        });
      }

      return respond(200, {
        status: 'ACCEPTED',
        idempotentReplay: outcome.idempotentReplay,
        booking: outcome.booking,
      });
    }

    // POST /bookings/{id}/decline
    const declineMatch = path.match(/^\/bookings\/([^/]+)\/decline$/);
    if (method === 'POST' && declineMatch) {
      const bookingId = decodeURIComponent(declineMatch[1]!);
      const volunteer = await deps.store.getVolunteerByUserId(caller.userId);
      if (!volunteer) return respond(403, { errorCode: 'VOLUNTEER_NOT_FOUND' });

      const body = event.body ? JSON.parse(event.body) : {};
      DeclineBookingSchema.safeParse(body);
      await deps.store.recordVolunteerDecline(volunteer.volunteerId, bookingId);
      await deps.sequentialDispatch?.handleVolunteerDecline(bookingId, volunteer.volunteerId);
      return respond(200, { declined: true });
    }

    // POST /bookings/{id}/volunteer-cancel -> re-dispatch excluding volunteer + anti-abuse penalty
    const volCancelMatch = path.match(/^\/bookings\/([^/]+)\/volunteer-cancel$/);
    if (method === 'POST' && volCancelMatch) {
      const bookingId = decodeURIComponent(volCancelMatch[1]!);
      const volunteer = await deps.store.getVolunteerByUserId(caller.userId);
      if (!volunteer) return respond(403, { errorCode: 'VOLUNTEER_NOT_FOUND' });

      const result = await deps.store.volunteerCancelAndRedispatch({
        bookingId,
        volunteerId: volunteer.volunteerId,
        nowMs: now,
        config: cfg,
      });

      // Immediately trigger re-dispatch Round 1 excluding the cancelling volunteer
      const roundRes = await executeDispatchRound({
        bookingId,
        roundNumber: 1,
        deps,
      });

      return respond(200, {
        booking: result.booking,
        volunteer: result.volunteer,
        redispatch: roundRes,
      });
    }

    return respond(404, { errorCode: 'NOT_FOUND' });
  };
}
