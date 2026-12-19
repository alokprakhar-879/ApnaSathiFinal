import { describe, expect, it } from 'vitest';
import {
  calculatePriceEstimate,
  INDIA_DEFAULT_PRICING_CONFIG,
  renderNotificationMessage,
  toPaise,
  type BillItem,
  type BookingRecord,
} from '../index.js';
import { assertPaymentTransition, calculateFinalVisitAmount } from './finalAmount.js';

function makeBooking(): BookingRecord {
  return {
    id: 'bk-final-1',
    createdBy: 'u1',
    forWhom: 'elder',
    elderId: 'e1',
    elderName: 'Maa',
    serviceType: 'hospital',
    pickup: { text: 'Kankarbagh', lat: 25.59, lng: 85.13, geohash: 'tus9977' },
    destination: { text: 'PMCH', lat: 25.62, lng: 85.16, geohash: 'tus9cbh' },
    scheduledMode: 'now',
    status: 'IN_PROGRESS',
    priceEstimate: calculatePriceEstimate(INDIA_DEFAULT_PRICING_CONFIG, {
      serviceType: 'hospital',
      durationMinutes: 120,
    }),
    currency: 'INR',
    paymentMethod: 'upi',
    assignedVolunteerId: 'v1',
    version: 5,
    createdAtIso: '2026-12-18T10:00:00Z',
    updatedAtIso: '2026-12-18T10:00:00Z',
  };
}

describe('Final amount & payment state machine', () => {
  it('recalculates actual duration (3h 10m -> 2 extra hrs = Rs 320) plus approved bills only', () => {
    const bills: BillItem[] = [
      {
        billId: 'b1',
        bookingId: 'bk-final-1',
        label: 'Medicines (prescription)',
        amountPaise: toPaise(45000),
        s3Key: 'bills/bk-final-1/b1.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 120000,
        addedByVolunteerId: 'v1',
        addedAtIso: '2026-12-18T11:30:00Z',
        disputed: false,
      },
      {
        billId: 'b2',
        bookingId: 'bk-final-1',
        label: 'Disputed cab',
        amountPaise: toPaise(15000),
        s3Key: 'bills/bk-final-1/b2.jpg',
        contentType: 'image/jpeg',
        sizeBytes: 90000,
        addedByVolunteerId: 'v1',
        addedAtIso: '2026-12-18T12:00:00Z',
        disputed: true,
        disputeReason: 'Walked instead',
      },
    ];

    const res = calculateFinalVisitAmount({
      booking: makeBooking(),
      helperName: 'Ramesh',
      pricingConfig: INDIA_DEFAULT_PRICING_CONFIG,
      actualDurationMinutes: 190, // 3h 10m -> 2 extra hours above 2h base = 20000 + 12000 = 32000
      bills,
    });

    expect(res.serviceEstimate.totalPaise).toBe(32000);
    expect(res.approvedBillsTotalPaise).toBe(45000);
    expect(res.disputedBillsCount).toBe(1);
    expect(res.finalTotalPaise).toBe(77000); // Rs 770.00
  });

  it('enforces payment state machine transitions', () => {
    expect(() => assertPaymentTransition('PENDING', 'PAID')).not.toThrow();
    expect(() => assertPaymentTransition('PENDING', 'FAILED')).not.toThrow();
    expect(() => assertPaymentTransition('FAILED', 'PAID')).not.toThrow();
    expect(() => assertPaymentTransition('PAID', 'REFUNDED')).not.toThrow();
    expect(() => assertPaymentTransition('REFUNDED', 'PAID')).toThrow();
    expect(() => assertPaymentTransition('PAID', 'PENDING')).toThrow();
  });

  it('renders Hindi and English notification templates without phone numbers', () => {
    const en = renderNotificationMessage('ARRIVED', 'en', {
      bookingId: 'bk-1',
      helperName: 'Ramesh',
    });
    const hi = renderNotificationMessage('ARRIVED', 'hi', {
      bookingId: 'bk-1',
      helperName: 'रमेश',
    });
    expect(en.subject).toContain('Ramesh');
    expect(hi.body).toContain('ओटीपी');
    expect(en.body).not.toMatch(/\+91\d{10}/);
  });
});
