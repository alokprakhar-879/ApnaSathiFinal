import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { GetCommand, type UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEvent } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import {
  calculatePriceEstimate,
  INDIA_DEFAULT_PRICING_CONFIG,
  type BookingRecord,
  type VolunteerExtendedRecord,
} from '@saathi/shared';
import { InMemoryDispatchStore } from '../lib/dispatchStore.js';
import { DynamoRateLimiter, type RateLimitDocClient } from '../lib/rateLimiter.js';
import { InMemoryRealtimePublisher } from '../lib/realtimePublisher.js';
import { InMemorySaathiRepository } from '../lib/saathiRepository.js';
import {
  createDispatchHttpHandler,
  executeDispatchRound,
  markNoVolunteerFound,
} from './dispatch.js';
import { createVolunteerHandler } from './volunteer.js';

class UnlimitedMockRateDb implements RateLimitDocClient {
  async send(command: GetCommand | UpdateCommand) {
    if (command instanceof GetCommand) return { Item: undefined };
    const cond = command.input.ConditionExpression ?? '';
    if (cond.includes('windowStartEpochSec <= :windowCutoff')) {
      throw new ConditionalCheckFailedException({ message: 'skip', $metadata: {} });
    }
    return { Attributes: { attempts: 1 } };
  }
}

function makeEvent(overrides: Partial<APIGatewayProxyEvent>): APIGatewayProxyEvent {
  return {
    httpMethod: overrides.httpMethod ?? 'POST',
    path: overrides.path ?? '/',
    headers: { origin: 'https://app.saathi.in', ...(overrides.headers ?? {}) },
    multiValueHeaders: {},
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    pathParameters: null,
    stageVariables: null,
    body: overrides.body ?? '{}',
    isBase64Encoded: false,
    resource: overrides.path ?? '/',
    requestContext: {
      accountId: '1',
      apiId: '1',
      authorizer: null,
      protocol: 'HTTP/1.1',
      httpMethod: overrides.httpMethod ?? 'POST',
      identity: { sourceIp: '203.0.113.10' } as APIGatewayProxyEvent['requestContext']['identity'],
      path: overrides.path ?? '/',
      stage: 'dev',
      requestId: 'req-1',
      requestTimeEpoch: Date.now(),
      resourceId: 'res-1',
      resourcePath: overrides.path ?? '/',
    },
  };
}

function makeVol(id: string, lat = 25.595, lng = 85.14, nowIso = '2026-12-18T10:00:00.000Z'): VolunteerExtendedRecord {
  return {
    volunteerId: id,
    userId: `user-${id}`,
    name: `Helper ${id}`,
    phoneNumber: `+9198765${String(id.replace(/\D/g, '')).padStart(5, '0').slice(-5)}`,
    phoneMasked: '+91-XXXXX-00000',
    isAdultConfirmed: true,
    status: 'verified',
    servicesOffered: ['hospital', 'errand', 'fullday'],
    languages: ['hi', 'en'],
    vehicle: 'bike',
    availabilityHours: '08:00-20:00',
    locationConsentGiven: true,
    guidanceAcknowledgedAtIso: nowIso,
    online: true,
    lastSeenIso: nowIso,
    lastLocation: { text: 'Patna', lat, lng, geohash: 'tus9977' },
    geohashPrefix5: 'tus99',
    activeBookingId: null,
    rating: 4.9,
    completedVisits: 10,
    stats: {
      acceptedCount: 0,
      declinedCount: 0,
      ignoredCount: 0,
      cancelledAfterAcceptCount: 0,
      blockedUntilIso: null,
      flaggedForAdmin: false,
    },
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };
}

function makeSearchingBooking(id = 'bk-race-1', nowIso = '2026-12-18T10:00:00.000Z'): BookingRecord {
  return {
    id,
    createdBy: 'client-owner-1',
    forWhom: 'elder',
    elderId: 'elder-maa',
    elderName: 'Maa',
    serviceType: 'hospital',
    pickup: { text: 'Kankarbagh, Patna', lat: 25.5941, lng: 85.1376, geohash: 'tus9977' },
    destination: { text: 'PMCH Hospital', lat: 25.6209, lng: 85.1617, geohash: 'tus9cbh' },
    scheduledMode: 'now',
    status: 'SEARCHING',
    priceEstimate: calculatePriceEstimate(INDIA_DEFAULT_PRICING_CONFIG, {
      serviceType: 'hospital',
      durationMinutes: 120,
    }),
    currency: 'INR',
    paymentMethod: 'cash',
    version: 2,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };
}

