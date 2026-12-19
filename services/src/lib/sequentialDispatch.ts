import {
  DEFAULT_DISPATCH_CONFIG,
  rankNearestVolunteers,
  type DispatchConfig,
  type IncomingRequestCard,
  type SequentialDispatchState,
  type WsEventMessage,
} from '@saathi/shared';
import type { DispatchStore } from './dispatchStore.js';
import {
  broadcastToUser,
  broadcastToVolunteer,
  type RealtimePublisher,
} from './realtimePublisher.js';
import type { SaathiDataRepository } from './saathiRepository.js';

export interface AdminEmailPayload {
  to: string;
  subject: string;
  body: string;
  bookingId: string;
  sentAtIso: string;
}

export interface SequentialDispatchDeps {
  repo: SaathiDataRepository;
  store: DispatchStore;
  publisher: RealtimePublisher;
  config?: DispatchConfig;
  nowMs?: () => number;
  sendAdminEmail?: (payload: AdminEmailPayload) => Promise<void>;
}

interface BookingTimers {
  adminHoldTimer?: ReturnType<typeof setTimeout>;
  volunteerOfferTimer?: ReturnType<typeof setTimeout>;
  deadlineTimer?: ReturnType<typeof setTimeout>;
}

/**
 * Orchestrates Saathi's Admin-first + Sequential Nearest-Volunteer dispatch:
 * 1. Booking enters ADMIN_HOLD and waits 10 seconds for manual Admin review/assignment.
 * 2. If Admin approves with a volunteerId, immediately assigns that volunteer.
 * 3. If 10s expires (or Admin approves without manual volunteer), algorithm ranks online verified
 *    volunteers by nearest distance and offers exclusively to the nearest untried volunteer for 5 min.
 * 4. On volunteer decline or 5-min timeout, redirects immediately to the next nearest volunteer.
 * 5. If no volunteer accepts within 20 minutes total, marks NO_VOLUNTEER_FOUND and emails admin
 *    (ankitkumar820772@gmail.com).
 */
export class SequentialDispatchOrchestrator {
  private readonly states = new Map<string, SequentialDispatchState>();
  private readonly timers = new Map<string, BookingTimers>();
  readonly sentEscalationEmails: AdminEmailPayload[] = [];

  constructor(private readonly deps: SequentialDispatchDeps) {}

  private getConfig(): DispatchConfig {
    return this.deps.config ?? DEFAULT_DISPATCH_CONFIG;
  }

  private now(): number {
    return (this.deps.nowMs ?? (() => Date.now()))();
  }

  private clearAllTimers(bookingId: string): void {
    const entry = this.timers.get(bookingId);
    if (!entry) return;
    if (entry.adminHoldTimer) clearTimeout(entry.adminHoldTimer);
    if (entry.volunteerOfferTimer) clearTimeout(entry.volunteerOfferTimer);
    if (entry.deadlineTimer) clearTimeout(entry.deadlineTimer);
    this.timers.delete(bookingId);
  }

  private clearOfferTimer(bookingId: string): void {
    const entry = this.timers.get(bookingId);
    if (!entry?.volunteerOfferTimer) return;
    clearTimeout(entry.volunteerOfferTimer);
    entry.volunteerOfferTimer = undefined;
  }

  getState(bookingId: string): SequentialDispatchState | undefined {
    return this.states.get(bookingId);
  }

  listPendingAdminBookings(): SequentialDispatchState[] {
    return Array.from(this.states.values()).filter((s) => s.stage === 'ADMIN_HOLD');
  }

  listAllStates(): SequentialDispatchState[] {
    return Array.from(this.states.values());
  }

