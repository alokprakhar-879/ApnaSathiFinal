import { randomBytes } from 'node:crypto';
import {
  applyVolunteerCancellationPenalty,
  DEFAULT_DISPATCH_CONFIG,
  encodeGeohash,
  geohashPrefix,
  InvalidBookingTransitionError,
  type BookingLiveStatusView,
  type BookingRecord,
  type DispatchConfig,
  type IncomingRequestCard,
  type VolunteerExtendedRecord,
  type WsEventMessage,
} from '@saathi/shared';
import type { SaathiDataRepository } from './saathiRepository.js';

export interface WsConnectionRecord {
  connectionId: string;
  userId: string;
  role: 'client' | 'family' | 'volunteer' | 'admin';
  volunteerId?: string;
  connectedAtIso: string;
  ttlEpochSec: number;
}

export interface ShareTokenRecord {
  token: string;
  bookingId: string;
  createdBy: string;
  expiresAtIso: string;
}

export type AcceptOutcome =
  | {
      status: 'ACCEPTED';
      booking: BookingRecord;
      volunteer: VolunteerExtendedRecord;
      idempotentReplay: boolean;
    }
  | { status: 'ALREADY_TAKEN'; reason: string }
  | { status: 'VOLUNTEER_BUSY'; reason: string }
  | { status: 'NOT_FOUND'; reason: string }
  | { status: 'NOT_VERIFIED'; reason: string };

export interface DispatchStore {
  // Volunteers
  saveVolunteerExt(v: VolunteerExtendedRecord): Promise<void>;
  getVolunteerById(volunteerId: string): Promise<VolunteerExtendedRecord | null>;
  getVolunteerByUserId(userId: string): Promise<VolunteerExtendedRecord | null>;
  getVolunteerByPhone(phoneNumber: string): Promise<VolunteerExtendedRecord | null>;
  listAllVolunteersExt(): Promise<VolunteerExtendedRecord[]>;
  updateVolunteerOnline(volunteerId: string, online: boolean, nowIso: string): Promise<VolunteerExtendedRecord>;
  updateVolunteerLocation(
    volunteerId: string,
    lat: number,
    lng: number,
    text: string | undefined,
    nowIso: string,
  ): Promise<VolunteerExtendedRecord>;

  // Incoming request inbox (for polling fallback & audit)
  putIncomingRequest(volunteerId: string, card: IncomingRequestCard): Promise<void>;
  removeIncomingRequest(volunteerId: string, bookingId: string): Promise<void>;
  listIncomingRequests(volunteerId: string, nowMs: number): Promise<IncomingRequestCard[]>;
  markRequestTakenForOthers(bookingId: string, acceptedVolunteerId: string): Promise<string[]>;
  recordVolunteerDecline(volunteerId: string, bookingId: string): Promise<void>;

  // Atomic First-Accept-Wins transaction
  acceptBookingFirstWins(params: {
    bookingId: string;
    volunteerId: string;
    expectedVersion?: number;
    nowIso: string;
  }): Promise<AcceptOutcome>;

  // Volunteer cancel -> anti-abuse + re-dispatch exclusion
  volunteerCancelAndRedispatch(params: {
    bookingId: string;
    volunteerId: string;
    nowMs: number;
    config?: DispatchConfig;
  }): Promise<{
    booking: BookingRecord;
    volunteer: VolunteerExtendedRecord;
    excludedVolunteerIds: string[];
  }>;

  getExcludedVolunteers(bookingId: string): Promise<string[]>;
  setSearchState(bookingId: string, roundNumber: number, radiusKm: number): Promise<void>;
  getSearchState(bookingId: string): Promise<{ roundNumber: number; radiusKm: number } | null>;

  // WebSocket connections (TTL)
  saveWsConnection(conn: WsConnectionRecord): Promise<void>;
  removeWsConnection(connectionId: string): Promise<void>;
  listConnectionsByUser(userId: string): Promise<WsConnectionRecord[]>;
  listConnectionsByVolunteer(volunteerId: string): Promise<WsConnectionRecord[]>;

  // Read-only share status links
  createShareToken(bookingId: string, createdBy: string, expiryHours?: number): Promise<ShareTokenRecord>;
  getShareToken(token: string, nowMs?: number): Promise<ShareTokenRecord | null>;
  buildLiveStatusView(bookingId: string, nowMs?: number): Promise<BookingLiveStatusView | null>;
}

/**
 * Thread-safe in-memory DispatchStore implementing exact DynamoDB conditional/transactional semantics
 * (used for unit tests, 50-volunteer race tests, and local dev server).
 */
