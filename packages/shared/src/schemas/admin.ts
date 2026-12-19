import { z } from 'zod';

export const LEGAL_DOC_VERSIONS = {
  terms: 'v0.1-draft',
  privacy: 'v0.1-draft',
  volunteerAgreement: 'v0.1-draft',
} as const;

export const KycPresignSchema = z.object({
  docKind: z.enum(['gov_id', 'selfie']),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  sizeBytes: z.number().int().min(1).max(5 * 1024 * 1024),
});

export const KycSubmitSchema = z.object({
  idDocumentS3Key: z.string().trim().min(5).max(300),
  selfieS3Key: z.string().trim().min(5).max(300),
  localReferenceName: z.string().trim().min(2).max(80),
  localReferencePhone: z.string().trim().regex(/^\+91[6-9]\d{9}$/),
  backgroundCheckStubStatus: z
    .enum(['not_supported_yet', 'pending_external'])
    .default('not_supported_yet'),
  volunteerAgreementAccepted: z.literal(true),
  agreementVersion: z.string().trim().min(1).max(32).default(LEGAL_DOC_VERSIONS.volunteerAgreement),
});

export const AdminVerifyDecisionSchema = z
  .object({
    decision: z.enum(['VERIFIED', 'REJECTED']),
    reason: z.string().trim().max(300).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.decision === 'REJECTED' && (!val.reason || val.reason.length < 3)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reason'],
        message: 'A rejection reason is required so the volunteer can fix and resubmit',
      });
    }
  });

export const AdminVolunteerStatusSchema = z.object({
  status: z.enum(['verified', 'suspended', 'blocked', 'pending']),
  reason: z.string().trim().min(3).max(300),
});

export const AdminResolveCaseSchema = z.object({
  notes: z.string().trim().min(3).max(500),
  action: z.enum(['close_only', 'suspend_volunteer', 'block_volunteer', 'refund_payment']),
  refundAmountPaise: z.number().int().min(0).optional(),
});

export const AdminPricingUpdateSchema = z.object({
  countryCode: z.string().trim().length(2),
  zone: z.string().trim().min(1).max(40),
  errandFlatPaise: z.number().int().min(100),
  hospitalBasePaise: z.number().int().min(100),
  hospitalBaseHours: z.number().int().min(1).max(12),
  hospitalExtraHourPaise: z.number().int().min(0),
  fullDayFlatPaise: z.number().int().min(100),
  fullDayMaxHours: z.number().int().min(1).max(24),
  commissionBasisPoints: z.number().int().min(0).max(5000),
});

export const HealthNeedsProfileSchema = z.object({
  consentGiven: z.boolean(),
  age: z.number().int().min(18).max(120).optional(),
  mobilityNeeds: z.string().trim().max(240).optional(),
  preferredLanguage: z.enum(['en', 'hi']).optional(),
  allergies: z.string().trim().max(240).optional(),
  regularMedicines: z.string().trim().max(300).optional(),
  preferredDoctorOrHospital: z.string().trim().max(200).optional(),
  emergencyContactName: z.string().trim().max(80).optional(),
  emergencyContactPhone: z.string().trim().max(20).optional(),
});

export const ConsentUpdateSchema = z.object({
  termsAccepted: z.boolean().optional(),
  privacyAccepted: z.boolean().optional(),
  healthProfileConsent: z.boolean().optional(),
  locationTrackingConsent: z.boolean().optional(),
  marketingConsent: z.boolean().optional(),
});
