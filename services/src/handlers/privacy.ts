import { randomUUID } from 'node:crypto';
import type { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import {
  ConsentUpdateSchema,
  HealthNeedsProfileSchema,
  KycPresignSchema,
  KycSubmitSchema,
  LEGAL_DOC_VERSIONS,
  type ConsentRecord,
  type HealthNeedsProfile,
  type VolunteerKycSubmission,
} from '@saathi/shared';
import type { InMemoryAdminPrivacyStore } from '../lib/adminPrivacyStore.js';
import type { DispatchStore } from '../lib/dispatchStore.js';
import { runKycSuggestionCheck, type KycVerificationConfig } from '../lib/kycVerification.js';
import type { DynamoRateLimiter } from '../lib/rateLimiter.js';
import { jsonResponse } from '../lib/response.js';
import type { InMemorySaathiRepository } from '../lib/saathiRepository.js';
import type { InMemoryVisitStore } from '../lib/visitStore.js';

export type AdminPrivacyStoreRef = InMemoryAdminPrivacyStore;

export interface PrivacyHandlerDeps {
  allowedOrigins: string[];
  repo: InMemorySaathiRepository;
  dispatchStore: DispatchStore;
  visitStore: InMemoryVisitStore;
  adminStore: InMemoryAdminPrivacyStore;
  rateLimiter: DynamoRateLimiter;
  kycConfig: KycVerificationConfig;
  presignKycUploadUrl?: (params: { s3Key: string; contentType: string }) => Promise<string>;
  resolveCallerUser: (event: APIGatewayProxyEvent) => { userId: string; lang: 'en' | 'hi' } | null;
  nowMs?: () => number;
}

export function createPrivacyAndKycHandler(deps: PrivacyHandlerDeps) {
  const nowMs = deps.nowMs ?? (() => Date.now());

  return async function handlePrivacyEvent(
    event: APIGatewayProxyEvent,
  ): Promise<APIGatewayProxyResult> {
    const origin = event.headers.origin ?? event.headers.Origin;
    const method = event.httpMethod.toUpperCase();
    const path = event.path.replace(/^\/api/, '');
    const now = nowMs();
    const nowIso = new Date(now).toISOString();

    const respond = (statusCode: number, body: unknown) =>
      jsonResponse(statusCode, body, { origin, allowedOrigins: deps.allowedOrigins });

    const caller = deps.resolveCallerUser(event);
    if (!caller) return respond(401, { errorCode: 'SESSION_MISSING' });

    // 1. Volunteer KYC Presign & Submit (ID photo + live selfie + local reference + Rekognition check)
    if (method === 'POST' && path === '/volunteers/kyc/presign') {
      const vol = await deps.dispatchStore.getVolunteerByUserId(caller.userId);
      if (!vol) return respond(404, { errorCode: 'VOLUNTEER_NOT_FOUND' });

      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = KycPresignSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      const ext = parsed.data.contentType === 'image/png' ? 'png' : 'jpg';
      const s3Key = `kyc/${vol.volunteerId}/${parsed.data.docKind}-${randomUUID()}.${ext}`;
      const uploadUrl = deps.presignKycUploadUrl
        ? await deps.presignKycUploadUrl({ s3Key, contentType: parsed.data.contentType })
        : `https://saathi-dev-kyc.s3.ap-south-1.amazonaws.com/${s3Key}?X-Amz-Expires=300`;

      deps.adminStore.kycPresigns.set(s3Key, {
        volunteerId: vol.volunteerId,
        expiresAtMs: now + 300_000,
      });

      return respond(200, { s3Key, uploadUrl, expiresInSeconds: 300 });
    }

    if (method === 'POST' && path === '/volunteers/kyc/submit') {
      const vol = await deps.dispatchStore.getVolunteerByUserId(caller.userId);
      if (!vol) return respond(404, { errorCode: 'VOLUNTEER_NOT_FOUND' });

      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = KycSubmitSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }

      const rekognition = await runKycSuggestionCheck(
        {
          idDocumentS3Key: parsed.data.idDocumentS3Key,
          selfieS3Key: parsed.data.selfieS3Key,
          nowIso,
        },
        deps.kycConfig,
      );

      const submission: VolunteerKycSubmission = {
        volunteerId: vol.volunteerId,
        idDocumentS3Key: parsed.data.idDocumentS3Key,
        selfieS3Key: parsed.data.selfieS3Key,
        localReferenceName: parsed.data.localReferenceName,
        localReferencePhone: parsed.data.localReferencePhone,
        backgroundCheckStubStatus: parsed.data.backgroundCheckStubStatus,
        rekognition,
        submittedAtIso: nowIso,
      };
      deps.adminStore.kycByVolunteer.set(vol.volunteerId, submission);

      // Re-submitted rejected volunteer moves back to PENDING for human admin review
      await deps.dispatchStore.saveVolunteerExt({
        ...vol,
        status: 'pending',
        online: false,
        updatedAtIso: nowIso,
      });

      // Record signed Volunteer Agreement version in ConsentRecord
      const prevConsent = deps.adminStore.consentsByUser.get(caller.userId);
      deps.adminStore.consentsByUser.set(caller.userId, {
        userId: caller.userId,
        termsVersion: prevConsent?.termsVersion ?? LEGAL_DOC_VERSIONS.terms,
        termsAccepted: prevConsent?.termsAccepted ?? true,
        privacyVersion: prevConsent?.privacyVersion ?? LEGAL_DOC_VERSIONS.privacy,
        privacyAccepted: prevConsent?.privacyAccepted ?? true,
        volunteerAgreementVersion: parsed.data.agreementVersion,
        volunteerAgreementAccepted: true,
        healthProfileConsent: prevConsent?.healthProfileConsent ?? false,
        locationTrackingConsent: true,
        marketingConsent: prevConsent?.marketingConsent ?? false,
        updatedAtIso: nowIso,
      });

      await deps.repo.writeAuditLog({
        entityType: 'VOLUNTEER',
        entityId: vol.volunteerId,
        actorId: caller.userId,
        action: 'VOLUNTEER_KYC_SUBMITTED',
        timestampIso: nowIso,
        details: {
          similarityScore: rekognition.similarityScore,
          suggestedPass: rekognition.suggestedPass,
          agreementVersion: parsed.data.agreementVersion,
        },
      });

      return respond(200, { submission, status: 'pending' });
    }

    // 2. Optional Health & Needs Profile (explicit consent, editable & deletable any time)
    if (method === 'GET' && path === '/profile/health-needs') {
      return respond(200, { profile: deps.adminStore.healthByUser.get(caller.userId) ?? null });
    }

    if (method === 'PUT' && path === '/profile/health-needs') {
      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = HealthNeedsProfileSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }
      if (!parsed.data.consentGiven) {
        return respond(400, {
          errorCode: 'CONSENT_REQUIRED',
          message: 'Explicit consent is required to store optional health & needs details.',
        });
      }

      const profile: HealthNeedsProfile = {
        userId: caller.userId,
        ...parsed.data,
        consentUpdatedAtIso: nowIso,
        updatedAtIso: nowIso,
      };
      deps.adminStore.healthByUser.set(caller.userId, profile);
      return respond(200, { profile });
    }

    if (method === 'DELETE' && path === '/profile/health-needs') {
      deps.adminStore.healthByUser.delete(caller.userId);
      await deps.repo.writeAuditLog({
        entityType: 'USER',
        entityId: caller.userId,
        actorId: caller.userId,
        action: 'HEALTH_PROFILE_DELETED',
        timestampIso: nowIso,
      });
      return respond(200, { deleted: true });
    }

    // Filtered visit-only health context shared ONLY with assigned volunteer AFTER acceptance
    const visitHealthMatch = path.match(/^\/bookings\/([^/]+)\/visit-health-needs$/);
    if (method === 'GET' && visitHealthMatch) {
      const bookingId = decodeURIComponent(visitHealthMatch[1]!);
      const booking = await deps.repo.getBookingById(bookingId);
      if (!booking) return respond(404, { errorCode: 'BOOKING_NOT_FOUND' });

      const callerVol = await deps.dispatchStore.getVolunteerByUserId(caller.userId);
      const isAssigned =
        Boolean(callerVol) && booking.assignedVolunteerId === callerVol?.volunteerId;
      if (!isAssigned || booking.status === 'DRAFT' || booking.status === 'SEARCHING') {
        return respond(403, { errorCode: 'FORBIDDEN' });
      }

      const full = deps.adminStore.healthByUser.get(booking.createdBy);
      if (!full || !full.consentGiven) {
        return respond(200, { sharedNeeds: null });
      }

      // Data minimisation: share ONLY visit-relevant fields (no unrelated fields)
      return respond(200, {
        sharedNeeds: {
          mobilityNeeds: full.mobilityNeeds,
          preferredLanguage: full.preferredLanguage,
          allergies: full.allergies,
          preferredDoctorOrHospital: full.preferredDoctorOrHospital,
        },
      });
    }

    // 3. Consent Management (DPDP Act 2023 & GDPR)
    if (method === 'GET' && path === '/privacy/consents') {
      const existing: ConsentRecord = deps.adminStore.consentsByUser.get(caller.userId) ?? {
        userId: caller.userId,
        termsVersion: LEGAL_DOC_VERSIONS.terms,
        termsAccepted: true,
        privacyVersion: LEGAL_DOC_VERSIONS.privacy,
        privacyAccepted: true,
        healthProfileConsent: Boolean(deps.adminStore.healthByUser.get(caller.userId)?.consentGiven),
        locationTrackingConsent: false,
        marketingConsent: false,
        updatedAtIso: nowIso,
      };
      return respond(200, { consents: existing });
    }

    if (method === 'POST' && path === '/privacy/consents') {
      const body = event.body ? JSON.parse(event.body) : {};
      const parsed = ConsentUpdateSchema.safeParse(body);
      if (!parsed.success) {
        return respond(400, { errorCode: 'INVALID_REQUEST', issues: parsed.error.issues });
      }
      const prev: ConsentRecord = deps.adminStore.consentsByUser.get(caller.userId) ?? {
        userId: caller.userId,
        termsVersion: LEGAL_DOC_VERSIONS.terms,
        termsAccepted: true,
        privacyVersion: LEGAL_DOC_VERSIONS.privacy,
        privacyAccepted: true,
        healthProfileConsent: false,
        locationTrackingConsent: false,
        marketingConsent: false,
        updatedAtIso: nowIso,
      };
      const updated: ConsentRecord = {
        ...prev,
        ...parsed.data,
        updatedAtIso: nowIso,
      };
      deps.adminStore.consentsByUser.set(caller.userId, updated);

      // Withdrawing health consent deletes health profile automatically
      if (parsed.data.healthProfileConsent === false) {
        deps.adminStore.healthByUser.delete(caller.userId);
      }

      await deps.repo.writeAuditLog({
        entityType: 'USER',
        entityId: caller.userId,
        actorId: caller.userId,
        action: 'CONSENTS_UPDATED',
        timestampIso: nowIso,
        details: parsed.data,
      });

      return respond(200, { consents: updated });
    }

    // 4. Download My Data (DPDP / GDPR Portability)
    if (method === 'GET' && path === '/privacy/export') {
      const elders = await deps.repo.listEldersByUser(caller.userId);
      const bookings = await deps.repo.listBookingsByUser(caller.userId);
      const volunteer = await deps.dispatchStore.getVolunteerByUserId(caller.userId);
      const healthProfile = deps.adminStore.healthByUser.get(caller.userId) ?? null;
      const consents = deps.adminStore.consentsByUser.get(caller.userId) ?? null;

      await deps.repo.writeAuditLog({
        entityType: 'USER',
        entityId: caller.userId,
        actorId: caller.userId,
        action: 'USER_DATA_EXPORTED',
        timestampIso: nowIso,
      });

      return respond(200, {
        exportedAtIso: nowIso,
        dataResidencyRegion: process.env.AWS_REGION ?? 'ap-south-1',
        userId: caller.userId,
        elders,
        bookings,
        volunteer,
        healthProfile,
        consents,
      });
    }

    // 5. Delete My Account & Data (retaining legally required financial/payment records)
    if (method === 'POST' && path === '/privacy/delete-account') {
      // Delete health profile, consents, elders
      deps.adminStore.healthByUser.delete(caller.userId);
      deps.adminStore.consentsByUser.delete(caller.userId);

      const elders = await deps.repo.listEldersByUser(caller.userId);
      for (const e of elders) {
        deps.repo.elders.delete(`${caller.userId}#${e.elderId}`);
      }

      const vol = await deps.dispatchStore.getVolunteerByUserId(caller.userId);
      if (vol) {
        await deps.dispatchStore.saveVolunteerExt({
          ...vol,
          name: 'Deleted User',
          phoneNumber: '+910000000000',
          phoneMasked: 'DELETED',
          online: false,
          status: 'blocked',
          updatedAtIso: nowIso,
        });
        deps.adminStore.kycByVolunteer.delete(vol.volunteerId);
      }

      deps.adminStore.deletedUsers.add(caller.userId);

      await deps.repo.writeAuditLog({
        entityType: 'USER',
        entityId: caller.userId,
        actorId: caller.userId,
        action: 'USER_ACCOUNT_DELETED_DPDP',
        timestampIso: nowIso,
        details: { retainedFinancialRecordsForTaxCompliance: true },
      });

      return respond(200, {
        deleted: true,
        retainedExceptions: [
          'Completed payment & tax receipt records are retained per statutory Indian accounting law.',
        ],
      });
    }

    return respond(404, { errorCode: 'NOT_FOUND' });
  };
}
