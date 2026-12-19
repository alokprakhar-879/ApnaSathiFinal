import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { GetCommand, type UpdateCommand } from '@aws-sdk/lib-dynamodb';
import type { APIGatewayProxyEvent } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import {
  calculatePriceEstimate,
  INDIA_DEFAULT_PRICING_CONFIG,
  toPaise,
  type BookingRecord,
  type VolunteerExtendedRecord,
} from '@saathi/shared';
import { InMemoryAdminPrivacyStore } from '../lib/adminPrivacyStore.js';
import { InMemoryDispatchStore } from '../lib/dispatchStore.js';
import { DynamoRateLimiter, type RateLimitDocClient } from '../lib/rateLimiter.js';
import { InMemorySaathiRepository } from '../lib/saathiRepository.js';
import { InMemoryVisitStore } from '../lib/visitStore.js';
import { createAdminHandler } from './admin.js';
import { createPrivacyAndKycHandler } from './privacy.js';

class MockRateDb implements RateLimitDocClient {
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
    httpMethod: overrides.httpMethod ?? 'GET',
    path: overrides.path ?? '/',
    headers: { origin: 'https://app.saathi.in', ...(overrides.headers ?? {}) },
    multiValueHeaders: {},
    queryStringParameters: overrides.queryStringParameters ?? null,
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
      httpMethod: overrides.httpMethod ?? 'GET',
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

describe('Part 5 Admin Panel, Volunteer KYC, Security & DPDP/GDPR Compliance', () => {
  async function setup() {
    const repo = new InMemorySaathiRepository();
    await repo.savePricingConfig(INDIA_DEFAULT_PRICING_CONFIG);
    const dispatchStore = new InMemoryDispatchStore(repo);
    const visitStore = new InMemoryVisitStore();
    const adminStore = new InMemoryAdminPrivacyStore();
    const rateLimiter = new DynamoRateLimiter(new MockRateDb(), 'rate');
    const nowIso = '2026-12-18T12:00:00.000Z';

    const vol: VolunteerExtendedRecord = {
      volunteerId: 'vol-kyc-1',
      userId: 'user-vol-kyc',
      name: 'Kavita Devi',
      phoneNumber: '+919876543211',
      phoneMasked: '+91-XXXXX-43211',
      isAdultConfirmed: true,
      status: 'pending',
      servicesOffered: ['errand', 'hospital'],
      languages: ['hi'],
      vehicle: 'none',
      availabilityHours: '08:00-18:00',
      locationConsentGiven: true,
      guidanceAcknowledgedAtIso: nowIso,
      online: false,
      lastSeenIso: null,
      activeBookingId: null,
      rating: 5.0,
      completedVisits: 0,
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
    await dispatchStore.saveVolunteerExt(vol);

    const adminHandler = createAdminHandler({
      allowedOrigins: ['https://app.saathi.in'],
      repo,
      dispatchStore,
      visitStore,
      adminStore,
      rateLimiter,
      nowMs: () => Date.parse(nowIso),
      resolveAdminCaller: (ev) => ({
        userId: ev.headers['x-user'] ?? 'admin-1',
        groups: (ev.headers['x-groups'] ?? 'admin').split(','),
        mfaVerified: ev.headers['x-mfa'] !== 'false',
        lang: 'en',
      }),
    });

    const privacyHandler = createPrivacyAndKycHandler({
      allowedOrigins: ['https://app.saathi.in'],
      repo,
      dispatchStore,
      visitStore,
      adminStore,
      rateLimiter,
      kycConfig: {
        kycBucketName: '',
        similarityThreshold: 80,
        enableTextract: true,
        useAwsApis: false,
      },
      nowMs: () => Date.parse(nowIso),
      resolveCallerUser: (ev) => ({
        userId: ev.headers['x-user'] ?? 'user-vol-kyc',
        lang: 'en',
      }),
    });

    return { repo, dispatchStore, visitStore, adminStore, adminHandler, privacyHandler };
  }

  it('enforces Cognito admin group + MFA required on every admin route', async () => {
    const { adminHandler } = await setup();

    const nonAdmin = await adminHandler(
      makeEvent({
        path: '/api/admin/volunteers/pending',
        headers: { 'x-groups': 'client', 'x-mfa': 'true' },
      }),
    );
    expect(nonAdmin.statusCode).toBe(403);
    expect(JSON.parse(nonAdmin.body).errorCode).toBe('ADMIN_GROUP_REQUIRED');

    const noMfa = await adminHandler(
      makeEvent({
        path: '/api/admin/volunteers/pending',
        headers: { 'x-groups': 'admin', 'x-mfa': 'false' },
      }),
    );
    expect(noMfa.statusCode).toBe(403);
    expect(JSON.parse(noMfa.body).errorCode).toBe('MFA_REQUIRED');
  });

  it('handles KYC upload -> Rekognition suggestion (stays PENDING) -> audited admin view -> reject -> resubmit -> approve', async () => {
    const { repo, adminHandler, privacyHandler } = await setup();

    // 1. Volunteer presigns & submits KYC
    const presign = await privacyHandler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/volunteers/kyc/presign',
        headers: { 'x-user': 'user-vol-kyc' },
        body: JSON.stringify({ docKind: 'gov_id', contentType: 'image/jpeg', sizeBytes: 100_000 }),
      }),
    );
    expect(presign.statusCode).toBe(200);
    const idKey = JSON.parse(presign.body).s3Key as string;

    const submitRes = await privacyHandler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/volunteers/kyc/submit',
        headers: { 'x-user': 'user-vol-kyc' },
        body: JSON.stringify({
          idDocumentS3Key: idKey,
          selfieS3Key: 'kyc/vol-kyc-1/selfie-1.jpg',
          localReferenceName: 'Suresh Tiwari',
          localReferencePhone: '+919876501234',
          volunteerAgreementAccepted: true,
        }),
      }),
    );
    expect(submitRes.statusCode).toBe(200);
    const subBody = JSON.parse(submitRes.body);
    // Final decision is NEVER automatic; status stays pending
    expect(subBody.status).toBe('pending');
    expect(subBody.submission.rekognition.similarityScore).toBeGreaterThan(80);

    // 2. Admin views KYC documents -> MUST write ADMIN_VIEWED_KYC_DOCUMENTS to AuditLog
    const viewRes = await adminHandler(
      makeEvent({
        path: '/api/admin/volunteers/vol-kyc-1/docs',
        headers: { 'x-user': 'admin-anita', 'x-groups': 'admin', 'x-mfa': 'true' },
      }),
    );
    expect(viewRes.statusCode).toBe(200);
    expect(
      repo.auditLogs.some(
        (l) => l.actorId === 'admin-anita' && l.action === 'ADMIN_VIEWED_KYC_DOCUMENTS',
      ),
    ).toBe(true);

    // 3. Admin rejects with reason -> volunteer resubmits -> admin verifies
    const rejRes = await adminHandler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/admin/volunteers/vol-kyc-1/decision',
        headers: { 'x-user': 'admin-anita', 'x-groups': 'admin', 'x-mfa': 'true' },
        body: JSON.stringify({ decision: 'REJECTED', reason: 'ID corner cropped' }),
      }),
    );
    expect(JSON.parse(rejRes.body).volunteer.status).toBe('rejected');

    await privacyHandler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/volunteers/kyc/submit',
        headers: { 'x-user': 'user-vol-kyc' },
        body: JSON.stringify({
          idDocumentS3Key: idKey,
          selfieS3Key: 'kyc/vol-kyc-1/selfie-2.jpg',
          localReferenceName: 'Suresh Tiwari',
          localReferencePhone: '+919876501234',
          volunteerAgreementAccepted: true,
        }),
      }),
    );

    const appRes = await adminHandler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/admin/volunteers/vol-kyc-1/decision',
        headers: { 'x-user': 'admin-anita', 'x-groups': 'admin', 'x-mfa': 'true' },
        body: JSON.stringify({ decision: 'VERIFIED' }),
      }),
    );
    expect(JSON.parse(appRes.body).volunteer.status).toBe('verified');
  });

  it('supports Health & Needs consent + minimal sharing, DPDP export/delete, versioned pricing, and dispute refund', async () => {
    const { repo, visitStore, adminHandler, privacyHandler } = await setup();

    // Create a booking assigned to vol-kyc-1
    const booking: BookingRecord = {
      id: 'bk-adm-1',
      createdBy: 'client-elder-1',
      forWhom: 'self',
      serviceType: 'hospital',
      pickup: { text: 'Patna', lat: 25.59, lng: 85.13, geohash: 'tus9977' },
      scheduledMode: 'now',
      status: 'ACCEPTED',
      priceEstimate: calculatePriceEstimate(INDIA_DEFAULT_PRICING_CONFIG, { serviceType: 'hospital' }),
      currency: 'INR',
      paymentMethod: 'upi',
      assignedVolunteerId: 'vol-kyc-1',
      version: 2,
      createdAtIso: '2026-12-18T11:00:00Z',
      updatedAtIso: '2026-12-18T11:05:00Z',
    };
    await repo.createBooking(booking);
    visitStore.paymentsByBooking.set('bk-adm-1', {
      paymentId: 'pay-1',
      bookingId: 'bk-adm-1',
      userId: 'client-elder-1',
      volunteerId: 'vol-kyc-1',
      method: 'upi',
      provider: 'razorpay_test',
      amountPaise: toPaise(20000),
      currency: 'INR',
      status: 'PAID',
      createdAtIso: '2026-12-18T11:30:00Z',
      updatedAtIso: '2026-12-18T11:30:00Z',
    });

    // Health profile stored with consent; only minimal fields shared with assigned volunteer
    await privacyHandler(
      makeEvent({
        httpMethod: 'PUT',
        path: '/api/profile/health-needs',
        headers: { 'x-user': 'client-elder-1' },
        body: JSON.stringify({
          consentGiven: true,
          mobilityNeeds: 'Needs wheelchair at hospital',
          allergies: 'Penicillin',
          emergencyContactPhone: '+919999999999',
        }),
      }),
    );

    const sharedRes = await privacyHandler(
      makeEvent({
        httpMethod: 'GET',
        path: '/api/bookings/bk-adm-1/visit-health-needs',
        headers: { 'x-user': 'user-vol-kyc' },
      }),
    );
    const sharedBody = JSON.parse(sharedRes.body);
    expect(sharedBody.sharedNeeds.mobilityNeeds).toBe('Needs wheelchair at hospital');
    // Private emergencyContactPhone is NOT shared in visit-health-needs
    expect(sharedBody.sharedNeeds.emergencyContactPhone).toBeUndefined();

    // Admin updates pricing config (version 2) & refunds case
    const priceRes = await adminHandler(
      makeEvent({
        httpMethod: 'PUT',
        path: '/api/admin/config/pricing',
        body: JSON.stringify({
          countryCode: 'IN',
          zone: 'default',
          errandFlatPaise: 9000,
          hospitalBasePaise: 22000,
          hospitalBaseHours: 2,
          hospitalExtraHourPaise: 6000,
          fullDayFlatPaise: 65000,
          fullDayMaxHours: 8,
          commissionBasisPoints: 500,
        }),
      }),
    );
    expect(JSON.parse(priceRes.body).pricing.version).toBe(2);

    const refundRes = await adminHandler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/admin/reports/case-1/resolve',
        body: JSON.stringify({
          notes: 'Issued full refund after review',
          action: 'refund_payment',
          bookingId: 'bk-adm-1',
        }),
      }),
    );
    expect(refundRes.statusCode).toBe(200);
    expect(visitStore.paymentsByBooking.get('bk-adm-1')?.status).toBe('REFUNDED');

    // DPDP Data Export + Account Deletion
    const exportRes = await privacyHandler(
      makeEvent({
        httpMethod: 'GET',
        path: '/api/privacy/export',
        headers: { 'x-user': 'client-elder-1' },
      }),
    );
    expect(JSON.parse(exportRes.body).bookings).toHaveLength(1);

    const deleteRes = await privacyHandler(
      makeEvent({
        httpMethod: 'POST',
        path: '/api/privacy/delete-account',
        headers: { 'x-user': 'client-elder-1' },
      }),
    );
    const delBody = JSON.parse(deleteRes.body);
    expect(delBody.deleted).toBe(true);
    expect(delBody.retainedExceptions[0]).toContain('payment');
  });
});