  async startAdminHoldAndDispatch(bookingId: string): Promise<SequentialDispatchState | null> {
    const booking = await this.deps.repo.getBookingById(bookingId);
    if (!booking || booking.status !== 'SEARCHING') {
      return null;
    }

    this.clearAllTimers(bookingId);

    const cfg = this.getConfig();
    const now = this.now();
    const nowIso = new Date(now).toISOString();
    const adminHoldMs = (cfg.adminApprovalHoldSeconds ?? 10) * 1000;
    const maxDispatchMs = (cfg.maxDispatchMinutes ?? 20) * 60_000;

    const state: SequentialDispatchState = {
      bookingId,
      stage: 'ADMIN_HOLD',
      startedAtIso: nowIso,
      adminHoldEndsAtIso: new Date(now + adminHoldMs).toISOString(),
      dispatchDeadlineIso: new Date(now + maxDispatchMs).toISOString(),
      currentOfferVolunteerId: null,
      currentOfferExpiresAtIso: null,
      triedVolunteerIds: [],
      updatedAtIso: nowIso,
    };
    this.states.set(bookingId, state);

    await this.deps.repo.writeAuditLog({
      entityType: 'BOOKING',
      entityId: bookingId,
      actorId: booking.createdBy,
      action: 'BOOKING_SENT_TO_ADMIN_BLOCK',
      timestampIso: nowIso,
      details: {
        adminHoldSeconds: cfg.adminApprovalHoldSeconds ?? 10,
        maxDispatchMinutes: cfg.maxDispatchMinutes ?? 20,
      },
    });

    const bookingTimers: BookingTimers = {};
    bookingTimers.adminHoldTimer = setTimeout(() => {
      void this.onAdminHoldExpired(bookingId);
    }, adminHoldMs);
    bookingTimers.deadlineTimer = setTimeout(() => {
      void this.escalateNoVolunteerFound(bookingId);
    }, maxDispatchMs);
    this.timers.set(bookingId, bookingTimers);

    return state;
  }

  private async onAdminHoldExpired(bookingId: string): Promise<void> {
    const state = this.states.get(bookingId);
    if (!state || state.stage !== 'ADMIN_HOLD') return;
    await this.offerNextNearestVolunteer(bookingId);
  }

