import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { GetCommand, type UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEvent } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { INDIA_DEFAULT_PRICING_CONFIG } from '@saathi/shared';
import { LocationServiceAdapter } from '../lib/locationService.js';
import { DynamoRateLimiter, type RateLimitDocClient } from '../lib/rateLimiter.js';
import { InMemorySaathiRepository } from '../lib/saathiRepository.js';
import { createBookingHandler } from './booking.js';

class MockRateDb implements RateLimitDocClient {
  private rows = new Map<string, Record<string, unknown>>();
  async send(command: GetCommand | UpdateCommand) {
    if (command instanceof GetCommand) {
      return { Item: this.rows.get(String(command.input.Key?.pk)) };
    }
    const pk = String(command.input.Key?.pk);
    const existing = this.rows.get(pk);
    const vals = command.input.ExpressionAttributeValues ?? {};
    const cond = command.input.ConditionExpression ?? '';
    const maxAttempts = Number(vals[':maxAttempts']);
    if (cond.includes('attempts < :maxAttempts') && Number(existing?.attempts ?? 0) >= maxAttempts) {
      throw new ConditionalCheckFailedException({ message: 'limit', $metadata: {} });
    }
    const next: Record<string, unknown> = existing ? { ...existing } : { pk };
    next.attempts = Number(next.attempts ?? 0) + 1;
    next.windowStartEpochSec = next.windowStartEpochSec ?? Number(vals[':now']);
    this.rows.set(pk, next);
    return { Attributes: next };
  }
}

function makeEvent(overrides: Partial<APIGatewayProxyEvent>): APIGatewayProxyEvent {
  return {
    httpMethod: overrides.httpMethod ?? 'GET',
    path: overrides.path ?? '/api/bookings',
    headers: { origin: 'https://app.saathi.in', ...(overrides.headers ?? {}) },
    multiValueHeaders: {},
    queryStringParameters: overrides.queryStringParameters ?? null,
    multiValueQueryStringParameters: null,
    pathParameters: null,
    stageVariables: null,
    body: overrides.body ?? null,
    isBase64Encoded: false,
    resource: overrides.path ?? '/api/bookings',
    requestContext: {
      accountId: '1',
      apiId: '1',
      authorizer: null,
      protocol: 'HTTP/1.1',
      httpMethod: overrides.httpMethod ?? 'GET',
      identity: { sourceIp: '203.0.113.10' } as APIGatewayProxyEvent['requestContext']['identity'],
      path: overrides.path ?? '/api/bookings',
      stage: 'dev',
      requestId: 'req-1',
      requestTimeEpoch: Date.now(),
      resourceId: 'res-1',
      resourcePath: overrides.path ?? '/api/bookings',
    },
  };
}

