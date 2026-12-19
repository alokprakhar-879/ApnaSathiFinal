import type { BookingServiceType, BookingStatus, GeoPoint } from './domain.js';

export type VehicleType = 'bike' | 'car' | 'none';

export type WsEventType =
  | 'NEW_REQUEST'
  | 'REQUEST_TAKEN'
  | 'BOOKING_ACCEPTED'
  | 'VOLUNTEER_LOCATION'
  | 'STATUS_CHANGED'
  | 'NO_VOLUNTEER_FOUND';

export interface WsEventMessage<T = unknown> {
  type: WsEventType;
  bookingId: string;
  timestampIso: string;
  payload: T;
}

export interface DispatchRoundConfig {
  roundNumber: number;
  radiusKm: number;
  waitSeconds: number;
}

export interface DispatchConfig {
  rounds: DispatchRoundConfig[];
  shortlistCap: number;
  requestCountdownSeconds: number;
  volunteerOfflineAfterSeconds: number;
  maxRecentCancellationsBeforeBlock: number;
  cancellationBlockMinutes: number;
  scheduledLeadTimeMinutes: number;
  noOnTheWayDeadlineMinutes: number;
  shareTokenExpiryHours: number;
  alertFallbackChannel: 'sns_sms' | 'sns_email' | 'none';
  adminApprovalHoldSeconds?: number;
  perVolunteerWaitSeconds?: number;
  maxDispatchMinutes?: number;
  adminEscalationEmail?: string;
}

export type SequentialDispatchStage =
  | 'ADMIN_HOLD'
  | 'OFFERING_VOLUNTEER'
  | 'ACCEPTED'
  | 'ESCALATED_NO_VOLUNTEER'
  | 'CANCELLED';

export interface SequentialDispatchState {
  bookingId: string;
  stage: SequentialDispatchStage;
  startedAtIso: string;
  adminHoldEndsAtIso: string;
  dispatchDeadlineIso: string;
  currentOfferVolunteerId: string | null;
  currentOfferVolunteerName?: string;
  currentOfferDistanceKm?: number;
  currentOfferExpiresAtIso: string | null;
  triedVolunteerIds: string[];
  approvedByAdminId?: string;
  escalationEmailSentTo?: string;
  escalationEmailSentAtIso?: string;
  updatedAtIso: string;
}

export interface VolunteerAntiAbuseStats {
  acceptedCount: number;
  declinedCount: number;
  ignoredCount: number;
  cancelledAfterAcceptCount: number;
  blockedUntilIso: string | null;
  flaggedForAdmin: boolean;
}

export interface VolunteerExtendedRecord {
  volunteerId: string;
  userId: string;
  name: string;
  phoneNumber: string; // Stored only in private record; never sent to clients
  phoneMasked: string;
  isAdultConfirmed: boolean;
  status: 'pending' | 'verified' | 'rejected' | 'suspended' | 'blocked';
  servicesOffered: BookingServiceType[];
  languages: Array<'en' | 'hi' | 'bho' | 'mai'>;
  vehicle: VehicleType;
  availabilityHours: string; // e.g. "08:00-20:00"
  locationConsentGiven: boolean;
  guidanceAcknowledgedAtIso: string | null;
  online: boolean;
  lastSeenIso: string | null;
  lastLocation?: GeoPoint;
  geohashPrefix5?: string;
  activeBookingId: string | null;
  rating: number;
  completedVisits: number;
  stats: VolunteerAntiAbuseStats;
  createdAtIso: string;
  updatedAtIso: string;
}

/**
 * Privacy-safe request card sent to nearby volunteers.
 * NEVER includes the client's phone number.
 */
export interface IncomingRequestCard {
  bookingId: string;
  serviceType: BookingServiceType;
  pickupText: string;
  pickupLat: number;
  pickupLng: number;
  destinationText?: string;
  distanceKm: number;
  etaMinutes: number;
  scheduledMode: 'now' | 'scheduled';
  scheduledForIso?: string;
  estimatedEarningPaise: number;
  currency: 'INR';
  roundNumber: number;
  radiusKm: number;
  expiresAtIso: string;
  countdownSeconds: number;
}

export interface AcceptedVolunteerSummary {
  volunteerId: string;
  name: string;
  verifiedBadge: true;
  rating: number;
  etaMinutes: number;
  lastLocation?: GeoPoint;
}

export interface BookingLiveStatusView {
  bookingId: string;
  status: BookingStatus;
  serviceType: BookingServiceType;
  pickupText: string;
  destinationText?: string;
  searchRound?: number;
  searchRadiusKm?: number;
  assignedVolunteer?: AcceptedVolunteerSummary;
  estimatedTotalPaise: number;
  currency: 'INR';
  updatedAtIso: string;
  expiresAtIso?: string;
}
