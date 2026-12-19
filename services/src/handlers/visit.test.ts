import { createHmac } from 'node:crypto';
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
import { InMemoryOtpRepository, OtpService } from '@saathi/shared/otp';
import { InMemoryDispatchStore } from '../lib/dispatchStore.js';
import { RazorpayTestPaymentProvider } from '../lib/paymentProvider.js';
import { DynamoRateLimiter, type RateLimitDocClient } from '../lib/rateLimiter.js';
import { InMemoryRealtimePublisher } from '../lib/realtimePublisher.js';
import { InMemorySaathiRepository } from '../lib/saathiRepository.js';
import { InMemoryVisitStore } from '../lib/visitStore.js';
import { createVisitHandler } from './visit.js';

class MockRateDb implements RateLimitDocClient {
  private rows = new Map<string, Record<string, unknown>>();
  async send(command: GetCommand | UpdateCommand) {
    if (command instanceof GetCommand) return { Item: this.rows.get(String(command.input.Key?.pk)) };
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

describe('Part 4 Visit Lifecycle, Door OTP, Bills, Payment, Receipt & Security', () => {
  const webhookSecret = 'rzp-test-webhook-secret-32-chars!!';

  async function setup() {
    let currentMs = Date.parse('2026-12-18T10:00:00.000Z');
    const repo = new InMemorySaathiRepository();
    await repo.savePricingConfig(INDIA_DEFAULT_PRICING_CONFIG);
    const dispatchStore = new InMemoryDispatchStore(repo);
    const visitStore = new InMemoryVisitStore();
    const rateLimiter = new DynamoRateLimiter(new MockRateDb(), 'rate', () =>
      Math.floor(currentMs / 1000),
    );
    const publisher = new InMemoryRealtimePublisher();
    const otpService = new OtpService(
      new InMemoryOtpRepository(),
      () => 'otp-secret-min-32-characters-long!!',
      () => currentMs,
    );
    const paymentProvider = new RazorpayTestPaymentProvider(async () => ({
      keyId: 'rzp_test_12345',
      keySecret: 'rzp_secret',
      webhookSecret,
    }));

    const vol: VolunteerExtendedRecord = {
      volunteerId: 'vol-assigned-1',
      userId: 'user-vol-1',
      name: 'Ramesh Yadav',
      phoneNumber: '+919876543210',
      phoneMasked: '+91-XXXXX-43210',
      isAdultConfirmed: true,
      status: 'verified',
      servicesOffered: ['hospital'],
      languages: ['hi', 'en'],
      vehicle: 'bike',
      availabilityHours: '08:00-20:00',
      locationConsentGiven: true,
      guidanceAcknowledgedAtIso: '2026-12-18T09:00:00Z',
      online: true,
      lastSeenIso: '2026-12-18T10:00:00Z',
      activeBookingId: 'bk-visit-1',
      rating: 4.8,
      completedVisits: 5,
      stats: {
        acceptedCount: 5,
        declinedCount: 0,
        ignoredCount: 0,
        cancelledAfterAcceptCount: 0,
        blockedUntilIso: null,
        flaggedForAdmin: false,
      },
      createdAtIso: '2026-12-18T09:00:00Z',
      updatedAtIso: '2026-12-18T10:00:00Z',
    };
    await dispatchStore.saveVolunteerExt(vol);

    const otherVol: VolunteerExtendedRecord = {
      ...vol,
      volunteerId: 'vol-other-2',
      userId: 'user-vol-2',
      name: 'Other Vol',
      phoneNumber: '+919876500002',
      activeBookingId: null,
    };
    await dispatchStore.saveVolunteerExt(otherVol);

    const booking: BookingRecord = {
      id: 'bk-visit-1',
      createdBy: 'user-client-1',
      forWhom: 'elder',
      elderId: 'elder-maa',
      elderName: 'Maa',
      serviceType: 'hospital',
      pickup: { text: 'Kankarbagh, Patna', lat: 25.59, lng: 85.13, geohash: 'tus9977' },
      destination: { text: 'PMCH Hospital', lat: 25.62, lng: 85.16, geohash: 'tus9cbh' },
      scheduledMode: 'now',
      status: 'ACCEPTED',
      priceEstimate: calculatePriceEstimate(INDIA_DEFAULT_PRICING_CONFIG, {
        serviceType: 'hospital',
        durationMinutes: 120,
      }),
      currency: 'INR',
      paymentMethod: 'upi',
      assignedVolunteerId: 'vol-assigned-1',
      version: 3,
      createdAtIso: '2026-12-18T09:50:00Z',
      updatedAtIso: '2026-12-18T09:55:00Z',
    };
    await repo.createBooking(booking);

    const handler = createVisitHandler({
      allowedOrigins: ['https://app.saathi.in'],
      repo,
      dispatchStore,
      visitStore,
      otpService,
      rateLimiter,
      publisher,
      paymentProvider,
      bedrockConfig: { enabled: false, modelId: 'anthropic.claude-3-haiku-20240307-v1:0' },
      nowMs: () => currentMs,
      resolveCallerUser: (ev) => ({
        userId: ev.headers['x-test-user'] ?? 'user-client-1',
        lang: 'en',
      }),
    });

    return {
      handler,
      visitStore,
      publisher,
      advanceMs: (ms: number) => {
        currentMs += ms;
      },
    };
  }

  it('INTEGRATION (UPI TEST MODE): ARRIVED -> door OTP -> IN_PROGRESS -> bill + photo -> COMPLETED -> UPI order + webhook -> PDF receipt + Bedrock fallback summary', async () => {
    const { handler, visitStore, advanceMs } = await setup();

    // 1. Assigned volunteer moves ACCEPTED -> ON_THE_WAY -> ARRIVED
    const otw = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/visit-status',
        headers: { 'x-test-user': 'user-vol-1' },
        body: JSON.stringify({ toStatus: 'ON_THE_WAY' }),
      }),
    );
    expect(otw.statusCode).toBe(200);

    const arr = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/visit-status',
        headers: { 'x-test-user': 'user-vol-1' },
        body: JSON.stringify({ toStatus: 'ARRIVED' }),
      }),
    );
    expect(arr.statusCode).toBe(200);

    // 2. Elder confirms helper ("Yes, this is them") -> generates 4-digit OTP
    const confirmRes = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/door-confirm',
        headers: { 'x-test-user': 'user-client-1' },
        body: JSON.stringify({ confirmed: true }),
      }),
    );
    expect(confirmRes.statusCode).toBe(200);
    const otpCode = JSON.parse(confirmRes.body).code as string;
    expect(otpCode).toMatch(/^\d{4}$/);

    // Wrong OTP attempt shows remaining attempts
    const wrongOtp = otpCode === '0000' ? '9999' : '0000';
    const badAttempt = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/door-verify-otp',
        headers: { 'x-test-user': 'user-vol-1' },
        body: JSON.stringify({ code: wrongOtp }),
      }),
    );
    expect(badAttempt.statusCode).toBe(401);
    expect(JSON.parse(badAttempt.body).remainingAttempts).toBe(4);

    // Valid OTP moves ARRIVED -> IN_PROGRESS
    const goodAttempt = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/door-verify-otp',
        headers: { 'x-test-user': 'user-vol-1' },
        body: JSON.stringify({ code: otpCode }),
      }),
    );
    expect(goodAttempt.statusCode).toBe(200);
    expect(JSON.parse(goodAttempt.body).booking.status).toBe('IN_PROGRESS');

    // Replay of used OTP fails
    const replay = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/door-verify-otp',
        headers: { 'x-test-user': 'user-vol-1' },
        body: JSON.stringify({ code: otpCode }),
      }),
    );
    expect(replay.statusCode).toBe(409); // booking already IN_PROGRESS

    // 3. Volunteer adds a medicine bill with presigned S3 upload
    const presignRes = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/bills/presign',
        headers: { 'x-test-user': 'user-vol-1' },
        body: JSON.stringify({ contentType: 'image/jpeg', sizeBytes: 120_000 }),
      }),
    );
    expect(presignRes.statusCode).toBe(200);
    const { s3Key } = JSON.parse(presignRes.body);

    const addBillRes = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/bills',
        headers: { 'x-test-user': 'user-vol-1' },
        body: JSON.stringify({
          label: 'BP Medicines',
          amountPaise: 25000,
          s3Key,
          contentType: 'image/jpeg',
          sizeBytes: 120_000,
        }),
      }),
    );
    expect(addBillRes.statusCode).toBe(201);

    // 4. Advance clock by 2h 30m (150 min -> 1 extra hr = Rs 260) & COMPLETE visit
    advanceMs(150 * 60 * 1000);
    const completeRes = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/visit-status',
        headers: { 'x-test-user': 'user-vol-1' },
        body: JSON.stringify({ toStatus: 'COMPLETED' }),
      }),
    );
    expect(completeRes.statusCode).toBe(200);

    // Receipt MUST be blocked before payment is PAID
    const earlyReceipt = await handler(
      makeEvent({
        httpMethod: 'GET',
        path: '/api/bookings/bk-visit-1/receipt',
        headers: { 'x-test-user': 'user-client-1' },
      }),
    );
    expect(earlyReceipt.statusCode).toBe(409);

    // 5. Client creates Razorpay TEST MODE UPI order (server computes Rs 260 + Rs 250 = Rs 510 = 51000p)
    const orderRes = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/pay/upi-order',
        headers: { 'x-test-user': 'user-client-1' },
      }),
    );
    expect(orderRes.statusCode).toBe(201);
    const { order } = JSON.parse(orderRes.body);
    expect(order.amountPaise).toBe(51000);
    expect(order.mode).toBe('test');

    // Invalid webhook signature is rejected
    const rawWebhook = JSON.stringify({
      id: 'evt_rzp_1',
      event: 'payment.captured',
      payload: {
        payment: {
          entity: {
            id: 'pay_test_1',
            order_id: order.orderId,
            notes: { bookingId: 'bk-visit-1' },
          },
        },
      },
    });

    const badSigRes = await handler(
      makeEvent({
        path: '/api/payments/razorpay/webhook',
        headers: { 'x-razorpay-signature': 'tampered-sig' },
        body: rawWebhook,
      }),
    );
    expect(badSigRes.statusCode).toBe(401);

    // Valid webhook signature confirms PAID, generates PDF receipt + summary
    const validSig = createHmac('sha256', webhookSecret).update(rawWebhook).digest('hex');
    const okWebhook = await handler(
      makeEvent({
        path: '/api/payments/razorpay/webhook',
        headers: { 'x-razorpay-signature': validSig },
        body: rawWebhook,
      }),
    );
    expect(okWebhook.statusCode).toBe(200);
    expect(JSON.parse(okWebhook.body).status).toBe('PAID');

    // Webhook replay is idempotent
    const dupWebhook = await handler(
      makeEvent({
        path: '/api/payments/razorpay/webhook',
        headers: { 'x-razorpay-signature': validSig },
        body: rawWebhook,
      }),
    );
    expect(JSON.parse(dupWebhook.body).idempotentDuplicate).toBe(true);

    // 6. Receipt PDF + Summary now available!
    const receiptRes = await handler(
      makeEvent({
        httpMethod: 'GET',
        path: '/api/bookings/bk-visit-1/receipt',
        headers: { 'x-test-user': 'user-client-1' },
      }),
    );
    expect(receiptRes.statusCode).toBe(200);
    const recBody = JSON.parse(receiptRes.body);
    expect(recBody.receipt.downloadUrl).toContain('data:application/pdf;base64,');
    const decodedPdf = Buffer.from(
      recBody.receipt.downloadUrl.replace('data:application/pdf;base64,', ''),
      'base64',
    ).toString('utf8');
    expect(decodedPdf.startsWith('%PDF-1.4')).toBe(true);
    expect(recBody.summaryText).toContain('Ramesh Yadav');
    expect(visitStore.notifications.length).toBeGreaterThanOrEqual(4);
  });

  it('DOOR "NO" PATH & SECURITY: tapping No blocks visit start & alerts; unassigned volunteer & other client get 403; expired presign rejected', async () => {
    const { handler, publisher, advanceMs } = await setup();

    // Unassigned volunteer cannot change status
    const unauthVol = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/visit-status',
        headers: { 'x-test-user': 'user-vol-2' },
        body: JSON.stringify({ toStatus: 'ON_THE_WAY' }),
      }),
    );
    expect(unauthVol.statusCode).toBe(403);

    // Another client cannot read bills or receipts
    const otherClient = await handler(
      makeEvent({
        httpMethod: 'GET',
        path: '/api/bookings/bk-visit-1/bills',
        headers: { 'x-test-user': 'user-client-intruder' },
      }),
    );
    expect(otherClient.statusCode).toBe(403);

    // Presigned upload URL expires after 5 minutes
    const presignRes = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/bills/presign',
        headers: { 'x-test-user': 'user-vol-1' },
        body: JSON.stringify({ contentType: 'image/png', sizeBytes: 50_000 }),
      }),
    );
    const { s3Key } = JSON.parse(presignRes.body);
    advanceMs(6 * 60 * 1000);
    const expiredAdd = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/bills',
        headers: { 'x-test-user': 'user-vol-1' },
        body: JSON.stringify({
          label: 'Late receipt',
          amountPaise: 5000,
          s3Key,
          contentType: 'image/png',
          sizeBytes: 50_000,
        }),
      }),
    );
    expect(expiredAdd.statusCode).toBe(400);
    expect(JSON.parse(expiredAdd.body).errorCode).toBe('PRESIGNED_URL_EXPIRED');

    // Move to ARRIVED and elder taps "No"
    await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/visit-status',
        headers: { 'x-test-user': 'user-vol-1' },
        body: JSON.stringify({ toStatus: 'ON_THE_WAY' }),
      }),
    );
    await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/visit-status',
        headers: { 'x-test-user': 'user-vol-1' },
        body: JSON.stringify({ toStatus: 'ARRIVED' }),
      }),
    );
    const noRes = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/door-confirm',
        headers: { 'x-test-user': 'user-client-1' },
        body: JSON.stringify({ confirmed: false, reason: 'Different person' }),
      }),
    );
    expect(JSON.parse(noRes.body).blocked).toBe(true);
    expect(publisher.adminAlerts).toHaveLength(1);
  });

  it('CASH HAPPY PATH + FAILED UPI PAYMENT RETRY PATH', async () => {
    const { handler } = await setup();

    // Fast-forward to COMPLETED
    for (const st of ['ON_THE_WAY', 'ARRIVED'] as const) {
      await handler(
        makeEvent({
          path: '/api/bookings/bk-visit-1/visit-status',
          headers: { 'x-test-user': 'user-vol-1' },
          body: JSON.stringify({ toStatus: st }),
        }),
      );
    }
    const c = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/door-confirm',
        headers: { 'x-test-user': 'user-client-1' },
        body: JSON.stringify({ confirmed: true }),
      }),
    );
    await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/door-verify-otp',
        headers: { 'x-test-user': 'user-vol-1' },
        body: JSON.stringify({ code: JSON.parse(c.body).code }),
      }),
    );
    await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/visit-status',
        headers: { 'x-test-user': 'user-vol-1' },
        body: JSON.stringify({ toStatus: 'COMPLETED' }),
      }),
    );

    // UPI payment fails via webhook, then client retries with Cash
    const orderRes = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/pay/upi-order',
        headers: { 'x-test-user': 'user-client-1' },
      }),
    );
    const { order } = JSON.parse(orderRes.body);
    const failBody = JSON.stringify({
      id: 'evt_fail_1',
      event: 'payment.failed',
      payload: { payment: { entity: { id: 'pay_f1', order_id: order.orderId, error_description: 'UPI timeout' } } },
    });
    const failSig = createHmac('sha256', webhookSecret).update(failBody).digest('hex');
    const failRes = await handler(
      makeEvent({
        path: '/api/payments/razorpay/webhook',
        headers: { 'x-razorpay-signature': failSig },
        body: failBody,
      }),
    );
    expect(JSON.parse(failRes.body).status).toBe('FAILED');

    // Retry via Cash: volunteer marks Cash received -> client confirms
    const cashVol = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/pay/cash-received',
        headers: { 'x-test-user': 'user-vol-1' },
      }),
    );
    expect(cashVol.statusCode).toBe(200);

    const cashClient = await handler(
      makeEvent({
        path: '/api/bookings/bk-visit-1/pay/cash-confirm',
        headers: { 'x-test-user': 'user-client-1' },
      }),
    );
    expect(cashClient.statusCode).toBe(200);
    expect(JSON.parse(cashClient.body).payment.status).toBe('PAID');

    // Volunteer earnings reports the cash earning
    const earnings = await handler(
      makeEvent({
        httpMethod: 'GET',
        path: '/api/volunteers/earnings',
        headers: { 'x-test-user': 'user-vol-1' },
      }),
    );
    expect(JSON.parse(earnings.body).cashTotalPaise).toBe(20000);
  });
});
