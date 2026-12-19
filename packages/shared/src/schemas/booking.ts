import { z } from 'zod';

export const BookingServiceTypeSchema = z.enum(['errand', 'hospital', 'fullday']);

export const BookingStatusSchema = z.enum([
  'DRAFT',
  'SEARCHING',
  'ACCEPTED',
  'ON_THE_WAY',
  'ARRIVED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_VOLUNTEER_FOUND',
]);

export const VisitReasonSchema = z.enum(['check_up', 'dialysis', 'physiotherapy', 'other']);

export const PaymentMethodSchema = z.enum(['cash', 'upi']);

export const GeoPointSchema = z.object({
  text: z.string().trim().min(3, 'Enter a full pickup or destination address').max(300),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  geohash: z.string().min(1).max(12).optional(),
});

export const CreateElderSchema = z.object({
  displayName: z.string().trim().min(2, 'Enter a name such as Maa or Papa').max(80),
  age: z.number().int().min(40).max(120).optional(),
  preferredLanguage: z.enum(['en', 'hi']).default('hi'),
  notes: z.string().trim().max(400).optional(),
  defaultPickup: GeoPointSchema.optional(),
});

export const EstimateRequestSchema = z.object({
  serviceType: BookingServiceTypeSchema,
  countryCode: z.string().trim().length(2).default('IN'),
  zone: z.string().trim().min(1).max(40).default('default'),
  durationMinutes: z.number().int().min(15).max(1440).optional(),
  distanceKm: z.number().min(0).max(200).optional(),
  waitingMinutes: z.number().int().min(0).max(600).optional(),
});

export const CreateBookingSchema = z
  .object({
    forWhom: z.enum(['self', 'elder']),
    elderId: z.string().trim().min(1).max(80).optional(),
    elderName: z.string().trim().min(1).max(80).optional(),
    serviceType: BookingServiceTypeSchema,
    pickup: GeoPointSchema,
    destination: GeoPointSchema.optional(),
    scheduledMode: z.enum(['now', 'scheduled']),
    scheduledForIso: z.string().datetime().optional(),
    durationMinutes: z.number().int().min(15).max(1440).optional(),
    distanceKm: z.number().min(0).max(200).optional(),
    reasonForVisit: VisitReasonSchema.optional(),
    notes: z.string().trim().max(500).optional(),
    paymentMethod: PaymentMethodSchema.default('cash'),
  })
  .superRefine((val, ctx) => {
    if (val.forWhom === 'elder' && !val.elderId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['elderId'],
        message: 'Select or add an elder profile when booking for a parent',
      });
    }
    if (val.serviceType === 'hospital' && !val.destination) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['destination'],
        message: 'Destination hospital is required for a hospital visit',
      });
    }
    if (val.scheduledMode === 'scheduled' && !val.scheduledForIso) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['scheduledForIso'],
        message: 'Choose a date and time for a scheduled visit',
      });
    }
  });

export const CancelBookingSchema = z.object({
  reason: z.string().trim().max(240).optional(),
});

export const LocationSuggestSchema = z.object({
  query: z.string().trim().min(2).max(160),
  biasLat: z.number().min(-90).max(90).optional(),
  biasLng: z.number().min(-180).max(180).optional(),
});

export const ReverseGeocodeSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export const RouteCalculateSchema = z.object({
  originLat: z.number().min(-90).max(90),
  originLng: z.number().min(-180).max(180),
  destLat: z.number().min(-90).max(90),
  destLng: z.number().min(-180).max(180),
});

export const ParseHindiRequestSchema = z.object({
  text: z.string().trim().min(4).max(500),
});

export const ParsedHindiResultSchema = z.object({
  serviceType: BookingServiceTypeSchema.nullable(),
  pickupText: z.string().nullable(),
  destinationText: z.string().nullable(),
  scheduledMode: z.enum(['now', 'scheduled']).nullable(),
  scheduledHint: z.string().nullable(),
  reasonForVisit: VisitReasonSchema.nullable(),
  confidence: z.enum(['high', 'medium', 'low']),
});

export type CreateElderInput = z.infer<typeof CreateElderSchema>;
export type EstimateRequestInput = z.infer<typeof EstimateRequestSchema>;
export type CreateBookingInput = z.infer<typeof CreateBookingSchema>;
export type CancelBookingInput = z.infer<typeof CancelBookingSchema>;
export type ParsedHindiResult = z.infer<typeof ParsedHindiResultSchema>;
