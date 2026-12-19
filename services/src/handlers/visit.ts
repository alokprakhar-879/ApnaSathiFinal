import { randomUUID } from 'node:crypto';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import {
  AddBillSchema,
  assertPaymentTransition,
  BillPresignSchema,
  calculateFinalVisitAmount,
  ChatMessageSchema,
  ChecklistUpdateSchema,
  DisputeBillSchema,
  DoorConfirmSchema,
  DoorOtpVerifySchema,
  formatInrFromPaise,
  INDIA_DEFAULT_PRICING_CONFIG,
  InvalidBookingTransitionError,
  RatingSchema,
  renderNotificationMessage,
  ReportProblemSchema,
  toPaise,
  VisitStatusAdvanceSchema,
  type BillItem,
  type BookingRecord,
  type ChatMessageRecord,
  type PaymentRecord,
  type PdfReceiptRecord,
  type ProblemReport,
  type VolunteerRatingRecord,
} from '@saathi/shared';
import type { OtpService } from '@saathi/shared/otp';
import type { DispatchStore } from '../lib/dispatchStore.js';
import type { PaymentProvider } from '../lib/paymentProvider.js';
import type { DynamoRateLimiter } from '../lib/rateLimiter.js';
import {
  broadcastToUser,
  broadcastToVolunteer,
  type RealtimePublisher,
} from '../lib/realtimePublisher.js';
import { generateReceiptPdfBuffer } from '../lib/receiptPdf.js';
import { jsonResponse } from '../lib/response.js';
import type { SaathiDataRepository } from '../lib/saathiRepository.js';
import type { InMemoryVisitStore } from '../lib/visitStore.js';
import { generateVisitSummary, type BedrockSummaryConfig } from '../lib/visitSummaryBedrock.js';

export interface VisitHandlerDeps {
  allowedOrigins: string[];
  repo: SaathiDataRepository;
  dispatchStore: DispatchStore;
  visitStore: InMemoryVisitStore;
  otpService: OtpService;
  rateLimiter: DynamoRateLimiter;
  publisher: RealtimePublisher;
  paymentProvider: PaymentProvider;
  bedrockConfig: BedrockSummaryConfig;
  presignUploadUrl?: (params: {
    s3Key: string;
    contentType: string;
    expiresInSeconds: number;
  }) => Promise<string>;
  uploadReceiptPdf?: (params: { s3Key: string; pdfBuffer: Buffer }) => Promise<string>;
  sendReceiptEmail?: (params: { toUserId: string; subject: string; body: string; pdfBuffer: Buffer }) => Promise<void>;
  resolveCallerUser: (event: APIGatewayProxyEvent) => { userId: string; lang: 'en' | 'hi' } | null;
  nowMs?: () => number;
}

