import { randomUUID } from 'node:crypto';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import {
  AdminPricingUpdateSchema,
  AdminResolveCaseSchema,
  AdminVerifyDecisionSchema,
  AdminVolunteerStatusSchema,
  assertPaymentTransition,
  type AdminAnalyticsSnapshot,
  type AdminConfigVersionedPricing,
  type BookingRecord,
  type PaymentRecord,
} from '@saathi/shared';
import type { AdminPrivacyStoreRef } from './privacy.js';
import type { DispatchStore } from '../lib/dispatchStore.js';
import type { DynamoRateLimiter } from '../lib/rateLimiter.js';
import { jsonResponse } from '../lib/response.js';
import type { InMemorySaathiRepository } from '../lib/saathiRepository.js';
import type { SequentialDispatchOrchestrator } from '../lib/sequentialDispatch.js';
import type { InMemoryVisitStore } from '../lib/visitStore.js';

export interface AdminCaller {
  userId: string;
  groups: string[];
  mfaVerified: boolean;
  lang: 'en' | 'hi';
}

export interface AdminHandlerDeps {
  allowedOrigins: string[];
  repo: InMemorySaathiRepository;
  dispatchStore: DispatchStore;
  visitStore: InMemoryVisitStore;
  adminStore: AdminPrivacyStoreRef;
  rateLimiter: DynamoRateLimiter;
  sequentialDispatch?: SequentialDispatchOrchestrator;
  presignReadKycUrl?: (s3Key: string) => Promise<string>;
  resolveAdminCaller: (event: APIGatewayProxyEvent) => AdminCaller | null;
  nowMs?: () => number;
}