describe('Booking API Integration & Security', () => {
  async function setup(callerUserId = 'user-a') {
    const repo = new InMemorySaathiRepository();
    await repo.savePricingConfig(INDIA_DEFAULT_PRICING_CONFIG);
    const rateLimiter = new DynamoRateLimiter(new MockRateDb(), 'rate-limits');
    const locationService = new LocationServiceAdapter(repo, '', '');

    const handler = createBookingHandler({
      config: {
        env: 'dev',
        allowedOrigins: ['https://app.saathi.in'],
        enableBedrockHindiParser: false,
        bedrockModelId: 'anthropic.claude-3-haiku-20240307-v1:0',
      },
      repo,
      rateLimiter,
      locationService,
      nowIso: () => '2026-12-18T10:00:00.000Z',
      resolveCallerUser: (ev) => {
        const sub = ev.headers['x-test-user'] ?? callerUserId;
        const lang = ev.headers['accept-language']?.startsWith('hi') ? 'hi' : 'en';
        return { userId: sub, lang };
      },
    });

    return { handler, repo };
  }

  it('runs end-to-end elder -> estimate -> create DRAFT -> request SEARCHING and writes audit log', async () => {
    const { handler, repo } = await setup('family-user-1');

    // 1. Add elder "Maa"
    const elderRes = await handler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/elders',
        body: JSON.stringify({
          displayName: 'Maa',
          age: 72,
          preferredLanguage: 'hi',
        }),
      }),
    );
    expect(elderRes.statusCode).toBe(201);
    const elder = JSON.parse(elderRes.body).elder;
    expect(elder.displayName).toBe('Maa');

    // 2. Get estimate (does NOT save)
    const estRes = await handler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/bookings/estimate',
        body: JSON.stringify({ serviceType: 'hospital', durationMinutes: 121 }),
      }),
    );
    expect(estRes.statusCode).toBe(200);
    const estimate = JSON.parse(estRes.body).estimate;
    expect(estimate.totalPaise).toBe(26000);
    expect(repo.bookings.size).toBe(0);

    // 3. Create DRAFT booking
    const createRes = await handler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/bookings',
        body: JSON.stringify({
          forWhom: 'elder',
          elderId: elder.elderId,
          serviceType: 'hospital',
          pickup: { text: 'Kankarbagh, Patna', lat: 25.5941, lng: 85.1376 },
          destination: { text: 'PMCH Hospital, Patna', lat: 25.6209, lng: 85.1617 },
          scheduledMode: 'scheduled',
          scheduledForIso: '2026-12-19T04:30:00.000Z',
          reasonForVisit: 'check_up',
          paymentMethod: 'upi',
        }),
      }),
    );
    expect(createRes.statusCode).toBe(201);
    const draft = JSON.parse(createRes.body).booking;
    expect(draft.status).toBe('DRAFT');
    expect(draft.pickup.geohash).toHaveLength(7);
    expect(draft.destination.geohash).toHaveLength(7);
    expect(draft.elderName).toBe('Maa');

    // 4. Request helper (DRAFT -> SEARCHING)
    const reqRes = await handler(
      makeEvent({
        httpMethod: 'POST',
        path: `/api/bookings/${draft.id}/request`,
      }),
    );
    expect(reqRes.statusCode).toBe(200);
    const searching = JSON.parse(reqRes.body);
    expect(searching.booking.status).toBe('SEARCHING');
    expect(searching.booking.version).toBe(2);
    expect(searching.dispatchStatus).toBe('SEARCHING_STUB_RECORDED');

    // Audit log recorded elder + create + request
    expect(repo.auditLogs.map((l) => l.action)).toEqual([
      'ELDER_CREATED',
      'BOOKING_CREATED_DRAFT',
      'BOOKING_REQUESTED_SEARCHING',
    ]);
  });

  it('blocks another user from reading or cancelling someone else booking (ownership check)', async () => {
    const { handler } = await setup('owner-1');

    const createRes = await handler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/bookings',
        headers: { 'x-test-user': 'owner-1' },
        body: JSON.stringify({
          forWhom: 'self',
          serviceType: 'errand',
          pickup: { text: 'Kankarbagh, Patna', lat: 25.5941, lng: 85.1376 },
          scheduledMode: 'now',
          paymentMethod: 'cash',
        }),
      }),
    );
    const id = JSON.parse(createRes.body).booking.id;

    const getOther = await handler(
      makeEvent({
        httpMethod: 'GET',
        path: `/api/bookings/${id}`,
        headers: { 'x-test-user': 'intruder-2' },
      }),
    );
    expect(getOther.statusCode).toBe(403);

    const cancelOther = await handler(
      makeEvent({
        httpMethod: 'POST',
        path: `/api/bookings/${id}/cancel`,
        headers: { 'x-test-user': 'intruder-2' },
        body: JSON.stringify({ reason: 'hack' }),
      }),
    );
    expect(cancelOther.statusCode).toBe(403);
  });

  it('rejects forbidden state transition (requesting after cancel) with 409', async () => {
    const { handler } = await setup('user-1');
    const createRes = await handler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/bookings',
        body: JSON.stringify({
          forWhom: 'self',
          serviceType: 'errand',
          pickup: { text: 'Boring Road, Patna', lat: 25.6152, lng: 85.1189 },
          scheduledMode: 'now',
          paymentMethod: 'cash',
        }),
      }),
    );
    const id = JSON.parse(createRes.body).booking.id;

    const cancelRes = await handler(
      makeEvent({ httpMethod: 'POST', path: `/api/bookings/${id}/cancel`, body: '{}' }),
    );
    expect(cancelRes.statusCode).toBe(200);
    expect(JSON.parse(cancelRes.body).booking.status).toBe('CANCELLED');

    const reqAfterCancel = await handler(
      makeEvent({ httpMethod: 'POST', path: `/api/bookings/${id}/request` }),
    );
    expect(reqAfterCancel.statusCode).toBe(409);
  });

  it('caches location autocomplete suggestions and returns geohashes', async () => {
    const { handler } = await setup('user-1');
    const r1 = await handler(
      makeEvent({
        httpMethod: 'GET',
        path: '/api/location/suggest',
        queryStringParameters: { q: 'PMCH' },
      }),
    );
    expect(r1.statusCode).toBe(200);
    const body1 = JSON.parse(r1.body);
    expect(body1.suggestions[0].geohash).toHaveLength(7);

    const r2 = await handler(
      makeEvent({
        httpMethod: 'GET',
        path: '/api/location/suggest',
        queryStringParameters: { q: 'PMCH' },
      }),
    );
    expect(JSON.parse(r2.body).suggestions[0].source).toBe('cache');
  });

  it('reverse-geocodes coordinates to readable address, computes geohash, and caches repeated lookups', async () => {
    const { handler } = await setup('user-1');

    const r1 = await handler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/location/reverse',
        body: JSON.stringify({ lat: 25.5941, lng: 85.1376 }),
      }),
    );
    expect(r1.statusCode).toBe(200);
    const body1 = JSON.parse(r1.body);
    expect(body1.location.text).toContain('Kankarbagh');
    expect(body1.location.geohash).toBe('tus9977');

    const r2 = await handler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/location/reverse',
        body: JSON.stringify({ lat: 25.5941, lng: 85.1376 }),
      }),
    );
    expect(r2.statusCode).toBe(200);
    expect(JSON.parse(r2.body).location.source).toBe('cache');
  });

  it('returns 404 for Bedrock Hindi parser when feature flag is disabled', async () => {
    const { handler } = await setup('user-1');
    const res = await handler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/bookings/parse-hindi',
        body: JSON.stringify({ text: 'कल सुबह अस्पताल जाना है' }),
      }),
    );
    expect(res.statusCode).toBe(404);
    expect(JSON.parse(res.body).errorCode).toBe('FEATURE_DISABLED');
  });
});
