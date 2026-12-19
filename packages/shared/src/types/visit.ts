import type { BookingServiceType, PriceBreakdownResult } from './domain.js';
import type { Paise, PaymentMethod } from './money.js';

export type PaymentStatus = 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';

export interface VisitChecklistItem {
  id: 'reached_hospital' | 'doctor_visit_done' | 'medicines_bought' | 'dropped_home';
  labelKey: string;
  done: boolean;
  updatedAtIso?: string;
}

export interface BillItem {
  billId: string;
  bookingId: string;
  label: string;
  amountPaise: Paise;
  s3Key: string;
  photoPreviewUrl?: string;
  contentType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  addedByVolunteerId: string;
  addedAtIso: string;
  disputed: boolean;
  disputeReason?: string;
}

export interface VisitFinalBreakdown {
  bookingId: string;
  helperName: string;
  serviceType: BookingServiceType;
  actualDurationMinutes: number;
  serviceEstimate: PriceBreakdownResult;
  approvedBillsTotalPaise: Paise;
  disputedBillsCount: number;
  finalTotalPaise: Paise;
  currency: 'INR';
  locked: boolean;
  lockedAtIso?: string;
}

export interface PaymentRecord {
  paymentId: string;
  bookingId: string;
  userId: string;
  volunteerId: string;
  method: PaymentMethod;
  provider: 'cash' | 'razorpay_test';
  amountPaise: Paise;
  currency: 'INR';
  status: PaymentStatus;
  providerOrderId?: string;
  providerPaymentId?: string;
  cashMarkedReceivedByVolunteerAtIso?: string;
  cashConfirmedByClientAtIso?: string;
  failureReason?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface PdfReceiptRecord {
  receiptId: string;
  bookingId: string;
  s3Key: string;
  downloadUrl: string;
  totalPaise: Paise;
  paymentMethod: PaymentMethod;
  issuedAtIso: string;
}

export interface VisitSummaryRecord {
  bookingId: string;
  language: 'en' | 'hi';
  summaryText: string;
  source: 'bedrock' | 'fallback_template';
  guardrailApplied: boolean;
  generatedAtIso: string;
}

export interface ProblemReport {
  reportId: string;
  bookingId: string;
  reporterId: string;
  reporterRole: 'client' | 'family' | 'volunteer';
  category: 'safety' | 'billing' | 'conduct' | 'delay' | 'other';
  description: string;
  photoS3Key?: string;
  createdAtIso: string;
}

export interface VolunteerRatingRecord {
  ratingId: string;
  bookingId: string;
  volunteerId: string;
  ratedByUserId: string;
  stars: number; // 1-5
  comment?: string;
  addedToFavourites: boolean;
  createdAtIso: string;
}

export interface ChatMessageRecord {
  messageId: string;
  bookingId: string;
  senderId: string;
  senderRole: 'client' | 'family' | 'volunteer';
  senderLabel: string; // Never includes phone number
  text: string;
  sentAtIso: string;
}

export interface VisitStateRecord {
  bookingId: string;
  startedAtIso?: string;
  completedAtIso?: string;
  checklist: VisitChecklistItem[];
  doorHelperConfirmed?: boolean;
  doorOtpId?: string;
  doorOtpPlainForFamilyPreview?: never; // Never persisted in DB record
  flaggedForReview: boolean;
  flagReason?: string;
}