export function createVisitHandler(deps: VisitHandlerDeps) {
  const nowMs = deps.nowMs ?? (() => Date.now());

  const emitNotification = async (params: {
    recipientUserId: string;
    lang: 'en' | 'hi';
    templateId: Parameters<typeof renderNotificationMessage>[0];
    vars: Parameters<typeof renderNotificationMessage>[2];
    nowIso: string;
  }) => {
    const rendered = renderNotificationMessage(params.templateId, params.lang, params.vars);
    deps.visitStore.notifications.push({
      id: randomUUID(),
      recipientUserId: params.recipientUserId,
      channel: 'sns',
      language: params.lang,
      subject: rendered.subject,
      body: rendered.body,
      sentAtIso: params.nowIso,
    });
  };

  const finalizeReceiptAndSummary = async (params: {
    booking: BookingRecord;
    payment: PaymentRecord;
    lang: 'en' | 'hi';
    nowIso: string;
  }): Promise<{ receipt: PdfReceiptRecord; summaryText: string }> => {
    const existingReceipt = deps.visitStore.receiptsByBooking.get(params.booking.id);
    const existingSummary = deps.visitStore.summariesByBooking.get(params.booking.id);
    if (existingReceipt && existingSummary) {
      return { receipt: existingReceipt, summaryText: existingSummary.summaryText };
    }

    const breakdown = deps.visitStore.finalBreakdowns.get(params.booking.id);
    if (!breakdown) {
      throw new Error('Final breakdown missing before receipt generation');
    }

    const bills = deps.visitStore.listBills(params.booking.id);
    const visit = deps.visitStore.getOrInitVisit(params.booking.id);
    const pdfBuffer = generateReceiptPdfBuffer({
      booking: params.booking,
      breakdown,
      bills,
      paymentMethod: params.payment.method,
      issuedAtIso: params.nowIso,
    });

    const s3Key = `receipts/${params.booking.id}/receipt-${params.payment.paymentId}.pdf`;
    const downloadUrl = deps.uploadReceiptPdf
      ? await deps.uploadReceiptPdf({ s3Key, pdfBuffer })
      : `data:application/pdf;base64,${pdfBuffer.toString('base64')}`;

    const receipt: PdfReceiptRecord = {
      receiptId: randomUUID(),
      bookingId: params.booking.id,
      s3Key,
      downloadUrl,
      totalPaise: breakdown.finalTotalPaise,
      paymentMethod: params.payment.method,
      issuedAtIso: params.nowIso,
    };
    deps.visitStore.receiptsByBooking.set(params.booking.id, receipt);

    const summary = await generateVisitSummary({
      booking: params.booking,
      breakdown,
      checklist: visit.checklist,
      bills,
      language: params.lang,
      config: deps.bedrockConfig,
      repo: deps.repo,
      nowIso: params.nowIso,
    });
    deps.visitStore.summariesByBooking.set(params.booking.id, summary);

    const rendered = renderNotificationMessage('RECEIPT_READY', params.lang, {
      bookingId: params.booking.id,
      amountFormatted: formatInrFromPaise(breakdown.finalTotalPaise, params.lang),
    });

    if (deps.sendReceiptEmail) {
      await deps.sendReceiptEmail({
        toUserId: params.booking.createdBy,
        subject: rendered.subject,
        body: `${rendered.body}\n\n${summary.summaryText}`,
        pdfBuffer,
      });
    }

    await emitNotification({
      recipientUserId: params.booking.createdBy,
      lang: params.lang,
      templateId: 'RECEIPT_READY',
      vars: { bookingId: params.booking.id },
      nowIso: params.nowIso,
    });

    return { receipt, summaryText: summary.summaryText };
  };

  return async function handleVisitEvent(
    event: APIGatewayProxyEvent,
  ): Promise<APIGatewayProxyResult> {
    const origin = event.headers.origin ?? event.headers.Origin;
    const method = event.httpMethod.toUpperCase();
    const path = event.path.replace(/^\/api/, '');
    const now = nowMs();
    const nowIso = new Date(now).toISOString();

    const respond = (statusCode: number, body: unknown, extraHeaders?: Record<string, string>) =>
      jsonResponse(statusCode, body, {
        origin,
        allowedOrigins: deps.allowedOrigins,
        extraHeaders,
      });

    // 1. Razorpay Webhook (authenticated by HMAC-SHA256 signature, NOT browser cookies)
    if (method === 'POST' && path === '/payments/razorpay/webhook') {
      const rawBody = event.body ?? '';
      const signature =
        event.headers['x-razorpay-signature'] ?? event.headers['X-Razorpay-Signature'] ?? '';
      const validSig = await deps.paymentProvider.verifyWebhookSignature(rawBody, signature);
      if (!validSig) {
        return respond(401, { errorCode: 'INVALID_SIGNATURE', message: 'Invalid webhook signature' });
      }

      const parsedEvent = deps.paymentProvider.parseWebhook(rawBody);
      if (deps.visitStore.processedWebhookEvents.has(parsedEvent.eventId)) {
        return respond(200, { ok: true, idempotentDuplicate: true });
      }

      let targetPayment: PaymentRecord | undefined;
      for (const p of deps.visitStore.paymentsByBooking.values()) {
        if (
          (parsedEvent.orderId && p.providerOrderId === parsedEvent.orderId) ||
          (parsedEvent.bookingId && p.bookingId === parsedEvent.bookingId)
        ) {
          targetPayment = p;
          break;
        }
      }

      if (!targetPayment) {
        return respond(404, { errorCode: 'PAYMENT_NOT_FOUND' });
      }

      deps.visitStore.processedWebhookEvents.add(parsedEvent.eventId);

      if (parsedEvent.eventType === 'payment.captured') {
        assertPaymentTransition(targetPayment.status, 'PAID');
        const paid: PaymentRecord = {
          ...targetPayment,
          status: 'PAID',
          providerPaymentId: parsedEvent.paymentId,
          updatedAtIso: nowIso,
        };
        deps.visitStore.paymentsByBooking.set(paid.bookingId, paid);

        const booking = await deps.repo.getBookingById(paid.bookingId);
        if (booking) {
          await finalizeReceiptAndSummary({
            booking,
            payment: paid,
            lang: 'en',
            nowIso,
          });
          await emitNotification({
            recipientUserId: booking.createdBy,
            lang: 'en',
            templateId: 'PAYMENT_RECEIVED',
            vars: {
              bookingId: booking.id,
              amountFormatted: formatInrFromPaise(paid.amountPaise, 'en'),
            },
            nowIso,
          });
        }
        await deps.repo.writeAuditLog({
          entityType: 'BOOKING',
          entityId: paid.bookingId,
          actorId: 'razorpay-webhook',
          action: 'PAYMENT_CAPTURED_WEBHOOK',
          timestampIso: nowIso,
          details: { eventId: parsedEvent.eventId, amountPaise: paid.amountPaise },
        });
        return respond(200, { ok: true, status: 'PAID' });
      }

      if (parsedEvent.eventType === 'payment.failed') {
        assertPaymentTransition(targetPayment.status, 'FAILED');
        const failed: PaymentRecord = {
          ...targetPayment,
          status: 'FAILED',
          providerPaymentId: parsedEvent.paymentId,
          failureReason: parsedEvent.failureReason,
          updatedAtIso: nowIso,
        };
        deps.visitStore.paymentsByBooking.set(failed.bookingId, failed);
        await deps.repo.writeAuditLog({
          entityType: 'BOOKING',
          entityId: failed.bookingId,
          actorId: 'razorpay-webhook',
          action: 'PAYMENT_FAILED_WEBHOOK',
          timestampIso: nowIso,
          details: { eventId: parsedEvent.eventId, reason: parsedEvent.failureReason },
        });
        return respond(200, { ok: true, status: 'FAILED' });
      }

      return respond(200, { ok: true, status: targetPayment.status });
    }

    // All remaining routes require an authenticated caller
    const caller = deps.resolveCallerUser(event);
    if (!caller) {
      return respond(401, { errorCode: 'SESSION_MISSING' });
    }

    // 2. Volunteer Earnings Screen: GET /volunteers/earnings
    if (method === 'GET' && path === '/volunteers/earnings') {
      const volunteer = await deps.dispatchStore.getVolunteerByUserId(caller.userId);
      if (!volunteer) return respond(403, { errorCode: 'VOLUNTEER_NOT_FOUND' });

      const allPayments = deps.visitStore
        .listPaymentsByVolunteer(volunteer.volunteerId)
        .filter((p) => p.status === 'PAID');

      let cashTotalPaise = 0;
      let onlineTotalPaise = 0;
      let weeklyTotalPaise = 0;
      let monthlyTotalPaise = 0;

      const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
      const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;

      for (const p of allPayments) {
        if (p.method === 'cash') cashTotalPaise += p.amountPaise;
        else onlineTotalPaise += p.amountPaise;

        const ts = Date.parse(p.updatedAtIso);
        if (ts >= sevenDaysAgo) weeklyTotalPaise += p.amountPaise;
        if (ts >= thirtyDaysAgo) monthlyTotalPaise += p.amountPaise;
      }

      return respond(200, {
        volunteerId: volunteer.volunteerId,
        cashTotalPaise,
        onlineTotalPaise,
        weeklyTotalPaise,
        monthlyTotalPaise,
        bookings: allPayments.map((p) => ({
          bookingId: p.bookingId,
          method: p.method,
          amountPaise: p.amountPaise,
          paidAtIso: p.updatedAtIso,
        })),
        payoutHistoryPlaceholder: [],
      });
    }

    // Match /bookings/{id}/...
    const match = path.match(/^\/bookings\/([^/]+)\/(.+)$/);
    if (!match) {
      return respond(404, { errorCode: 'NOT_FOUND' });
    }

    const bookingId = decodeURIComponent(match[1]!);
    const subPath = match[2]!;
    const booking = await deps.repo.getBookingById(bookingId);
    if (!booking) {
      return respond(404, { errorCode: 'BOOKING_NOT_FOUND' });
    }

    const callerVol = await deps.dispatchStore.getVolunteerByUserId(caller.userId);
    const isOwner = booking.createdBy === caller.userId;
    const isAssignedVolunteer =
      Boolean(callerVol) && booking.assignedVolunteerId === callerVol?.volunteerId;

    // Helper: strict role guard
    if (!isOwner && !isAssignedVolunteer) {
      return respond(403, { errorCode: 'FORBIDDEN' });
    }

    // A. GET /bookings/{id}/visit-details (shared safely between owner & assigned volunteer)
    if (method === 'GET' && subPath === 'visit-details') {
      const visit = deps.visitStore.getOrInitVisit(booking.id);
      const bills = deps.visitStore.listBills(booking.id);
      const breakdown = deps.visitStore.finalBreakdowns.get(booking.id) ?? null;
      const payment = deps.visitStore.paymentsByBooking.get(booking.id) ?? null;
      const receipt = deps.visitStore.receiptsByBooking.get(booking.id) ?? null;
      const summary = deps.visitStore.summariesByBooking.get(booking.id) ?? null;
      const assignedVol = booking.assignedVolunteerId
        ? await deps.dispatchStore.getVolunteerById(booking.assignedVolunteerId)
        : null;
      const otpDisplay = isOwner ? deps.visitStore.activeDoorOtpDisplay.get(booking.id) : undefined;

      return respond(200, {
        booking: {
          id: booking.id,
          status: booking.status,
          serviceType: booking.serviceType,
          pickup: booking.pickup,
          destination: booking.destination,
          paymentMethod: booking.paymentMethod,
          elderName: booking.elderName,
          version: booking.version,
        },
        assignedVolunteer: assignedVol
          ? {
              volunteerId: assignedVol.volunteerId,
              name: assignedVol.name,
              verifiedBadge: true,
              rating: assignedVol.rating,
              lastLocation: assignedVol.lastLocation,
            }
          : null,
        visit,
        bills,
        breakdown,
        payment,
        receipt,
        summary,
        doorOtpForFamily:
          otpDisplay && otpDisplay.expiresAtMs > now
            ? { code: otpDisplay.code, expiresAtMs: otpDisplay.expiresAtMs }
            : null,
      });
    }

    // B. Assigned volunteer advances status: ON_THE_WAY, ARRIVED, COMPLETED
    if (method === 'POST' && subPath === 'visit-status') {
      if (!isAssignedVolunteer || !callerVol) {
        return respond(403, { errorCode: 'FORBIDDEN_VOLUNTEER_ONLY' });
      }
      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = VisitStatusAdvanceSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      try {
        const updated = await deps.repo.transitionBooking({
          bookingId: booking.id,
          expectedStatus: booking.status,
          expectedVersion: booking.version,
          toStatus: parsed.data.toStatus,
          nowIso,
        });

        const visit = deps.visitStore.getOrInitVisit(booking.id);

        if (parsed.data.toStatus === 'COMPLETED') {
          visit.completedAtIso = nowIso;
          deps.visitStore.saveVisit(visit);

          const startMs = visit.startedAtIso ? Date.parse(visit.startedAtIso) : now - 120 * 60 * 1000;
          const actualMinutes = Math.max(15, Math.ceil((now - startMs) / 60_000));
          const pricingConfig =
            (await deps.repo.getPricingConfig('IN', 'default')) ?? INDIA_DEFAULT_PRICING_CONFIG;
          const bills = deps.visitStore.listBills(booking.id);

          const breakdown = calculateFinalVisitAmount({
            booking: updated,
            helperName: callerVol.name,
            pricingConfig,
            actualDurationMinutes: actualMinutes,
            bills,
          });
          deps.visitStore.finalBreakdowns.set(booking.id, breakdown);

          // Release volunteer activeBookingId
          await deps.dispatchStore.saveVolunteerExt({
            ...callerVol,
            activeBookingId: null,
            completedVisits: callerVol.completedVisits + 1,
            updatedAtIso: nowIso,
          });

          await emitNotification({
            recipientUserId: booking.createdBy,
            lang: caller.lang,
            templateId: 'VISIT_COMPLETED',
            vars: {
              bookingId: booking.id,
              helperName: callerVol.name,
              amountFormatted: formatInrFromPaise(breakdown.finalTotalPaise, caller.lang),
            },
            nowIso,
          });
        } else {
          deps.visitStore.saveVisit(visit);
          await emitNotification({
            recipientUserId: booking.createdBy,
            lang: caller.lang,
            templateId: parsed.data.toStatus === 'ON_THE_WAY' ? 'ON_THE_WAY' : 'ARRIVED',
            vars: { bookingId: booking.id, helperName: callerVol.name },
            nowIso,
          });
        }

        await deps.repo.writeAuditLog({
          entityType: 'BOOKING',
          entityId: booking.id,
          actorId: callerVol.volunteerId,
          action: `VISIT_STATUS_${parsed.data.toStatus}`,
          timestampIso: nowIso,
        });

        await broadcastToUser(deps.dispatchStore, deps.publisher, booking.createdBy, {
          type: 'STATUS_CHANGED',
          bookingId: booking.id,
          timestampIso: nowIso,
          payload: { status: parsed.data.toStatus },
        });

        return respond(200, { booking: updated, visit });
      } catch (err) {
        if (err instanceof InvalidBookingTransitionError) {
          return respond(409, { errorCode: 'INVALID_TRANSITION', message: err.message });
        }
        throw err;
      }
    }

    // C. Assigned volunteer updates checklist item
    if (method === 'POST' && subPath === 'checklist') {
      if (!isAssignedVolunteer || !callerVol) {
        return respond(403, { errorCode: 'FORBIDDEN_VOLUNTEER_ONLY' });
      }
      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = ChecklistUpdateSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }
      const visit = deps.visitStore.getOrInitVisit(booking.id);
      visit.checklist = visit.checklist.map((item) =>
        item.id === parsed.data.itemId
          ? { ...item, done: parsed.data.done, updatedAtIso: nowIso }
          : item,
      );
      deps.visitStore.saveVisit(visit);

      await broadcastToUser(deps.dispatchStore, deps.publisher, booking.createdBy, {
        type: 'STATUS_CHANGED',
        bookingId: booking.id,
        timestampIso: nowIso,
        payload: { checklist: visit.checklist },
      });
      return respond(200, { visit });
    }

    // D. Door handover: elder/family confirms helper ("Yes, this is them" -> issues OTP, or "No" -> blocks & alerts)
    if (method === 'POST' && subPath === 'door-confirm') {
      if (!isOwner) return respond(403, { errorCode: 'FORBIDDEN_OWNER_ONLY' });
      if (booking.status !== 'ARRIVED') {
        return respond(409, { errorCode: 'INVALID_STATE', message: 'Helper has not arrived yet' });
      }

      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = DoorConfirmSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      const visit = deps.visitStore.getOrInitVisit(booking.id);

      if (!parsed.data.confirmed) {
        visit.doorHelperConfirmed = false;
        visit.flaggedForReview = true;
        visit.flagReason = parsed.data.reason ?? 'Elder tapped No at door confirmation';
        deps.visitStore.saveVisit(visit);

        await deps.publisher.notifyAdminNoVolunteer({
          bookingId: booking.id,
          message: `ALERT: Elder rejected helper at door for booking ${booking.id}`,
        });
        await deps.repo.writeAuditLog({
          entityType: 'BOOKING',
          entityId: booking.id,
          actorId: caller.userId,
          action: 'DOOR_HELPER_REJECTED_BLOCKED',
          timestampIso: nowIso,
          details: { reason: visit.flagReason },
        });
        return respond(200, { confirmed: false, blocked: true, flaggedForReview: true });
      }

      // Reuse active booking-time OTP if already issued, else generate a fresh 4-digit OTP
      const existingDisplay = deps.visitStore.activeDoorOtpDisplay.get(booking.id);
      if (visit.doorOtpId && existingDisplay && existingDisplay.expiresAtMs > now) {
        visit.doorHelperConfirmed = true;
        deps.visitStore.saveVisit(visit);
        return respond(200, {
          confirmed: true,
          otpId: existingDisplay.otpId,
          code: existingDisplay.code,
          expiresAtMs: existingDisplay.expiresAtMs,
        });
      }

      const issued = await deps.otpService.issueOtp({
        subjectKey: `booking:${booking.id}`,
        purpose: 'door_confirmation',
        actorId: caller.userId,
      });

      visit.doorHelperConfirmed = true;
      visit.doorOtpId = issued.otpId;
      deps.visitStore.saveVisit(visit);
      deps.visitStore.activeDoorOtpDisplay.set(booking.id, {
        otpId: issued.otpId,
        code: issued.plainCode,
        expiresAtMs: issued.expiresAtMs,
      });

      return respond(200, {
        confirmed: true,
        otpId: issued.otpId,
        code: issued.plainCode,
        expiresAtMs: issued.expiresAtMs,
      });
    }

    // E. Assigned volunteer enters 4-digit OTP -> ARRIVED -> IN_PROGRESS (rate-limited + Part 1 OtpService)
    if (method === 'POST' && subPath === 'door-verify-otp') {
      if (!isAssignedVolunteer || !callerVol) {
        return respond(403, { errorCode: 'FORBIDDEN_VOLUNTEER_ONLY' });
      }
      if (booking.status !== 'ARRIVED') {
        return respond(409, { errorCode: 'INVALID_STATE' });
      }

      const limit = await deps.rateLimiter.consumeAttempt(`booking:${booking.id}:door_otp`, {
        maxAttempts: 10,
        windowSeconds: 300,
        lockSeconds: 900,
      });
      if (!limit.allowed) {
        return respond(
          429,
          { errorCode: 'RATE_LIMITED', retryAfterSeconds: limit.retryAfterSeconds },
          { 'Retry-After': String(limit.retryAfterSeconds) },
        );
      }

      const visit = deps.visitStore.getOrInitVisit(booking.id);
      if (visit.flaggedForReview || visit.doorHelperConfirmed === false) {
        return respond(403, {
          errorCode: 'VISIT_BLOCKED_AT_DOOR',
          message: 'Visit start is blocked for safety review.',
        });
      }
      if (!visit.doorOtpId) {
        return respond(409, {
          errorCode: 'OTP_NOT_GENERATED',
          message: 'Ask the elder or family to tap "Yes, this is them" first.',
        });
      }

      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = DoorOtpVerifySchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      const check = await deps.otpService.verifyOtp({
        otpId: visit.doorOtpId,
        candidateCode: parsed.data.code,
        actorId: callerVol.volunteerId,
      });

      if (!check.valid) {
        const status = check.outcome === 'LOCKED' ? 429 : 401;
        return respond(
          status,
          {
            verified: false,
            outcome: check.outcome,
            remainingAttempts: check.remainingAttempts,
            retryAfterSeconds: check.retryAfterSeconds,
          },
          check.retryAfterSeconds > 0
            ? { 'Retry-After': String(check.retryAfterSeconds) }
            : undefined,
        );
      }

      // Valid OTP -> transition ARRIVED -> IN_PROGRESS
      const updated = await deps.repo.transitionBooking({
        bookingId: booking.id,
        expectedStatus: 'ARRIVED',
        expectedVersion: booking.version,
        toStatus: 'IN_PROGRESS',
        nowIso,
      });

      visit.startedAtIso = nowIso;
      deps.visitStore.saveVisit(visit);
      deps.visitStore.activeDoorOtpDisplay.delete(booking.id);

      await emitNotification({
        recipientUserId: booking.createdBy,
        lang: caller.lang,
        templateId: 'OTP_VERIFIED_STARTED',
        vars: { bookingId: booking.id, helperName: callerVol.name },
        nowIso,
      });

      await broadcastToUser(deps.dispatchStore, deps.publisher, booking.createdBy, {
        type: 'STATUS_CHANGED',
        bookingId: booking.id,
        timestampIso: nowIso,
        payload: { status: 'IN_PROGRESS', startedAtIso: nowIso },
      });

      return respond(200, { verified: true, booking: updated, visit });
    }

    // F. Bills & Receipts (S3 presigned URL + add + dispute + view)
    if (method === 'POST' && subPath === 'bills/presign') {
      if (!isAssignedVolunteer || !callerVol) {
        return respond(403, { errorCode: 'FORBIDDEN_VOLUNTEER_ONLY' });
      }
      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = BillPresignSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }
      const ext = parsed.data.contentType === 'image/png' ? 'png' : parsed.data.contentType === 'image/webp' ? 'webp' : 'jpg';
      const s3Key = `bills/${booking.id}/${randomUUID()}.${ext}`;
      const expiresInSeconds = 300; // 5 minutes
      const expiresAtMs = now + expiresInSeconds * 1000;

      const uploadUrl = deps.presignUploadUrl
        ? await deps.presignUploadUrl({
            s3Key,
            contentType: parsed.data.contentType,
            expiresInSeconds,
          })
        : `https://saathi-dev-receipts.s3.ap-south-1.amazonaws.com/${s3Key}?X-Amz-Expires=300`;

      deps.visitStore.presignedUploads.set(s3Key, {
        bookingId: booking.id,
        contentType: parsed.data.contentType,
        sizeBytes: parsed.data.sizeBytes,
        expiresAtMs,
      });

      return respond(200, { s3Key, uploadUrl, expiresInSeconds, expiresAtMs });
    }

    if (method === 'POST' && subPath === 'bills') {
      if (!isAssignedVolunteer || !callerVol) {
        return respond(403, { errorCode: 'FORBIDDEN_VOLUNTEER_ONLY' });
      }
      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = AddBillSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      if (!parsed.data.s3Key.startsWith(`bills/${booking.id}/`)) {
        return respond(400, { errorCode: 'INVALID_S3_KEY' });
      }
      const presignMeta = deps.visitStore.presignedUploads.get(parsed.data.s3Key);
      if (presignMeta && presignMeta.expiresAtMs < now) {
        return respond(400, { errorCode: 'PRESIGNED_URL_EXPIRED' });
      }

      const bill: BillItem = {
        billId: randomUUID(),
        bookingId: booking.id,
        label: parsed.data.label,
        amountPaise: toPaise(parsed.data.amountPaise),
        s3Key: parsed.data.s3Key,
        photoPreviewUrl: parsed.data.photoPreviewUrl,
        contentType: parsed.data.contentType,
        sizeBytes: parsed.data.sizeBytes,
        addedByVolunteerId: callerVol.volunteerId,
        addedAtIso: nowIso,
        disputed: false,
      };
      deps.visitStore.addBill(bill);

      await emitNotification({
        recipientUserId: booking.createdBy,
        lang: caller.lang,
        templateId: 'BILL_ADDED',
        vars: {
          bookingId: booking.id,
          helperName: callerVol.name,
          billLabel: bill.label,
          amountFormatted: formatInrFromPaise(bill.amountPaise, caller.lang),
        },
        nowIso,
      });

      return respond(201, { bill });
    }

    if (method === 'GET' && subPath === 'bills') {
      return respond(200, { bills: deps.visitStore.listBills(booking.id) });
    }

    const disputeMatch = subPath.match(/^bills\/([^/]+)\/dispute$/);
    if (method === 'POST' && disputeMatch) {
      if (!isOwner) return respond(403, { errorCode: 'FORBIDDEN_OWNER_ONLY' });
      const billId = decodeURIComponent(disputeMatch[1]!);
      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = DisputeBillSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }
      const updated = deps.visitStore.disputeBill(booking.id, billId, parsed.data.reason);
      if (!updated) return respond(404, { errorCode: 'BILL_NOT_FOUND' });
      return respond(200, { bill: updated });
    }

    // G. Confirm final total (locks amount)
    if (method === 'POST' && subPath === 'confirm-total') {
      if (!isOwner) return respond(403, { errorCode: 'FORBIDDEN_OWNER_ONLY' });
      const existing = deps.visitStore.finalBreakdowns.get(booking.id);
      if (!existing) return respond(409, { errorCode: 'VISIT_NOT_COMPLETED' });
      const locked = { ...existing, locked: true, lockedAtIso: nowIso };
      deps.visitStore.finalBreakdowns.set(booking.id, locked);
      return respond(200, { breakdown: locked });
    }

    // H. Payments: Cash (volunteer marks received -> client confirms) & Razorpay UPI Test Mode
    if (method === 'POST' && subPath === 'pay/cash-received') {
      if (!isAssignedVolunteer || !callerVol) {
        return respond(403, { errorCode: 'FORBIDDEN_VOLUNTEER_ONLY' });
      }
      const breakdown = deps.visitStore.finalBreakdowns.get(booking.id);
      if (!breakdown) return respond(409, { errorCode: 'VISIT_NOT_COMPLETED' });

      const existing = deps.visitStore.paymentsByBooking.get(booking.id);
      const payment: PaymentRecord = existing
        ? { ...existing, cashMarkedReceivedByVolunteerAtIso: nowIso, updatedAtIso: nowIso }
        : {
            paymentId: randomUUID(),
            bookingId: booking.id,
            userId: booking.createdBy,
            volunteerId: callerVol.volunteerId,
            method: 'cash',
            provider: 'cash',
            amountPaise: breakdown.finalTotalPaise,
            currency: 'INR',
            status: 'PENDING',
            cashMarkedReceivedByVolunteerAtIso: nowIso,
            createdAtIso: nowIso,
            updatedAtIso: nowIso,
          };
      deps.visitStore.paymentsByBooking.set(booking.id, payment);
      return respond(200, { payment });
    }

    if (method === 'POST' && subPath === 'pay/cash-confirm') {
      if (!isOwner) return respond(403, { errorCode: 'FORBIDDEN_OWNER_ONLY' });
      const breakdown = deps.visitStore.finalBreakdowns.get(booking.id);
      if (!breakdown) return respond(409, { errorCode: 'VISIT_NOT_COMPLETED' });

      const existing = deps.visitStore.paymentsByBooking.get(booking.id);
      if (existing && existing.status === 'PAID') {
        const res = await finalizeReceiptAndSummary({
          booking,
          payment: existing,
          lang: caller.lang,
          nowIso,
        });
        return respond(200, { payment: existing, ...res });
      }

      if (existing) assertPaymentTransition(existing.status, 'PAID');
      const payment: PaymentRecord = {
        paymentId: existing?.paymentId ?? randomUUID(),
        bookingId: booking.id,
        userId: booking.createdBy,
        volunteerId: booking.assignedVolunteerId ?? '',
        method: 'cash',
        provider: 'cash',
        amountPaise: breakdown.finalTotalPaise,
        currency: 'INR',
        status: 'PAID',
        cashMarkedReceivedByVolunteerAtIso: existing?.cashMarkedReceivedByVolunteerAtIso ?? nowIso,
        cashConfirmedByClientAtIso: nowIso,
        createdAtIso: existing?.createdAtIso ?? nowIso,
        updatedAtIso: nowIso,
      };
      deps.visitStore.paymentsByBooking.set(booking.id, payment);
      deps.visitStore.finalBreakdowns.set(booking.id, { ...breakdown, locked: true, lockedAtIso: nowIso });

      const finalized = await finalizeReceiptAndSummary({
        booking,
        payment,
        lang: caller.lang,
        nowIso,
      });

      await emitNotification({
        recipientUserId: booking.assignedVolunteerId ?? '',
        lang: caller.lang,
        templateId: 'VOLUNTEER_PAYMENT_RECORDED',
        vars: {
          bookingId: booking.id,
          amountFormatted: formatInrFromPaise(payment.amountPaise, caller.lang),
        },
        nowIso,
      });

      return respond(200, { payment, ...finalized });
    }

    if (method === 'POST' && subPath === 'pay/upi-order') {
      if (!isOwner) return respond(403, { errorCode: 'FORBIDDEN_OWNER_ONLY' });
      const breakdown = deps.visitStore.finalBreakdowns.get(booking.id);
      if (!breakdown) return respond(409, { errorCode: 'VISIT_NOT_COMPLETED' });

      // Server calculates amountPaise; never trust browser amount
      const order = await deps.paymentProvider.createOrder({
        bookingId: booking.id,
        amountPaise: breakdown.finalTotalPaise,
        currency: 'INR',
        receiptRef: `saathi_${booking.id}`,
      });

      const payment: PaymentRecord = {
        paymentId: randomUUID(),
        bookingId: booking.id,
        userId: booking.createdBy,
        volunteerId: booking.assignedVolunteerId ?? '',
        method: 'upi',
        provider: 'razorpay_test',
        amountPaise: breakdown.finalTotalPaise,
        currency: 'INR',
        status: 'PENDING',
        providerOrderId: order.orderId,
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };
      deps.visitStore.paymentsByBooking.set(booking.id, payment);
      return respond(201, { order, payment });
    }

    // I. Receipt & Bedrock Summary (ONLY available once payment is PAID)
    if (method === 'GET' && subPath === 'receipt') {
      if (!isOwner) return respond(403, { errorCode: 'FORBIDDEN_OWNER_ONLY' });
      const payment = deps.visitStore.paymentsByBooking.get(booking.id);
      if (!payment || payment.status !== 'PAID') {
        return respond(409, {
          errorCode: 'PAYMENT_REQUIRED_FOR_RECEIPT',
          message: 'Payment must be recorded before the receipt can be issued.',
        });
      }
      const finalized = await finalizeReceiptAndSummary({
        booking,
        payment,
        lang: caller.lang,
        nowIso,
      });
      return respond(200, finalized);
    }

    // J. Trust features: Report a problem, Rating + Favourites, In-app Chat (no phone numbers)
    if (method === 'POST' && subPath === 'report') {
      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = ReportProblemSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }
      const report: ProblemReport = {
        reportId: randomUUID(),
        bookingId: booking.id,
        reporterId: caller.userId,
        reporterRole: isAssignedVolunteer ? 'volunteer' : 'client',
        category: parsed.data.category,
        description: parsed.data.description,
        photoS3Key: parsed.data.photoS3Key,
        createdAtIso: nowIso,
      };
      deps.visitStore.problemReports.push(report);
      return respond(201, { report });
    }

    if (method === 'POST' && subPath === 'rating') {
      if (!isOwner) return respond(403, { errorCode: 'FORBIDDEN_OWNER_ONLY' });
      if (!booking.assignedVolunteerId) return respond(409, { errorCode: 'NO_VOLUNTEER' });
      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = RatingSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      const rating: VolunteerRatingRecord = {
        ratingId: randomUUID(),
        bookingId: booking.id,
        volunteerId: booking.assignedVolunteerId,
        ratedByUserId: caller.userId,
        stars: parsed.data.stars,
        comment: parsed.data.comment,
        addedToFavourites: parsed.data.addToFavourites,
        createdAtIso: nowIso,
      };
      deps.visitStore.ratingsByBooking.set(booking.id, rating);

      if (parsed.data.addToFavourites) {
        let favs = deps.visitStore.favouriteVolunteersByUser.get(caller.userId);
        if (!favs) {
          favs = new Set();
          deps.visitStore.favouriteVolunteersByUser.set(caller.userId, favs);
        }
        favs.add(booking.assignedVolunteerId);
      }

      const vol = await deps.dispatchStore.getVolunteerById(booking.assignedVolunteerId);
      if (vol) {
        const nextRating = Number(((vol.rating * Math.max(1, vol.completedVisits) + parsed.data.stars) / (Math.max(1, vol.completedVisits) + 1)).toFixed(2));
        await deps.dispatchStore.saveVolunteerExt({ ...vol, rating: nextRating, updatedAtIso: nowIso });
      }

      return respond(201, { rating });
    }

    if (method === 'GET' && subPath === 'chat') {
      return respond(200, { messages: deps.visitStore.listChat(booking.id) });
    }

    if (method === 'POST' && subPath === 'chat') {
      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = ChatMessageSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }
      const msgRecord: ChatMessageRecord = {
        messageId: randomUUID(),
        bookingId: booking.id,
        senderId: caller.userId,
        senderRole: isAssignedVolunteer ? 'volunteer' : 'client',
        senderLabel: isAssignedVolunteer ? (callerVol?.name ?? 'Helper') : 'Client / Family',
        text: parsed.data.text,
        sentAtIso: nowIso,
      };
      deps.visitStore.appendChat(msgRecord);

      // Push over WebSocket to the other party
      if (isAssignedVolunteer) {
        await broadcastToUser(deps.dispatchStore, deps.publisher, booking.createdBy, {
          type: 'STATUS_CHANGED',
          bookingId: booking.id,
          timestampIso: nowIso,
          payload: { chatMessage: msgRecord },
        });
      } else if (booking.assignedVolunteerId) {
        await broadcastToVolunteer(
          deps.dispatchStore,
          deps.publisher,
          booking.assignedVolunteerId,
          {
            type: 'STATUS_CHANGED',
            bookingId: booking.id,
            timestampIso: nowIso,
            payload: { chatMessage: msgRecord },
          },
        );
      }

      return respond(201, { message: msgRecord });
    }

    return respond(404, { errorCode: 'NOT_FOUND' });
  };
}
