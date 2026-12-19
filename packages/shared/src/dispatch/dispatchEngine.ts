import type { BookingServiceType } from '../types/domain.js';
import type {
  DispatchConfig,
  VolunteerAntiAbuseStats,
  VolunteerExtendedRecord,
} from '../types/dispatch.js';

export const DEFAULT_DISPATCH_CONFIG: DispatchConfig = {
  rounds: [
    { roundNumber: 1, radiusKm: 3, waitSeconds: 45 },
    { roundNumber: 2, radiusKm: 5, waitSeconds: 45 },
    { roundNumber: 3, radiusKm: 8, waitSeconds: 45 },
  ],
  shortlistCap: 20,
  requestCountdownSeconds: 30,
  volunteerOfflineAfterSeconds: 120, // 2 minutes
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
};

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Number((2 * earthRadiusKm * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

export function isVolunteerEffectivelyOnline(
  volunteer: Pick<VolunteerExtendedRecord, 'online' | 'lastSeenIso' | 'stats'>,
  nowMs: number,
  offlineAfterSeconds: number = DEFAULT_DISPATCH_CONFIG.volunteerOfflineAfterSeconds,
): boolean {
  if (!volunteer.online || !volunteer.lastSeenIso) {
    return false;
  }
  if (volunteer.stats.blockedUntilIso) {
    const blockedUntilMs = Date.parse(volunteer.stats.blockedUntilIso);
    if (Number.isFinite(blockedUntilMs) && blockedUntilMs > nowMs) {
      return false;
    }
  }
  const lastSeenMs = Date.parse(volunteer.lastSeenIso);
  if (!Number.isFinite(lastSeenMs)) {
    return false;
  }
  return nowMs - lastSeenMs <= offlineAfterSeconds * 1000;
}

export interface EligibilityInput {
  volunteers: VolunteerExtendedRecord[];
  serviceType: BookingServiceType;
  pickupLat: number;
  pickupLng: number;
  radiusKm: number;
  preferredLanguage?: 'en' | 'hi';
  excludedVolunteerIds?: string[];
  nowMs?: number;
  config?: DispatchConfig;
}

export interface EligibleCandidate {
  volunteer: VolunteerExtendedRecord;
  distanceKm: number;
  estimatedEtaMinutes: number;
  languageMatched: boolean;
}

function collectEligibleCandidates(input: EligibilityInput): EligibleCandidate[] {
  const cfg = input.config ?? DEFAULT_DISPATCH_CONFIG;
  const nowMs = input.nowMs ?? Date.now();
  const excluded = new Set(input.excludedVolunteerIds ?? []);
  const eligible: EligibleCandidate[] = [];

  for (const v of input.volunteers) {
    if (v.status !== 'verified') continue;
    if (!isVolunteerEffectivelyOnline(v, nowMs, cfg.volunteerOfflineAfterSeconds)) continue;
    if (v.activeBookingId !== null) continue;
    if (excluded.has(v.volunteerId)) continue;
    if (!v.servicesOffered.includes(input.serviceType)) continue;
    if (!v.lastLocation) continue;

    const distanceKm = haversineDistanceKm(
      input.pickupLat,
      input.pickupLng,
      v.lastLocation.lat,
      v.lastLocation.lng,
    );
    if (distanceKm > input.radiusKm) continue;

    const languageMatched = input.preferredLanguage
      ? v.languages.includes(input.preferredLanguage)
      : true;
    const estimatedEtaMinutes = Math.max(5, Math.round(distanceKm * 4));

    eligible.push({
      volunteer: v,
      distanceKm,
      estimatedEtaMinutes,
      languageMatched,
    });
  }

  return eligible;
}

/**
 * Pure candidate eligibility filter and shortlist sorter:
 * - Must be VERIFIED, online (lastSeen <= 2 min), not anti-abuse blocked, not on another job
 * - Sorted by: language match first, then nearest distance; capped at shortlistCap (default 20)
 */
export function filterEligibleVolunteers(input: EligibilityInput): EligibleCandidate[] {
  const cfg = input.config ?? DEFAULT_DISPATCH_CONFIG;
  const eligible = collectEligibleCandidates(input);

  eligible.sort((a, b) => {
    if (a.languageMatched !== b.languageMatched) {
      return a.languageMatched ? -1 : 1;
    }
    return a.distanceKm - b.distanceKm;
  });

  return eligible.slice(0, cfg.shortlistCap);
}

/**
 * Sequential nearest-volunteer ranking:
 * Evaluates all verified, online, available eligible volunteers in the database and sorts
 * strictly by ascending Haversine distance (nearest first) from the pickup coordinates.
 */
export function rankNearestVolunteers(
  input: Omit<EligibilityInput, 'radiusKm'> & { radiusKm?: number },
): EligibleCandidate[] {
  const eligible = collectEligibleCandidates({
    ...input,
    radiusKm: input.radiusKm ?? 100,
  });

  eligible.sort((a, b) => {
    if (a.distanceKm !== b.distanceKm) {
      return a.distanceKm - b.distanceKm;
    }
    return b.volunteer.rating - a.volunteer.rating;
  });

  return eligible;
}

/**
 * Evaluates anti-abuse rules when a volunteer cancels after accepting.
 */
export function applyVolunteerCancellationPenalty(
  stats: VolunteerAntiAbuseStats,
  nowMs: number,
  config: DispatchConfig = DEFAULT_DISPATCH_CONFIG,
): VolunteerAntiAbuseStats {
  const nextCancels = stats.cancelledAfterAcceptCount + 1;
  const shouldBlock = nextCancels >= config.maxRecentCancellationsBeforeBlock;
  return {
    ...stats,
    cancelledAfterAcceptCount: nextCancels,
    flaggedForAdmin: stats.flaggedForAdmin || shouldBlock,
    blockedUntilIso: shouldBlock
      ? new Date(nowMs + config.cancellationBlockMinutes * 60 * 1000).toISOString()
      : stats.blockedUntilIso,
  };
}
