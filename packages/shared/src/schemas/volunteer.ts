import { z } from 'zod';
import { BookingServiceTypeSchema } from './booking.js';

export const VehicleTypeSchema = z.enum(['bike', 'car', 'none']);

export const VolunteerLanguageSchema = z.enum(['en', 'hi', 'bho', 'mai']);

export const VolunteerOnboardingSchema = z.object({
  name: z.string().trim().min(2, 'Enter your full name').max(80),
  phoneNumber: z
    .string()
    .trim()
    .regex(/^\+91[6-9]\d{9}$/, 'Enter a valid Indian mobile number (+91XXXXXXXXXX)'),
  isAdultConfirmed: z.literal(true, {
    message: 'You must confirm that you are 18 years or older',
  }),
  servicesOffered: z.array(BookingServiceTypeSchema).min(1, 'Select at least one service'),
  languages: z.array(VolunteerLanguageSchema).min(1, 'Select at least one language'),
  vehicle: VehicleTypeSchema,
  availabilityHours: z.string().trim().min(3).max(40),
  locationConsentGiven: z.literal(true, {
    message: 'Location consent is required while online',
  }),
});

export const VolunteerLocationUpdateSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  text: z.string().trim().max(200).optional(),
});

export const VolunteerOnlineToggleSchema = z.object({
  online: z.boolean(),
});

export const AcceptBookingSchema = z.object({
  expectedVersion: z.number().int().min(1).optional(),
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
});

export const DeclineBookingSchema = z.object({
  reason: z.string().trim().max(160).optional(),
});

export type VolunteerOnboardingInput = z.infer<typeof VolunteerOnboardingSchema>;
export type VolunteerLocationUpdateInput = z.infer<typeof VolunteerLocationUpdateSchema>;
export type AcceptBookingInput = z.infer<typeof AcceptBookingSchema>;
