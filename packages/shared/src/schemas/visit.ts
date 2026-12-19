import { z } from 'zod';

export const VisitStatusAdvanceSchema = z.object({
  toStatus: z.enum(['ON_THE_WAY', 'ARRIVED', 'COMPLETED']),
});

export const ChecklistUpdateSchema = z.object({
  itemId: z.enum(['reached_hospital', 'doctor_visit_done', 'medicines_bought', 'dropped_home']),
  done: z.boolean(),
});

export const DoorConfirmSchema = z.object({
  confirmed: z.boolean(),
  reason: z.string().trim().max(240).optional(),
});

export const DoorOtpVerifySchema = z.object({
  code: z.string().trim().regex(/^\d{4}$/, 'Enter a 4-digit OTP code'),
});

export const BillPresignSchema = z.object({
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  sizeBytes: z.number().int().min(1).max(5 * 1024 * 1024), // 5 MB max
});

export const AddBillSchema = z.object({
  label: z.string().trim().min(2).max(120),
  amountPaise: z.number().int().min(1).max(5_000_000), // up to Rs 50,000 per bill item
  s3Key: z.string().trim().min(5).max(300),
  contentType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  sizeBytes: z.number().int().min(1).max(5 * 1024 * 1024),
  photoPreviewUrl: z.string().max(400).optional(),
});

export const DisputeBillSchema = z.object({
  reason: z.string().trim().min(3).max(240),
});

export const ReportProblemSchema = z.object({
  category: z.enum(['safety', 'billing', 'conduct', 'delay', 'other']),
  description: z.string().trim().min(5).max(500),
  photoS3Key: z.string().trim().max(300).optional(),
});

export const RatingSchema = z.object({
  stars: z.number().int().min(1).max(5),
  comment: z.string().trim().max(400).optional(),
  addToFavourites: z.boolean().default(false),
});

export const ChatMessageSchema = z.object({
  text: z.string().trim().min(1).max(500),
});
