import { addPaise, toPaise } from '../money/paise.js';
import { calculatePriceEstimate } from '../pricing/pricingEngine.js';
import type { BookingRecord, PricingConfig } from '../types/domain.js';
import type { BillItem, PaymentStatus, VisitFinalBreakdown } from '../types/visit.js';

export const DEFAULT_HOSPITAL_CHECKLIST = [
  { id: 'reached_hospital' as const, labelKey: 'visit.checklist.reached_hospital', done: false },
  { id: 'doctor_visit_done' as const, labelKey: 'visit.checklist.doctor_visit_done', done: false },
  { id: 'medicines_bought' as const, labelKey: 'visit.checklist.medicines_bought', done: false },
  { id: 'dropped_home' as const, labelKey: 'visit.checklist.dropped_home', done: false },
];

export const ALLOWED_PAYMENT_TRANSITIONS: Readonly<Record<PaymentStatus, readonly PaymentStatus[]>> = {
  PENDING: ['PAID', 'FAILED'],
  FAILED: ['PENDING', 'PAID'],
  PAID: ['REFUNDED'],
  REFUNDED: [],
} as const;

export function canTransitionPayment(from: PaymentStatus, to: PaymentStatus): boolean {
  return ALLOWED_PAYMENT_TRANSITIONS[from].includes(to);
}

export function assertPaymentTransition(from: PaymentStatus, to: PaymentStatus): void {
  if (!canTransitionPayment(from, to)) {
    throw new Error(`Forbidden payment transition: ${from} -> ${to}`);
  }
}

/**
 * Computes the final visit amount on COMPLETED:
 * - Recalculates service fee from actual visit duration using Part 2 PricingConfig
 * - Adds all non-disputed bill items (medicines, vegetables, transport, hospital fees)
 * - Total in minor units (paise)
 */
export function calculateFinalVisitAmount(params: {
  booking: BookingRecord;
  helperName: string;
  pricingConfig: PricingConfig;
  actualDurationMinutes: number;
  bills: BillItem[];
  locked?: boolean;
  lockedAtIso?: string;
}): VisitFinalBreakdown {
  const serviceEstimate = calculatePriceEstimate(params.pricingConfig, {
    serviceType: params.booking.serviceType,
    durationMinutes: Math.max(15, Math.round(params.actualDurationMinutes)),
    distanceKm: params.booking.priceEstimate.distanceKm,
    waitingMinutes: params.booking.priceEstimate.waitingMinutes,
  });

  const approvedBills = params.bills.filter((b) => !b.disputed);
  const disputedBillsCount = params.bills.length - approvedBills.length;

  let billsTotal = toPaise(0);
  for (const bill of approvedBills) {
    billsTotal = addPaise(billsTotal, toPaise(bill.amountPaise));
  }

  const finalTotalPaise = addPaise(serviceEstimate.totalPaise, billsTotal);

  return {
    bookingId: params.booking.id,
    helperName: params.helperName,
    serviceType: params.booking.serviceType,
    actualDurationMinutes: Math.max(15, Math.round(params.actualDurationMinutes)),
    serviceEstimate,
    approvedBillsTotalPaise: billsTotal,
    disputedBillsCount,
    finalTotalPaise,
    currency: 'INR',
    locked: params.locked ?? false,
    lockedAtIso: params.lockedAtIso,
  };
}