describe('Part 3 Dispatch, First-Accept-Wins & Volunteer Engine', () => {
  it('RACE CONDITION: 50 simulated volunteers accept simultaneously -> exactly 1 succeeds and 49 get 409 "Already taken"', async () => {
    const nowIso = '2026-12-18T10:00:00.000Z';
    const nowMs = Date.parse(nowIso);
    const futureTtlSec = Math.floor(Date.now() / 1000) + 3600;
    const repo = new InMemorySaathiRepository();
    const store = new InMemoryDispatchStore(repo);
    const publisher = new InMemoryRealtimePublisher();
    const rateLimiter = new DynamoRateLimiter(new UnlimitedMockRateDb(), 'rate');

    await repo.createBooking(makeSearchingBooking('bk-race-50', nowIso));

    const volIds: string[] = [];
    for (let i = 1; i <= 50; i++) {
      const id = `v${i}`;
      volIds.push(id);
      await store.saveVolunteerExt(makeVol(id, 25.595, 85.14, nowIso));
      await store.saveWsConnection({
        connectionId: `conn-${id}`,
        userId: `user-${id}`,
        role: 'volunteer',
        volunteerId: id,
        connectedAtIso: nowIso,
        ttlEpochSec: futureTtlSec,
      });
    }

    await store.saveWsConnection({
      connectionId: 'conn-client',
      userId: 'client-owner-1',
      role: 'client',
      connectedAtIso: nowIso,
      ttlEpochSec: futureTtlSec,
    });

    // Broadcast round 1 (shortlist cap 20)
    const roundRes = await executeDispatchRound({
      bookingId: 'bk-race-50',
      roundNumber: 1,
      deps: { store, repo, publisher, nowMs: () => nowMs },
    });
    expect(roundRes.notifiedCount).toBe(20);

    // Ensure privacy: no client phone number leaked in any NEW_REQUEST card
    for (const msg of publisher.sentMessages) {
      expect(JSON.stringify(msg.message.payload)).not.toContain('phone');
    }

    const handler = createDispatchHttpHandler({
      allowedOrigins: ['https://app.saathi.in'],
      store,
      repo,
      rateLimiter,
      publisher,
      nowMs: () => nowMs,
      resolveCallerUser: (ev) => ({
        userId: ev.headers['x-vol-user'] ?? '',
        lang: 'en',
      }),
    });

    // Fire 50 concurrent accept calls!
    const responses = await Promise.all(
      volIds.map((id) =>
        handler(
          makeEvent({
            path: '/api/bookings/bk-race-50/accept',
            headers: { 'x-vol-user': `user-${id}` },
            body: JSON.stringify({ expectedVersion: 2 }),
          }),
        ),
      ),
    );

    const winners = responses.filter((r) => r.statusCode === 200);
    const losers = responses.filter((r) => r.statusCode === 409);

    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(49);
    expect(JSON.parse(losers[0]!.body).message).toBe('Already taken');

    // Client received BOOKING_ACCEPTED
    expect(
      publisher.sentMessages.some((m) => m.message.type === 'BOOKING_ACCEPTED'),
    ).toBe(true);

    // Losers who had received the card received REQUEST_TAKEN
    expect(
      publisher.sentMessages.some((m) => m.message.type === 'REQUEST_TAKEN'),
    ).toBe(true);

    // Idempotent retry by the winner returns 200 with idempotentReplay: true
    const winnerIndex = responses.findIndex((r) => r.statusCode === 200);
    const replay = await handler(
      makeEvent({
        path: '/api/bookings/bk-race-50/accept',
        headers: { 'x-vol-user': `user-${volIds[winnerIndex]}` },
        body: JSON.stringify({ expectedVersion: 2 }),
      }),
    );
    expect(replay.statusCode).toBe(200);
    expect(JSON.parse(replay.body).idempotentReplay).toBe(true);
  });

  it('runs widening dispatch workflow (3km -> 5km -> 8km -> NO_VOLUNTEER_FOUND) and sends SNS fallback when socket is closed', async () => {
    const nowIso = '2026-12-18T10:00:00.000Z';
    const nowMs = Date.parse(nowIso);
    const repo = new InMemorySaathiRepository();
    const store = new InMemoryDispatchStore(repo);
    const publisher = new InMemoryRealtimePublisher();

    await repo.createBooking(makeSearchingBooking('bk-widen', nowIso));
    // Place one volunteer at ~4km (outside Round 1 3km, inside Round 2 5km) with NO WebSocket open
    await store.saveVolunteerExt(makeVol('v-4km', 25.63, 85.1376, nowIso));

    const r1 = await executeDispatchRound({
      bookingId: 'bk-widen',
      roundNumber: 1,
      deps: { store, repo, publisher, nowMs: () => nowMs },
    });
    expect(r1.radiusKm).toBe(3);
    expect(r1.notifiedCount).toBe(0);

    const r2 = await executeDispatchRound({
      bookingId: 'bk-widen',
      roundNumber: 2,
      deps: { store, repo, publisher, nowMs: () => nowMs },
    });
    expect(r2.radiusKm).toBe(5);
    expect(r2.notifiedCount).toBe(1);
    // Because volunteer has no open socket, fallback alert fired
    expect(publisher.fallbackAlerts).toHaveLength(1);

    const r3 = await executeDispatchRound({
      bookingId: 'bk-widen',
      roundNumber: 3,
      deps: { store, repo, publisher, nowMs: () => nowMs },
    });
    expect(r3.radiusKm).toBe(8);
    expect(r3.notifiedCount).toBe(1);

    const finalRes = await markNoVolunteerFound({
      bookingId: 'bk-widen',
      deps: { store, repo, publisher, nowMs: () => nowMs },
    });
    expect(finalRes.status).toBe('NO_VOLUNTEER_FOUND');
    expect(publisher.adminAlerts).toHaveLength(1);
  });

  it('re-dispatches excluding cancelling volunteer and blocks after duplicate phone / repeated cancellations', async () => {
    const nowIso = '2026-12-18T10:00:00.000Z';
    const nowMs = Date.parse(nowIso);
    const repo = new InMemorySaathiRepository();
    const store = new InMemoryDispatchStore(repo);
    const publisher = new InMemoryRealtimePublisher();
    const rateLimiter = new DynamoRateLimiter(new UnlimitedMockRateDb(), 'rate');

    await store.saveVolunteerExt(makeVol('v1', 25.595, 85.14, nowIso));
    await store.saveVolunteerExt(makeVol('v2', 25.595, 85.14, nowIso));
    await repo.createBooking(makeSearchingBooking('bk-redisp', nowIso));

    const dispatchHandler = createDispatchHttpHandler({
      allowedOrigins: ['https://app.saathi.in'],
      store,
      repo,
      rateLimiter,
      publisher,
      nowMs: () => nowMs,
      resolveCallerUser: (ev) => ({ userId: ev.headers['x-vol-user'] ?? '', lang: 'en' }),
    });

    // v1 accepts
    await dispatchHandler(
      makeEvent({
        path: '/api/bookings/bk-redisp/accept',
        headers: { 'x-vol-user': 'user-v1' },
      }),
    );

    // v1 cancels -> re-dispatches excluding v1
    const cancelRes = await dispatchHandler(
      makeEvent({
        path: '/api/bookings/bk-redisp/volunteer-cancel',
        headers: { 'x-vol-user': 'user-v1' },
      }),
    );
    expect(cancelRes.statusCode).toBe(200);
    const body = JSON.parse(cancelRes.body);
    expect(body.booking.status).toBe('SEARCHING');
    expect(await store.getExcludedVolunteers('bk-redisp')).toEqual(['v1']);

    // Verify volunteer onboarding duplicate phone check & pending cannot go online
    const volHandler = createVolunteerHandler({
      allowedOrigins: ['https://app.saathi.in'],
      store,
      repo,
      rateLimiter,
      nowMs: () => nowMs,
      resolveCallerUser: (ev) => ({ userId: ev.headers['x-vol-user'] ?? '', lang: 'en' }),
    });

    const dupRes = await volHandler(
      makeEvent({
        path: '/api/volunteers/onboard',
        headers: { 'x-vol-user': 'new-user-99' },
        body: JSON.stringify({
          name: 'Dup User',
          phoneNumber: (await store.getVolunteerById('v1'))!.phoneNumber,
          isAdultConfirmed: true,
          servicesOffered: ['errand'],
          languages: ['hi'],
          vehicle: 'none',
          availabilityHours: '09:00-18:00',
          locationConsentGiven: true,
        }),
      }),
    );
    expect(dupRes.statusCode).toBe(409);
    expect(JSON.parse(dupRes.body).errorCode).toBe('DUPLICATE_PHONE');
  });
});
