import { describe, expect, it } from 'vitest';
import {
  applyVolunteerCancellationPenalty,
  DEFAULT_DISPATCH_CONFIG,
  filterEligibleVolunteers,
  haversineDistanceKm,
} from './dispatchEngine.js';
import type { VolunteerExtendedRecord } from '../types/dispatch.js';

function makeVol(overrides: Partial<VolunteerExtendedRecord>): VolunteerExtendedRecord {
  const nowIso = '2026-12-18T10:00:00.000Z';
  return {
    volunteerId: 'v1',
    userId: 'u1',
    name: 'Ramesh',
    phoneNumber: '+919876543210',
    phoneMasked: '+91-XXXXX-43210',
    isAdultConfirmed: true,
    status: 'verified',
    servicesOffered: ['hospital', 'errand'],
    languages: ['hi'],
    vehicle: 'bike',
    availabilityHours: '08:00-20:00',
    locationConsentGiven: true,
    guidanceAcknowledgedAtIso: nowIso,
    online: true,
    lastSeenIso: nowIso,
    lastLocation: { text: 'Kankarbagh', lat: 25.595, lng: 85.14, geohash: 'tus9977' },
    geohashPrefix5: 'tus99',
    activeBookingId: null,
    rating: 4.8,
    completedVisits: 12,
    stats: {
      acceptedCount: 5,
      declinedCount: 1,
      ignoredCount: 0,
      cancelledAfterAcceptCount: 0,
      blockedUntilIso: null,
      flaggedForAdmin: false,
    },
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    ...overrides,
  };
}

describe('dispatchEngine', () => {
  const nowMs = Date.parse('2026-12-18T10:01:00.000Z'); // 1 min after lastSeen

  it('filters out pending, offline, stale (>2m), busy, excluded, wrong-service, and out-of-radius volunteers', () => {
    const candidates = filterEligibleVolunteers({
      serviceType: 'hospital',
      pickupLat: 25.5941,
      pickupLng: 85.1376,
      radiusKm: 3,
      preferredLanguage: 'hi',
      excludedVolunteerIds: ['v-excluded'],
      nowMs,
      volunteers: [
        makeVol({ volunteerId: 'v-good', name: 'Good' }),
        makeVol({ volunteerId: 'v-pending', status: 'pending' }),
        makeVol({ volunteerId: 'v-offline', online: false }),
        makeVol({ volunteerId: 'v-stale', lastSeenIso: '2026-12-18T09:58:00.000Z' }), // 3m old
        makeVol({ volunteerId: 'v-busy', activeBookingId: 'bk-other' }),
        makeVol({ volunteerId: 'v-excluded' }),
        makeVol({ volunteerId: 'v-wrong-svc', servicesOffered: ['errand'] }),
        makeVol({
          volunteerId: 'v-far',
          lastLocation: { text: 'Far', lat: 25.7, lng: 85.25, geohash: 'tus9zzz' },
        }),
      ],
    });

    expect(candidates.map((c) => c.volunteer.volunteerId)).toEqual(['v-good']);
  });

  it('widens radius across rounds 1 (3km) -> 2 (5km) -> 3 (8km) and caps shortlist at 20', () => {
    const farVol = makeVol({
      volunteerId: 'v-4km',
      lastLocation: { text: '4km', lat: 25.63, lng: 85.1376, geohash: 'tus9d00' },
    });
    const dist = haversineDistanceKm(25.5941, 85.1376, 25.63, 85.1376);
    expect(dist).toBeGreaterThan(3);
    expect(dist).toBeLessThan(5);

    expect(
      filterEligibleVolunteers({
        volunteers: [farVol],
        serviceType: 'hospital',
        pickupLat: 25.5941,
        pickupLng: 85.1376,
        radiusKm: 3,
        nowMs,
      }),
    ).toHaveLength(0);

    expect(
      filterEligibleVolunteers({
        volunteers: [farVol],
        serviceType: 'hospital',
        pickupLat: 25.5941,
        pickupLng: 85.1376,
        radiusKm: 5,
        nowMs,
      }),
    ).toHaveLength(1);

    // Verify shortlist cap = 20
    const many = Array.from({ length: 30 }, (_, i) =>
      makeVol({ volunteerId: `v-${i}`, userId: `u-${i}` }),
    );
    expect(
      filterEligibleVolunteers({
        volunteers: many,
        serviceType: 'hospital',
        pickupLat: 25.5941,
        pickupLng: 85.1376,
        radiusKm: 8,
        nowMs,
      }),
    ).toHaveLength(DEFAULT_DISPATCH_CONFIG.shortlistCap);
  });

  it('flags and temporarily blocks volunteers after exceeding cancellation threshold', () => {
    const s0 = makeVol({}).stats;
    const s1 = applyVolunteerCancellationPenalty(s0, nowMs);
    expect(s1.flaggedForAdmin).toBe(false);
    expect(s1.blockedUntilIso).toBeNull();

    const s2 = applyVolunteerCancellationPenalty(s1, nowMs);
    const s3 = applyVolunteerCancellationPenalty(s2, nowMs);
    expect(s3.cancelledAfterAcceptCount).toBe(3);
    expect(s3.flaggedForAdmin).toBe(true);
    expect(s3.blockedUntilIso).not.toBeNull();
  });
});