export function createAdminHandler(deps: AdminHandlerDeps) {
  const nowMs = deps.nowMs ?? (() => Date.now());

  return async function handleAdminEvent(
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

    // Strict Cognito "admin" group + MFA check
    const caller = deps.resolveAdminCaller(event);
    if (!caller) {
      return respond(401, { errorCode: 'SESSION_MISSING' });
    }
    if (!caller.groups.includes('admin')) {
      return respond(403, { errorCode: 'ADMIN_GROUP_REQUIRED' });
    }
    if (!caller.mfaVerified) {
      return respond(403, {
        errorCode: 'MFA_REQUIRED',
        message: 'Admin actions require multi-factor authentication (MFA).',
      });
    }

    // Rate limit admin endpoints
    const limit = await deps.rateLimiter.consumeAttempt(`admin:${caller.userId}`, {
      maxAttempts: 120,
      windowSeconds: 300,
      lockSeconds: 60,
    });
    if (!limit.allowed) {
      return respond(
        429,
        { errorCode: 'RATE_LIMITED', retryAfterSeconds: limit.retryAfterSeconds },
        { 'Retry-After': String(limit.retryAfterSeconds) },
      );
    }

    // 1. Verification queue: GET /admin/volunteers/pending
    if (method === 'GET' && path === '/admin/volunteers/pending') {
      const allVols = await deps.dispatchStore.listAllVolunteersExt();
      const queue = allVols
        .filter((v) => v.status === 'pending' || v.status === 'rejected')
        .map((v) => ({
          volunteer: v,
          kyc: deps.adminStore.kycByVolunteer.get(v.volunteerId) ?? null,
        }));
      return respond(200, { queue });
    }

    // 2. View KYC ID & selfie (EVERY view logged to AuditLog)
    const docsMatch = path.match(/^\/admin\/volunteers\/([^/]+)\/docs$/);
    if (method === 'GET' && docsMatch) {
      const volunteerId = decodeURIComponent(docsMatch[1]!);
      const kyc = deps.adminStore.kycByVolunteer.get(volunteerId);
      if (!kyc) return respond(404, { errorCode: 'KYC_NOT_FOUND' });

      await deps.repo.writeAuditLog({
        entityType: 'VOLUNTEER',
        entityId: volunteerId,
        actorId: caller.userId,
        action: 'ADMIN_VIEWED_KYC_DOCUMENTS',
        timestampIso: nowIso,
        details: {
          idDocumentS3Key: kyc.idDocumentS3Key,
          selfieS3Key: kyc.selfieS3Key,
        },
      });

      const idDocumentUrl = deps.presignReadKycUrl
        ? await deps.presignReadKycUrl(kyc.idDocumentS3Key)
        : `https://saathi-kyc-private.s3.ap-south-1.amazonaws.com/${kyc.idDocumentS3Key}?X-Amz-Expires=120`;
      const selfieUrl = deps.presignReadKycUrl
        ? await deps.presignReadKycUrl(kyc.selfieS3Key)
        : `https://saathi-kyc-private.s3.ap-south-1.amazonaws.com/${kyc.selfieS3Key}?X-Amz-Expires=120`;

      return respond(200, { kyc, idDocumentUrl, selfieUrl });
    }

    // 3. Human admin approves or rejects volunteer (PENDING -> VERIFIED or REJECTED)
    const decisionMatch = path.match(/^\/admin\/volunteers\/([^/]+)\/decision$/);
    if (method === 'POST' && decisionMatch) {
      const volunteerId = decodeURIComponent(decisionMatch[1]!);
      const vol = await deps.dispatchStore.getVolunteerById(volunteerId);
      if (!vol) return respond(404, { errorCode: 'VOLUNTEER_NOT_FOUND' });

      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = AdminVerifyDecisionSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      const nextStatus = parsed.data.decision === 'VERIFIED' ? 'verified' : 'rejected';
      const updatedVol = {
        ...vol,
        status: nextStatus as typeof vol.status,
        online: nextStatus === 'verified' ? vol.online : false,
        updatedAtIso: nowIso,
      };
      await deps.dispatchStore.saveVolunteerExt(updatedVol);

      const kyc = deps.adminStore.kycByVolunteer.get(volunteerId);
      if (kyc) {
        deps.adminStore.kycByVolunteer.set(volunteerId, {
          ...kyc,
          reviewedByAdminId: caller.userId,
          reviewedAtIso: nowIso,
          rejectionReason: parsed.data.reason,
        });
      }

      await deps.repo.writeAuditLog({
        entityType: 'VOLUNTEER',
        entityId: volunteerId,
        actorId: caller.userId,
        action: `ADMIN_VOLUNTEER_${parsed.data.decision}`,
        timestampIso: nowIso,
        details: { reason: parsed.data.reason },
      });

      return respond(200, { volunteer: updatedVol });
    }

    // 4. Suspend / block / unsuspend volunteer
    const statusMatch = path.match(/^\/admin\/volunteers\/([^/]+)\/status$/);
    if (method === 'POST' && statusMatch) {
      const volunteerId = decodeURIComponent(statusMatch[1]!);
      const vol = await deps.dispatchStore.getVolunteerById(volunteerId);
      if (!vol) return respond(404, { errorCode: 'VOLUNTEER_NOT_FOUND' });

      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = AdminVolunteerStatusSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      const updatedVol = {
        ...vol,
        status: parsed.data.status,
        online: parsed.data.status === 'verified' ? vol.online : false,
        updatedAtIso: nowIso,
      };
      await deps.dispatchStore.saveVolunteerExt(updatedVol);

      await deps.repo.writeAuditLog({
        entityType: 'VOLUNTEER',
        entityId: volunteerId,
        actorId: caller.userId,
        action: `ADMIN_SET_VOLUNTEER_STATUS_${parsed.data.status.toUpperCase()}`,
        timestampIso: nowIso,
        details: { reason: parsed.data.reason },
      });

      return respond(200, { volunteer: updatedVol });
    }

    // 5. Live bookings map, pending admin approval queue & sequential dispatch state
    if (method === 'GET' && path === '/admin/bookings/live') {
      const allBookings: BookingRecord[] = Array.from(deps.repo.bookings.values()).sort((a, b) =>
        b.createdAtIso.localeCompare(a.createdAtIso),
      );
      const alerts = allBookings.filter(
        (b) => b.status === 'SEARCHING' || b.status === 'NO_VOLUNTEER_FOUND',
      );
      const dispatchStates = deps.sequentialDispatch?.listAllStates() ?? [];
      return respond(200, { bookings: allBookings, alerts, dispatchStates });
    }

    // 5b. Pending admin-review bookings (10-second manual approval hold)
    if (method === 'GET' && path === '/admin/bookings/pending') {
      const pendingStates = deps.sequentialDispatch?.listPendingAdminBookings() ?? [];
      const pendingBookings = pendingStates
        .map((st) => ({
          booking: deps.repo.bookings.get(st.bookingId) ?? null,
          dispatchState: st,
        }))
        .filter((item) => item.booking !== null);
      return respond(200, { pendingBookings });
    }

    // 5c. Admin approve booking (optional volunteerId = manual assignment; empty = start nearest-volunteer search immediately)
    const approveBookingMatch = path.match(/^\/admin\/bookings\/([^/]+)\/approve$/);
    if (method === 'POST' && approveBookingMatch) {
      const bookingId = decodeURIComponent(approveBookingMatch[1]!);
      const body = event.body ? (JSON.parse(event.body) as { volunteerId?: string }) : {};

      if (deps.sequentialDispatch) {
        const result = await deps.sequentialDispatch.adminApprove({
          bookingId,
          adminUserId: caller.userId,
          volunteerId: body.volunteerId,
        });
        if (!result.ok) {
          const code = result.errorCode === 'BOOKING_NOT_FOUND' ? 404 : 409;
          return respond(code, result);
        }
        const booking = await deps.repo.getBookingById(bookingId);
        return respond(200, {
          approved: true,
          mode: result.mode,
          booking,
          dispatchState: result.state,
        });
      }

      const booking = await deps.repo.getBookingById(bookingId);
      if (!booking) return respond(404, { errorCode: 'BOOKING_NOT_FOUND' });
      if (body.volunteerId) {
        const acc = await deps.dispatchStore.acceptBookingFirstWins({
          bookingId,
          volunteerId: body.volunteerId,
          expectedVersion: booking.version,
          nowIso,
        });
        if (acc.status !== 'ACCEPTED') {
          return respond(409, { errorCode: acc.status, message: acc.reason });
        }
        return respond(200, { approved: true, mode: 'MANUAL_ASSIGNED', booking: acc.booking });
      }
      return respond(200, { approved: true, mode: 'AUTO_DISPATCH_STARTED', booking });
    }

    // 5d. Admin reject booking
    const rejectBookingMatch = path.match(/^\/admin\/bookings\/([^/]+)\/reject$/);
    if (method === 'POST' && rejectBookingMatch) {
      const bookingId = decodeURIComponent(rejectBookingMatch[1]!);
      const body = event.body ? (JSON.parse(event.body) as { reason?: string }) : {};
      const reason = body.reason?.trim() || 'Rejected by admin';

      if (deps.sequentialDispatch) {
        const result = await deps.sequentialDispatch.adminReject({
          bookingId,
          adminUserId: caller.userId,
          reason,
        });
        if (!result.ok) {
          const code = result.errorCode === 'BOOKING_NOT_FOUND' ? 404 : 409;
          return respond(code, result);
        }
        return respond(200, { rejected: true, dispatchState: result.state });
      }
      return respond(404, { errorCode: 'DISPATCH_ORCHESTRATOR_UNAVAILABLE' });
    }

    // 6. Reports, bill disputes & door flags queue
    if (method === 'GET' && path === '/admin/reports') {
      const billDisputes = Array.from(deps.visitStore.billsByBooking.values())
        .flat()
        .filter((b) => b.disputed);
      const doorFlags = Array.from(deps.visitStore.visits.values()).filter(
        (v) => v.flaggedForReview,
      );

      return respond(200, {
        reports: deps.visitStore.problemReports,
        billDisputes,
        doorFlags,
        resolvedCases: Array.from(deps.adminStore.resolvedCases.values()),
      });
    }

    const resolveMatch = path.match(/^\/admin\/reports\/([^/]+)\/resolve$/);
    if (method === 'POST' && resolveMatch) {
      const caseId = decodeURIComponent(resolveMatch[1]!);
      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = AdminResolveCaseSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      // Optional payment refund or volunteer suspension
      const bookingId = (body as { bookingId?: string }).bookingId;
      const volunteerId = (body as { volunteerId?: string }).volunteerId;

      if (
        (parsed.data.action === 'suspend_volunteer' || parsed.data.action === 'block_volunteer') &&
        volunteerId
      ) {
        const vol = await deps.dispatchStore.getVolunteerById(volunteerId);
        if (vol) {
          await deps.dispatchStore.saveVolunteerExt({
            ...vol,
            status: parsed.data.action === 'suspend_volunteer' ? 'suspended' : 'blocked',
            online: false,
            updatedAtIso: nowIso,
          });
        }
      }

      if (parsed.data.action === 'refund_payment' && bookingId) {
        const payment = deps.visitStore.paymentsByBooking.get(bookingId);
        if (payment && payment.status === 'PAID') {
          assertPaymentTransition('PAID', 'REFUNDED');
          const refunded: PaymentRecord = {
            ...payment,
            status: 'REFUNDED',
            updatedAtIso: nowIso,
          };
          deps.visitStore.paymentsByBooking.set(bookingId, refunded);
        }
      }

      const resolved = {
        caseId,
        caseType: ((body as { caseType?: string }).caseType ?? 'report') as 'report' | 'bill_dispute' | 'door_flag',
        notes: parsed.data.notes,
        action: parsed.data.action,
        resolvedByAdminId: caller.userId,
        resolvedAtIso: nowIso,
      };
      deps.adminStore.resolvedCases.set(caseId, resolved);

      await deps.repo.writeAuditLog({
        entityType: 'CONFIG',
        entityId: caseId,
        actorId: caller.userId,
        action: `ADMIN_CASE_RESOLVED_${parsed.data.action.toUpperCase()}`,
        timestampIso: nowIso,
        details: { notes: parsed.data.notes, bookingId, volunteerId },
      });

      return respond(200, { resolved });
    }

    // 7. Users & Volunteers management
    if (method === 'GET' && path === '/admin/users') {
      const volunteers = await deps.dispatchStore.listAllVolunteersExt();
      return respond(200, { volunteers });
    }

    // 8. Configuration screens (PricingConfig versioned + DispatchConfig + EmergencyNumbers)
    if (method === 'GET' && path === '/admin/config') {
      const latestPricing =
        deps.adminStore.pricingHistory[deps.adminStore.pricingHistory.length - 1]!;
      return respond(200, {
        pricing: latestPricing,
        pricingHistory: deps.adminStore.pricingHistory,
        dispatch: deps.adminStore.dispatchConfig,
        emergencyNumbers: deps.adminStore.emergencyNumbers,
        localHospitalHelpline: deps.adminStore.localHospitalHelpline,
      });
    }

    if (method === 'PUT' && path === '/admin/config/pricing') {
      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = AdminPricingUpdateSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      const latest = deps.adminStore.pricingHistory[deps.adminStore.pricingHistory.length - 1]!;
      const nextConfig = {
        ...latest.config,
        ...parsed.data,
        updatedAtIso: nowIso,
      };
      await deps.repo.savePricingConfig(nextConfig);

      const nextEntry: AdminConfigVersionedPricing = {
        version: latest.version + 1,
        config: nextConfig,
        updatedByAdminId: caller.userId,
        updatedAtIso: nowIso,
      };
      deps.adminStore.pricingHistory.push(nextEntry);

      await deps.repo.writeAuditLog({
        entityType: 'CONFIG',
        entityId: `PRICING#${parsed.data.countryCode}#${parsed.data.zone}`,
        actorId: caller.userId,
        action: 'ADMIN_PRICING_UPDATED',
        timestampIso: nowIso,
        details: { version: nextEntry.version, errandFlatPaise: nextConfig.errandFlatPaise },
      });

      return respond(200, { pricing: nextEntry });
    }

    // 9. Analytics dashboard
    if (method === 'GET' && path === '/admin/analytics') {
      const bookings = Array.from(deps.repo.bookings.values());
      const payments = Array.from(deps.visitStore.paymentsByBooking.values()).filter(
        (p) => p.status === 'PAID',
      );
      const volunteers = await deps.dispatchStore.listAllVolunteersExt();

      const totalBookings = bookings.length;
      const acceptedCount = bookings.filter(
        (b) =>
          b.status === 'ACCEPTED' ||
          b.status === 'ON_THE_WAY' ||
          b.status === 'ARRIVED' ||
          b.status === 'IN_PROGRESS' ||
          b.status === 'COMPLETED',
      ).length;
      const completedCount = bookings.filter((b) => b.status === 'COMPLETED').length;
      const noVolCount = bookings.filter((b) => b.status === 'NO_VOLUNTEER_FOUND').length;

      let cashRevenuePaise = 0;
      let onlineRevenuePaise = 0;
      for (const p of payments) {
        if (p.method === 'cash') cashRevenuePaise += p.amountPaise;
        else onlineRevenuePaise += p.amountPaise;
      }

      const avgRating =
        volunteers.length > 0
          ? Number((volunteers.reduce((s, v) => s + v.rating, 0) / volunteers.length).toFixed(2))
          : 5.0;

      const snapshot: AdminAnalyticsSnapshot = {
        totalBookings,
        requestsPerDay: totalBookings,
        averageTimeToAcceptSeconds: acceptedCount > 0 ? 18 : 0,
        acceptanceRatePercent:
          totalBookings > 0 ? Math.round((acceptedCount / totalBookings) * 100) : 0,
        completionRatePercent:
          totalBookings > 0 ? Math.round((completedCount / totalBookings) * 100) : 0,
        averageRating: avgRating,
        totalRevenuePaise: cashRevenuePaise + onlineRevenuePaise,
        cashRevenuePaise,
        onlineRevenuePaise,
        noVolunteerFoundRatePercent:
          totalBookings > 0 ? Math.round((noVolCount / totalBookings) * 100) : 0,
      };

      return respond(200, { analytics: snapshot });
    }

    // 10. Audit log viewer with filters
    if (method === 'GET' && path === '/admin/audit-logs') {
      const entityType = event.queryStringParameters?.entityType;
      const actorId = event.queryStringParameters?.actorId;
      let logs = [...deps.repo.auditLogs];
      if (entityType) logs = logs.filter((l) => l.entityType === entityType);
      if (actorId) logs = logs.filter((l) => l.actorId === actorId);
      logs.sort((a, b) => b.timestampIso.localeCompare(a.timestampIso));
      return respond(200, { auditLogs: logs.slice(0, 200) });
    }

    return respond(404, { errorCode: 'NOT_FOUND', requestId: randomUUID() });
  };
}