export class InMemoryDispatchStore implements DispatchStore {
  readonly volunteers = new Map<string, VolunteerExtendedRecord>();
  readonly incomingByVol = new Map<string, Map<string, IncomingRequestCard>>();
  readonly excludedByBooking = new Map<string, Set<string>>();
  readonly searchStateByBooking = new Map<string, { roundNumber: number; radiusKm: number }>();
  readonly connections = new Map<string, WsConnectionRecord>();
  readonly shareTokens = new Map<string, ShareTokenRecord>();
  readonly eventHistory: WsEventMessage[] = [];

  constructor(private readonly saathiRepo: SaathiDataRepository) {}

  async saveVolunteerExt(v: VolunteerExtendedRecord): Promise<void> {
    this.volunteers.set(v.volunteerId, { ...v, stats: { ...v.stats } });
  }

  async getVolunteerById(volunteerId: string): Promise<VolunteerExtendedRecord | null> {
    const v = this.volunteers.get(volunteerId);
    return v ? { ...v, stats: { ...v.stats } } : null;
  }

  async getVolunteerByUserId(userId: string): Promise<VolunteerExtendedRecord | null> {
    for (const v of this.volunteers.values()) {
      if (v.userId === userId) return { ...v, stats: { ...v.stats } };
    }
    return null;
  }

  async getVolunteerByPhone(phoneNumber: string): Promise<VolunteerExtendedRecord | null> {
    for (const v of this.volunteers.values()) {
      if (v.phoneNumber === phoneNumber) return { ...v, stats: { ...v.stats } };
    }
    return null;
  }

  async listAllVolunteersExt(): Promise<VolunteerExtendedRecord[]> {
    return Array.from(this.volunteers.values()).map((v) => ({ ...v, stats: { ...v.stats } }));
  }

  async updateVolunteerOnline(
    volunteerId: string,
    online: boolean,
    nowIso: string,
  ): Promise<VolunteerExtendedRecord> {
    const v = this.volunteers.get(volunteerId);
    if (!v) throw new Error(`Volunteer not found: ${volunteerId}`);
    const updated: VolunteerExtendedRecord = {
      ...v,
      online,
      lastSeenIso: online ? nowIso : v.lastSeenIso,
      updatedAtIso: nowIso,
    };
    this.volunteers.set(volunteerId, updated);
    return { ...updated, stats: { ...updated.stats } };
  }