  async adminApprove(params: {
    bookingId: string;
    adminUserId: string;
    volunteerId?: string;
  }): Promise<
    | { ok: true; mode: 'MANUAL_ASSIGNED' | 'AUTO_DISPATCH_STARTED'; state: SequentialDispatchState }
    | { ok: false; errorCode: string; message: string }
  > {
    const booking = await this.deps.repo.getBookingById(params.bookingId);
    if (!booking) {
      return { ok: false, errorCode: 'BOOKING_NOT_FOUND', message: 'Booking not found.' };
    }
    if (booking.status !== 'SEARCHING') {
      return {
        ok: false,
        errorCode: 'INVALID_STATE',
        message: `Booking is already in status ${booking.status}.`,
      };
    }

    const nowIso = new Date(this.now()).toISOString();

    if (params.volunteerId) {
      const vol = await this.deps.store.getVolunteerById(params.volunteerId);
      if (!vol || vol.status !== 'verified') {
        return {
          ok: false,
          errorCode: 'VOLUNTEER_NOT_ELIGIBLE',
          message: 'Selected volunteer does not exist or is not verified.',
        };
      }
      if (vol.activeBookingId !== null) {
        return {
          ok: false,
          errorCode: 'VOLUNTEER_BUSY',
          message: 'Selected volunteer is already assigned to another visit.',
        };
      }

      const accepted = await this.deps.store.acceptBookingFirstWins({
        bookingId: booking.id,
        expectedVersion: booking.version,
        volunteerId: vol.volunteerId,
        nowIso,
      });
      if (accepted.status !== 'ACCEPTED') {
        return {
          ok: false,
          errorCode: accepted.status,
          message: accepted.reason,
        };
      }

      this.clearAllTimers(booking.id);
      const nextState: SequentialDispatchState = {
        ...(this.states.get(booking.id) ?? {
          bookingId: booking.id,
          startedAtIso: nowIso,
          adminHoldEndsAtIso: nowIso,
          dispatchDeadlineIso: nowIso,
          triedVolunteerIds: [],
        }),
        stage: 'ACCEPTED',
        currentOfferVolunteerId: vol.volunteerId,
        currentOfferVolunteerName: vol.name,
        currentOfferExpiresAtIso: null,
        approvedByAdminId: params.adminUserId,
        updatedAtIso: nowIso,
      };
      this.states.set(booking.id, nextState);

      await this.deps.repo.writeAuditLog({
        entityType: 'BOOKING',
        entityId: booking.id,
        actorId: params.adminUserId,
        action: 'ADMIN_MANUAL_APPROVE_ASSIGNED',
        timestampIso: nowIso,
        details: { volunteerId: vol.volunteerId },
      });

      await broadcastToUser(this.deps.store, this.deps.publisher, booking.createdBy, {
        type: 'BOOKING_ACCEPTED',
        bookingId: booking.id,
        timestampIso: nowIso,
        payload: {
          volunteerId: vol.volunteerId,
          name: vol.name,
          verifiedBadge: true,
          rating: vol.rating,
          etaMinutes: 10,
          assignedByAdmin: true,
        },
      });

      return { ok: true, mode: 'MANUAL_ASSIGNED', state: nextState };
    }

    // Admin approved without selecting a specific volunteer -> release immediately to nearest-volunteer auto-dispatch
    const entry = this.timers.get(booking.id);
    if (entry?.adminHoldTimer) {
      clearTimeout(entry.adminHoldTimer);
      entry.adminHoldTimer = undefined;
    }

    const existing = this.states.get(booking.id);
    if (existing) {
      existing.approvedByAdminId = params.adminUserId;
      existing.updatedAtIso = nowIso;
    }

    await this.deps.repo.writeAuditLog({
      entityType: 'BOOKING',
      entityId: booking.id,
      actorId: params.adminUserId,
      action: 'ADMIN_APPROVED_AUTO_DISPATCH',
      timestampIso: nowIso,
    });

    const nextState = await this.offerNextNearestVolunteer(booking.id);
    return {
      ok: true,
      mode: 'AUTO_DISPATCH_STARTED',
      state: nextState,
    };
  }

  async adminReject(params: {
    bookingId: string;
    adminUserId: string;
    reason: string;
  }): Promise<
    | { ok: true; state: SequentialDispatchState }
    | { ok: false; errorCode: string; message: string }
  > {
    const booking = await this.deps.repo.getBookingById(params.bookingId);
    if (!booking) {
      return { ok: false, errorCode: 'BOOKING_NOT_FOUND', message: 'Booking not found.' };
    }
    if (booking.status !== 'SEARCHING') {
      return {
        ok: false,
        errorCode: 'INVALID_STATE',
        message: `Cannot reject booking in status ${booking.status}.`,
      };
    }

    this.clearAllTimers(booking.id);
    const nowIso = new Date(this.now()).toISOString();
    await this.deps.repo.transitionBooking({
      bookingId: booking.id,
      expectedStatus: 'SEARCHING',
      expectedVersion: booking.version,
      toStatus: 'CANCELLED',
      nowIso,
      cancellationReason: `Admin rejected: ${params.reason}`,
    });

    const state: SequentialDispatchState = {
      ...(this.states.get(booking.id) ?? {
        bookingId: booking.id,
        startedAtIso: nowIso,
        adminHoldEndsAtIso: nowIso,
        dispatchDeadlineIso: nowIso,
        triedVolunteerIds: [],
      }),
      stage: 'CANCELLED',
      currentOfferVolunteerId: null,
      currentOfferExpiresAtIso: null,
      updatedAtIso: nowIso,
    };
    this.states.set(booking.id, state);

    await this.deps.repo.writeAuditLog({
      entityType: 'BOOKING',
      entityId: booking.id,
      actorId: params.adminUserId,
      action: 'ADMIN_BOOKING_REJECTED',
      timestampIso: nowIso,
      details: { reason: params.reason },
    });

    return { ok: true, state };
  }

