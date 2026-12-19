import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  calculatePriceEstimate,
  INDIA_DEFAULT_PRICING_CONFIG,
  type BookingRecord,
  type VolunteerExtendedRecord,
} from '@saathi/shared';
import { InMemoryDispatchStore } from './dispatchStore.js';
import { InMemoryRealtimePublisher } from './realtimePublisher.js';
import { InMemorySaathiRepository } from './saathiRepository.js';
import { SequentialDispatchOrchestrator, type AdminEmailPayload } from './sequentialDispatch.js';

function makeVol(
  id: string,
  lat: number,
  lng: number,
  nowIso: string,
): VolunteerExtendedRecord {
  return {
    volunteerId: id,
    userId: `user-${id}`,
    name: `Helper ${id}`,
    phoneNumber: `+9198000000${id.slice(-2)}`,
    phoneMasked: '+91-XXXXX-00001',
    isAdultConfirmed: true,
    status: 'verified',
    servicesOffered: ['hospital'],
    languages: ['hi', 'en'],
    vehicle: 'bike',
    availabilityHours: '08:00-20:00',
    locationConsentGiven: true,
    guidanceAcknowledgedAtIso: nowIso,
    online: true,
    lastSeenIso: nowIso,
    lastLocation: { text: 'Patna', lat, lng, geohash: 'tugn0b4' },
    geohashPrefix5: 'tugn0',
    activeBookingId: null,
    rating: 4.8,
    completedVisits: 3,
    stats: {
      acceptedCount: 2,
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

function makeBooking(id: string, nowIso: string): BookingRecord {
  return {
    id,
    createdBy: 'client-1',
    forWhom: 'elder',
    elderId: 'elder-1',
    elderName: 'Maa',
    serviceType: 'hospital',
    pickup: { text: 'Kankarbagh, Patna', lat: 25.5941, lng: 85.1376, geohash: 'tugn0b4' },
    destination: { text: 'PMCH, Patna', lat: 25.6209, lng: 85.1617, geohash: 'tugn2r7' },
    scheduledMode: 'now',
    status: 'SEARCHING',
    priceEstimate: calculatePriceEstimate(INDIA_DEFAULT_PRICING_CONFIG, {
      serviceType: 'hospital',
      durationMinutes: 120,
    }),
    currency: 'INR',
    paymentMethod: 'upi',
    version: 2,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };
}

describe('SequentialDispatchOrchestrator (Admin 10s hold -> 5m nearest volunteer -> 20m email escalation)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('holds 10s for admin, offers nearest volunteer first for 5m, redirects to next nearest, and emails admin after 20m', async () => {
    vi.useFakeTimers();
    const startMs = Date.parse('2026-12-19T10:00:00.000Z');
    vi.setSystemTime(startMs);
    const startIso = new Date(startMs).toISOString();

    const repo = new InMemorySaathiRepository();
    const store = new InMemoryDispatchStore(repo);
    const publisher = new InMemoryRealtimePublisher();
    const emails: AdminEmailPayload[] = [];

    // Far (~4.3km) vs Near (~0.5km) from 25.5941, 85.1376
    await store.saveVolunteerExt(makeVol('vol-far', 25.632, 85.145, startIso));
    await store.saveVolunteerExt(makeVol('vol-near', 25.598, 85.139, startIso));
    await repo.createBooking(makeBooking('bk-seq-1', startIso));

    const orchestrator = new SequentialDispatchOrchestrator({
      repo,
      store,
      publisher,
      config: {
        rounds: [
          { roundNumber: 1, radiusKm: 3, waitSeconds: 45 },
          { roundNumber: 2, radiusKm: 5, waitSeconds: 45 },
          { roundNumber: 3, radiusKm: 8, waitSeconds: 45 },
        ],
        shortlistCap: 20,
        requestCountdownSeconds: 30,
        volunteerOfflineAfterSeconds: 900,
        maxRecentCancellationsBeforeBlock: 3,
        cancellationBlockMinutes: 60,
        scheduledLeadTimeMinutes: 30,
        noOnTheWayDeadlineMinutes: 15,
        shareTokenExpiryHours: 24,
        alertFallbackChannel: 'sns_email',
        adminApprovalHoldSeconds: 10,
        perVolunteerWaitSeconds: 300,
        maxDispatchMinutes: 20,
        adminEscalationEmail: 'ankitkumar820772@gmail.com',
      },
      nowMs: () => Date.now(),
      sendAdminEmail: async (payload) => {
        emails.push(payload);
      },
    });

    const initial = await orchestrator.startAdminHoldAndDispatch('bk-seq-1');
    expect(initial?.stage).toBe('ADMIN_HOLD');
    expect(await store.listIncomingRequests('vol-near', Date.now())).toHaveLength(0);
    expect(await store.listIncomingRequests('vol-far', Date.now())).toHaveLength(0);

    // Advance 10 seconds -> admin hold ends -> ONLY nearest volunteer (vol-near) gets the offer for 5 min
    await vi.advanceTimersByTimeAsync(10_000);

    const stateAfterHold = orchestrator.getState('bk-seq-1');
    expect(stateAfterHold?.stage).toBe('OFFERING_VOLUNTEER');
    expect(stateAfterHold?.currentOfferVolunteerId).toBe('vol-near');
    expect(await store.listIncomingRequests('vol-near', Date.now())).toHaveLength(1);
    expect(await store.listIncomingRequests('vol-far', Date.now())).toHaveLength(0);

    // Advance 5 minutes (300s) -> vol-near did not accept -> offer moves to vol-far
    await vi.advanceTimersByTimeAsync(300_000);
    const stateAfter5m = orchestrator.getState('bk-seq-1');
    expect(stateAfter5m?.currentOfferVolunteerId).toBe('vol-far');
    expect(await store.listIncomingRequests('vol-near', Date.now())).toHaveLength(0);
    expect(await store.listIncomingRequests('vol-far', Date.now())).toHaveLength(1);

    // Advance remaining ~15 minutes to hit 20-minute deadline -> NO_VOLUNTEER_FOUND & email sent
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    const finalBooking = await repo.getBookingById('bk-seq-1');
    expect(finalBooking?.status).toBe('NO_VOLUNTEER_FOUND');
    expect(emails).toHaveLength(1);
    expect(emails[0]!.to).toBe('ankitkumar820772@gmail.com');

    orchestrator.disposeAllTimers();
  });

  it('allows manual admin approval inside 10s hold to immediately assign selected volunteer', async () => {
    vi.useFakeTimers();
    const startMs = Date.parse('2026-12-19T10:00:00.000Z');
    vi.setSystemTime(startMs);
    const startIso = new Date(startMs).toISOString();

    const repo = new InMemorySaathiRepository();
    const store = new InMemoryDispatchStore(repo);
    const publisher = new InMemoryRealtimePublisher();
    await store.saveVolunteerExt(makeVol('vol-admin-pick', 25.601, 85.14, startIso));
    await repo.createBooking(makeBooking('bk-seq-2', startIso));

    const orchestrator = new SequentialDispatchOrchestrator({
      repo,
      store,
      publisher,
      nowMs: () => Date.now(),
    });

    await orchestrator.startAdminHoldAndDispatch('bk-seq-2');
    const approval = await orchestrator.adminApprove({
      bookingId: 'bk-seq-2',
      adminUserId: 'admin-1',
      volunteerId: 'vol-admin-pick',
    });
    expect(approval.ok).toBe(true);
    if (approval.ok) {
      expect(approval.mode).toBe('MANUAL_ASSIGNED');
      expect(approval.state.stage).toBe('ACCEPTED');
    }

    const updated = await repo.getBookingById('bk-seq-2');
    expect(updated?.status).toBe('ACCEPTED');
    expect(updated?.assignedVolunteerId).toBe('vol-admin-pick');

    orchestrator.disposeAllTimers();
  });
});