  async updateVolunteerLocation(
    volunteerId: string,
    lat: number,
    lng: number,
    text: string | undefined,
    nowIso: string,
  ): Promise<VolunteerExtendedRecord> {
    const v = this.volunteers.get(volunteerId);
    if (!v) throw new Error(`Volunteer not found: ${volunteerId}`);
    const geohash = encodeGeohash(lat, lng, 7);
    const updated: VolunteerExtendedRecord = {
      ...v,
      lastSeenIso: nowIso,
      lastLocation: {
        text: text ?? v.lastLocation?.text ?? `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        lat,
        lng,
        geohash,
      },
      geohashPrefix5: geohashPrefix(geohash, 5),
      updatedAtIso: nowIso,
    };
    this.volunteers.set(volunteerId, updated);
    return { ...updated, stats: { ...updated.stats } };
  }

  async putIncomingRequest(volunteerId: string, card: IncomingRequestCard): Promise<void> {
    let map = this.incomingByVol.get(volunteerId);
    if (!map) {
      map = new Map();
      this.incomingByVol.set(volunteerId, map);
    }
    map.set(card.bookingId, { ...card });
  }

  async removeIncomingRequest(volunteerId: string, bookingId: string): Promise<void> {
    const map = this.incomingByVol.get(volunteerId);
    if (map) {
      map.delete(bookingId);
    }
  }

  async listIncomingRequests(volunteerId: string, nowMs: number): Promise<IncomingRequestCard[]> {
    const map = this.incomingByVol.get(volunteerId);
    if (!map) return [];
    const active: IncomingRequestCard[] = [];
    for (const [bookingId, card] of map.entries()) {
      if (Date.parse(card.expiresAtIso) > nowMs) {
        active.push({ ...card });
      } else {
        map.delete(bookingId);
      }
    }
    return active;
  }

  async markRequestTakenForOthers(bookingId: string, acceptedVolunteerId: string): Promise<string[]> {
    const notifiedVols: string[] = [];
    for (const [volId, map] of this.incomingByVol.entries()) {
      if (map.has(bookingId)) {
        map.delete(bookingId);
        if (volId !== acceptedVolunteerId) {
          notifiedVols.push(volId);
        }
      }
    }
    return notifiedVols;
  }

  async recordVolunteerDecline(volunteerId: string, bookingId: string): Promise<void> {
    const map = this.incomingByVol.get(volunteerId);
    if (map) map.delete(bookingId);
    const v = this.volunteers.get(volunteerId);
    if (v) {
      v.stats = { ...v.stats, declinedCount: v.stats.declinedCount + 1 };
    }
  }

  /**
   * Synchronous single-turn atomic check+update mimicking DynamoDB TransactWriteItems:
   * - Booking status MUST be SEARCHING (and version matches if provided)
   * - Volunteer MUST be VERIFIED and NOT on another active job
   * - Idempotent if this exact volunteer already accepted this booking
   */
  async acceptBookingFirstWins(params: {
    bookingId: string;
    volunteerId: string;
    expectedVersion?: number;
    nowIso: string;
  }): Promise<AcceptOutcome> {
    const booking = await this.saathiRepo.getBookingById(params.bookingId);
    if (!booking) {
      return { status: 'NOT_FOUND', reason: 'Booking not found' };
    }

    const volunteer = this.volunteers.get(params.volunteerId);
    if (!volunteer) {
      return { status: 'NOT_FOUND', reason: 'Volunteer not found' };
    }
    if (volunteer.status !== 'verified') {
      return { status: 'NOT_VERIFIED', reason: 'Volunteer is not verified yet' };
    }

    // Idempotent retry: same volunteer already accepted this booking
    if (booking.status === 'ACCEPTED' && booking.assignedVolunteerId === params.volunteerId) {
      return { status: 'ACCEPTED', booking, volunteer: { ...volunteer, stats: { ...volunteer.stats } }, idempotentReplay: true };
    }

    if (booking.status !== 'SEARCHING') {
      return { status: 'ALREADY_TAKEN', reason: 'Already taken' };
    }
    if (params.expectedVersion !== undefined && booking.version !== params.expectedVersion) {
      return { status: 'ALREADY_TAKEN', reason: 'Already taken' };
    }
    if (volunteer.activeBookingId !== null && volunteer.activeBookingId !== params.bookingId) {
      return { status: 'VOLUNTEER_BUSY', reason: 'You already have an active job' };
    }

    // Atomic conditional transition (mirrors DynamoDB TransactWriteItems ConditionalCheckFailedException)
    let updatedBooking: BookingRecord;
    try {
      updatedBooking = await this.saathiRepo.transitionBooking({
        bookingId: booking.id,
        expectedStatus: booking.status,
        expectedVersion: booking.version,
        toStatus: 'ACCEPTED',
        nowIso: params.nowIso,
      });
    } catch (err) {
      if (err instanceof InvalidBookingTransitionError) {
        return { status: 'ALREADY_TAKEN', reason: 'Already taken' };
      }
      throw err;
    }
    updatedBooking.assignedVolunteerId = params.volunteerId;
    // Update stored record with assignedVolunteerId
    const rawMap = (this.saathiRepo as unknown as { bookings?: Map<string, BookingRecord> }).bookings;
    if (rawMap) {
      rawMap.set(updatedBooking.id, { ...updatedBooking });
    }

    const updatedVolunteer: VolunteerExtendedRecord = {
      ...volunteer,
      activeBookingId: updatedBooking.id,
      stats: { ...volunteer.stats, acceptedCount: volunteer.stats.acceptedCount + 1 },
      updatedAtIso: params.nowIso,
    };
    this.volunteers.set(params.volunteerId, updatedVolunteer);

    return {
      status: 'ACCEPTED',
      booking: updatedBooking,
      volunteer: { ...updatedVolunteer, stats: { ...updatedVolunteer.stats } },
      idempotentReplay: false,
    };
  }

  async volunteerCancelAndRedispatch(params: {
    bookingId: string;
    volunteerId: string;
    nowMs: number;
    config?: DispatchConfig;
  }): Promise<{
    booking: BookingRecord;
    volunteer: VolunteerExtendedRecord;
    excludedVolunteerIds: string[];
  }> {
    const cfg = params.config ?? DEFAULT_DISPATCH_CONFIG;
    const nowIso = new Date(params.nowMs).toISOString();
    const booking = await this.saathiRepo.getBookingById(params.bookingId);
    if (!booking) throw new Error('Booking not found');
    if (booking.assignedVolunteerId !== params.volunteerId) {
      throw new Error('Caller is not the assigned volunteer');
    }

    const volunteer = this.volunteers.get(params.volunteerId);
    if (!volunteer) throw new Error('Volunteer not found');

    // Add to excluded list so re-dispatch skips this volunteer
    let excluded = this.excludedByBooking.get(params.bookingId);
    if (!excluded) {
      excluded = new Set();
      this.excludedByBooking.set(params.bookingId, excluded);
    }
    excluded.add(params.volunteerId);

    const nextStats = applyVolunteerCancellationPenalty(volunteer.stats, params.nowMs, cfg);
    const updatedVol: VolunteerExtendedRecord = {
      ...volunteer,
      activeBookingId: null,
      online: nextStats.blockedUntilIso ? false : volunteer.online,
      stats: nextStats,
      updatedAtIso: nowIso,
    };
    this.volunteers.set(params.volunteerId, updatedVol);

    // Reset booking to SEARCHING for re-dispatch (special re-dispatch edge recorded in audit log)
    const resetBooking: BookingRecord = {
      ...booking,
      status: 'SEARCHING',
      assignedVolunteerId: undefined,
      version: booking.version + 1,
      updatedAtIso: nowIso,
    };
    const rawMap = (this.saathiRepo as unknown as { bookings?: Map<string, BookingRecord> }).bookings;
    if (rawMap) {
      rawMap.set(resetBooking.id, { ...resetBooking });
    }

    await this.saathiRepo.writeAuditLog({
      entityType: 'BOOKING',
      entityId: booking.id,
      actorId: params.volunteerId,
      action: 'BOOKING_REDISPATCHED_AFTER_VOLUNTEER_CANCEL',
      timestampIso: nowIso,
      details: {
        excludedVolunteerId: params.volunteerId,
        flaggedForAdmin: nextStats.flaggedForAdmin,
        blockedUntilIso: nextStats.blockedUntilIso,
      },
    });

    return {
      booking: resetBooking,
      volunteer: { ...updatedVol, stats: { ...updatedVol.stats } },
      excludedVolunteerIds: Array.from(excluded),
    };
  }

  async getExcludedVolunteers(bookingId: string): Promise<string[]> {
    return Array.from(this.excludedByBooking.get(bookingId) ?? []);
  }

  async setSearchState(bookingId: string, roundNumber: number, radiusKm: number): Promise<void> {
    this.searchStateByBooking.set(bookingId, { roundNumber, radiusKm });
  }

  async getSearchState(bookingId: string): Promise<{ roundNumber: number; radiusKm: number } | null> {
    return this.searchStateByBooking.get(bookingId) ?? null;
  }

  async saveWsConnection(conn: WsConnectionRecord): Promise<void> {
    this.connections.set(conn.connectionId, { ...conn });
  }

  async removeWsConnection(connectionId: string): Promise<void> {
    this.connections.delete(connectionId);
  }

  async listConnectionsByUser(userId: string): Promise<WsConnectionRecord[]> {
    const nowSec = Math.floor(Date.now() / 1000);
    return Array.from(this.connections.values()).filter(
      (c) => c.userId === userId && c.ttlEpochSec > nowSec,
    );
  }

  async listConnectionsByVolunteer(volunteerId: string): Promise<WsConnectionRecord[]> {
    const nowSec = Math.floor(Date.now() / 1000);
    return Array.from(this.connections.values()).filter(
      (c) => c.volunteerId === volunteerId && c.ttlEpochSec > nowSec,
    );
  }

  async createShareToken(
    bookingId: string,
    createdBy: string,
    expiryHours: number = DEFAULT_DISPATCH_CONFIG.shareTokenExpiryHours,
  ): Promise<ShareTokenRecord> {
    const token = randomBytes(18).toString('base64url');
    const record: ShareTokenRecord = {
      token,
      bookingId,
      createdBy,
      expiresAtIso: new Date(Date.now() + expiryHours * 3600 * 1000).toISOString(),
    };
    this.shareTokens.set(token, record);
    return record;
  }

  async getShareToken(token: string, nowMs = Date.now()): Promise<ShareTokenRecord | null> {
    const rec = this.shareTokens.get(token);
    if (!rec) return null;
    if (Date.parse(rec.expiresAtIso) <= nowMs) {
      this.shareTokens.delete(token);
      return null;
    }
    return rec;
  }

  async buildLiveStatusView(bookingId: string): Promise<BookingLiveStatusView | null> {
    const booking = await this.saathiRepo.getBookingById(bookingId);
    if (!booking) return null;
    const searchState = this.searchStateByBooking.get(bookingId);
    const vol = booking.assignedVolunteerId
      ? this.volunteers.get(booking.assignedVolunteerId)
      : undefined;

    return {
      bookingId: booking.id,
      status: booking.status,
      serviceType: booking.serviceType,
      pickupText: booking.pickup.text,
      destinationText: booking.destination?.text,
      searchRound: searchState?.roundNumber,
      searchRadiusKm: searchState?.radiusKm,
      assignedVolunteer: vol
        ? {
            volunteerId: vol.volunteerId,
            name: vol.name,
            verifiedBadge: true,
            rating: vol.rating,
            etaMinutes: 12,
            lastLocation: vol.lastLocation,
          }
        : undefined,
      estimatedTotalPaise: booking.priceEstimate.totalPaise,
      currency: 'INR',
      updatedAtIso: booking.updatedAtIso,
    };
  }
}