  async offerNextNearestVolunteer(bookingId: string): Promise<SequentialDispatchState> {
    const cfg = this.getConfig();
    const now = this.now();
    const nowIso = new Date(now).toISOString();
    const booking = await this.deps.repo.getBookingById(bookingId);

    const existing =
      this.states.get(bookingId) ??
      ({
        bookingId,
        stage: 'OFFERING_VOLUNTEER',
        startedAtIso: nowIso,
        adminHoldEndsAtIso: nowIso,
        dispatchDeadlineIso: new Date(now + (cfg.maxDispatchMinutes ?? 20) * 60_000).toISOString(),
        currentOfferVolunteerId: null,
        currentOfferExpiresAtIso: null,
        triedVolunteerIds: [],
        updatedAtIso: nowIso,
      } satisfies SequentialDispatchState);

    if (!booking || booking.status !== 'SEARCHING') {
      this.clearAllTimers(bookingId);
      existing.stage = booking?.status === 'ACCEPTED' ? 'ACCEPTED' : 'CANCELLED';
      existing.currentOfferVolunteerId = null;
      existing.currentOfferExpiresAtIso = null;
      existing.updatedAtIso = nowIso;
      this.states.set(bookingId, existing);
      return existing;
    }

    const deadlineMs = Date.parse(existing.dispatchDeadlineIso);
    const remainingMs = deadlineMs - now;
    if (remainingMs <= 0) {
      return this.escalateNoVolunteerFound(bookingId);
    }

    this.clearOfferTimer(bookingId);

    // Dismiss previous unaccepted offer if still lingering
    if (existing.currentOfferVolunteerId) {
      await this.deps.store.removeIncomingRequest(existing.currentOfferVolunteerId, bookingId);
      const prevMsg: WsEventMessage<{ bookingId: string }> = {
        type: 'REQUEST_TAKEN',
        bookingId,
        timestampIso: nowIso,
        payload: { bookingId },
      };
      await broadcastToVolunteer(
        this.deps.store,
        this.deps.publisher,
        existing.currentOfferVolunteerId,
        prevMsg,
      );
    }

    const allVolunteers = await this.deps.store.listAllVolunteersExt();
    const dbExcluded = await this.deps.store.getExcludedVolunteers(bookingId);
    const excludedIds = Array.from(new Set([...dbExcluded, ...existing.triedVolunteerIds]));

    const ranked = rankNearestVolunteers({
      volunteers: allVolunteers,
      serviceType: booking.serviceType,
      pickupLat: booking.pickup.lat,
      pickupLng: booking.pickup.lng,
      excludedVolunteerIds: excludedIds,
      nowMs: now,
      config: cfg,
    });

    const nearest = ranked[0];
    if (!nearest) {
      // No untried eligible volunteer online right now; wait and re-check until 20-min deadline
      existing.stage = 'OFFERING_VOLUNTEER';
      existing.currentOfferVolunteerId = null;
      existing.currentOfferVolunteerName = undefined;
      existing.currentOfferDistanceKm = undefined;
      existing.currentOfferExpiresAtIso = null;
      existing.updatedAtIso = nowIso;
      this.states.set(bookingId, existing);

      const retryDelayMs = Math.min(30_000, Math.max(1000, remainingMs));
      const timers = this.timers.get(bookingId) ?? {};
      timers.volunteerOfferTimer = setTimeout(() => {
        void this.offerNextNearestVolunteer(bookingId);
      }, retryDelayMs);
      this.timers.set(bookingId, timers);
      return existing;
    }

    const perVolunteerMs = (cfg.perVolunteerWaitSeconds ?? 300) * 1000;
    const waitMs = Math.min(perVolunteerMs, remainingMs);
    const expiresAtIso = new Date(now + waitMs).toISOString();

    const card: IncomingRequestCard = {
      bookingId: booking.id,
      serviceType: booking.serviceType,
      pickupText: booking.pickup.text,
      pickupLat: booking.pickup.lat,
      pickupLng: booking.pickup.lng,
      destinationText: booking.destination?.text,
      distanceKm: nearest.distanceKm,
      etaMinutes: nearest.estimatedEtaMinutes,
      scheduledMode: booking.scheduledMode,
      scheduledForIso: booking.scheduledForIso,
      estimatedEarningPaise: booking.priceEstimate.subtotalPaise,
      currency: 'INR',
      roundNumber: existing.triedVolunteerIds.length + 1,
      radiusKm: Math.max(3, Math.ceil(nearest.distanceKm)),
      expiresAtIso,
      countdownSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
    };

    await this.deps.store.putIncomingRequest(nearest.volunteer.volunteerId, card);
    await broadcastToVolunteer(
      this.deps.store,
      this.deps.publisher,
      nearest.volunteer.volunteerId,
      {
        type: 'NEW_REQUEST',
        bookingId: booking.id,
        timestampIso: nowIso,
        payload: card,
      },
    );

    existing.stage = 'OFFERING_VOLUNTEER';
    existing.triedVolunteerIds = [...existing.triedVolunteerIds, nearest.volunteer.volunteerId];
    existing.currentOfferVolunteerId = nearest.volunteer.volunteerId;
    existing.currentOfferVolunteerName = nearest.volunteer.name;
    existing.currentOfferDistanceKm = nearest.distanceKm;
    existing.currentOfferExpiresAtIso = expiresAtIso;
    existing.updatedAtIso = nowIso;
    this.states.set(bookingId, existing);

    await this.deps.repo.writeAuditLog({
      entityType: 'BOOKING',
      entityId: bookingId,
      actorId: 'system-dispatch',
      action: 'DISPATCH_OFFERED_NEAREST_VOLUNTEER',
      timestampIso: nowIso,
      details: {
        volunteerId: nearest.volunteer.volunteerId,
        distanceKm: nearest.distanceKm,
        waitSeconds: Math.ceil(waitMs / 1000),
      },
    });

    const timers = this.timers.get(bookingId) ?? {};
    timers.volunteerOfferTimer = setTimeout(() => {
      void this.onVolunteerOfferTimeout(bookingId, nearest.volunteer.volunteerId);
    }, waitMs);
    this.timers.set(bookingId, timers);

    return existing;
  }

  private async onVolunteerOfferTimeout(bookingId: string, volunteerId: string): Promise<void> {
    const state = this.states.get(bookingId);
    if (!state || state.stage !== 'OFFERING_VOLUNTEER') return;
    if (state.currentOfferVolunteerId !== volunteerId) return;

    const vol = await this.deps.store.getVolunteerById(volunteerId);
    if (vol) {
      await this.deps.store.saveVolunteerExt({
        ...vol,
        stats: {
          ...vol.stats,
          ignoredCount: vol.stats.ignoredCount + 1,
        },
        updatedAtIso: new Date(this.now()).toISOString(),
      });
    }

    await this.offerNextNearestVolunteer(bookingId);
  }

  async handleVolunteerDecline(bookingId: string, volunteerId: string): Promise<void> {
    const state = this.states.get(bookingId);
    if (!state || state.stage !== 'OFFERING_VOLUNTEER') return;
    if (!state.triedVolunteerIds.includes(volunteerId)) {
      state.triedVolunteerIds.push(volunteerId);
    }
    if (state.currentOfferVolunteerId === volunteerId) {
      await this.offerNextNearestVolunteer(bookingId);
    }
  }

  handleVolunteerAccepted(bookingId: string, volunteerId: string): void {
    this.clearAllTimers(bookingId);
    const state = this.states.get(bookingId);
    if (state) {
      state.stage = 'ACCEPTED';
      state.currentOfferVolunteerId = volunteerId;
      state.currentOfferExpiresAtIso = null;
      state.updatedAtIso = new Date(this.now()).toISOString();
    }
  }

  async escalateNoVolunteerFound(bookingId: string): Promise<SequentialDispatchState> {
    this.clearAllTimers(bookingId);
    const cfg = this.getConfig();
    const nowIso = new Date(this.now()).toISOString();
    const booking = await this.deps.repo.getBookingById(bookingId);
    const existing =
      this.states.get(bookingId) ??
      ({
        bookingId,
        stage: 'ESCALATED_NO_VOLUNTEER',
        startedAtIso: nowIso,
        adminHoldEndsAtIso: nowIso,
        dispatchDeadlineIso: nowIso,
        currentOfferVolunteerId: null,
        currentOfferExpiresAtIso: null,
        triedVolunteerIds: [],
        updatedAtIso: nowIso,
      } satisfies SequentialDispatchState);

    if (booking && booking.status === 'SEARCHING') {
      await this.deps.repo.transitionBooking({
        bookingId: booking.id,
        expectedStatus: 'SEARCHING',
        expectedVersion: booking.version,
        toStatus: 'NO_VOLUNTEER_FOUND',
        nowIso,
      });

      await broadcastToUser(this.deps.store, this.deps.publisher, booking.createdBy, {
        type: 'NO_VOLUNTEER_FOUND',
        bookingId: booking.id,
        timestampIso: nowIso,
        payload: { bookingId: booking.id },
      });
    }

    if (existing.currentOfferVolunteerId) {
      await this.deps.store.removeIncomingRequest(existing.currentOfferVolunteerId, bookingId);
    }

    const adminEmail = cfg.adminEscalationEmail ?? 'ankitkumar820772@gmail.com';
    if (!existing.escalationEmailSentTo) {
      const emailPayload: AdminEmailPayload = {
        to: adminEmail,
        subject: `[Saathi Urgent] No volunteer accepted booking ${bookingId} within 20 minutes`,
        body: `Booking ${bookingId} (${booking?.serviceType ?? 'visit'}) at "${booking?.pickup.text ?? 'Unknown'}" received no volunteer acceptance within ${cfg.maxDispatchMinutes ?? 20} minutes. Volunteers tried: ${existing.triedVolunteerIds.join(', ') || 'none available'}. Please check the Admin API immediately.`,
        bookingId,
        sentAtIso: nowIso,
      };
      this.sentEscalationEmails.push(emailPayload);

      if (this.deps.sendAdminEmail) {
        await this.deps.sendAdminEmail(emailPayload);
      } else {
        console.warn(`[EMAIL -> ${emailPayload.to}] ${emailPayload.subject}\n${emailPayload.body}`);
      }

      await this.deps.publisher.notifyAdminNoVolunteer({
        bookingId,
        message: emailPayload.body,
      });

      await this.deps.repo.writeAuditLog({
        entityType: 'BOOKING',
        entityId: bookingId,
        actorId: 'system-dispatch',
        action: 'BOOKING_20MIN_ESCALATION_EMAIL_SENT',
        timestampIso: nowIso,
        details: { to: adminEmail, triedCount: existing.triedVolunteerIds.length },
      });

      existing.escalationEmailSentTo = adminEmail;
      existing.escalationEmailSentAtIso = nowIso;
    }

    existing.stage = 'ESCALATED_NO_VOLUNTEER';
    existing.currentOfferVolunteerId = null;
    existing.currentOfferExpiresAtIso = null;
    existing.updatedAtIso = nowIso;
    this.states.set(bookingId, existing);
    return existing;
  }

  disposeAllTimers(): void {
    for (const id of Array.from(this.timers.keys())) {
      this.clearAllTimers(id);
    }
  }
}
