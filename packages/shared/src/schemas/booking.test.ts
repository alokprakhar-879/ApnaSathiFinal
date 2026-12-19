import { describe, expect, it } from 'vitest';
import { CreateBookingSchema, CreateElderSchema } from './booking.js';

describe('booking zod schemas', () => {
  it('allows errand without destination for self', () => {
    const res = CreateBookingSchema.safeParse({
      forWhom: 'self',
      serviceType: 'errand',
      pickup: { text: 'Kankarbagh, Patna', lat: 25.5941, lng: 85.1376 },
      scheduledMode: 'now',
      paymentMethod: 'cash',
    });
    expect(res.success).toBe(true);
  });

  it('requires destination for hospital visit', () => {
    const res = CreateBookingSchema.safeParse({
      forWhom: 'self',
      serviceType: 'hospital',
      pickup: { text: 'Kankarbagh, Patna', lat: 25.5941, lng: 85.1376 },
      scheduledMode: 'now',
      paymentMethod: 'upi',
    });
    expect(res.success).toBe(false);
  });

  it('requires elderId when booking for a parent', () => {
    const res = CreateBookingSchema.safeParse({
      forWhom: 'elder',
      serviceType: 'errand',
      pickup: { text: 'Kankarbagh, Patna', lat: 25.5941, lng: 85.1376 },
      scheduledMode: 'now',
      paymentMethod: 'cash',
    });
    expect(res.success).toBe(false);
  });

  it('validates elder profile creation', () => {
    expect(CreateElderSchema.safeParse({ displayName: 'Maa', preferredLanguage: 'hi' }).success).toBe(
      true,
    );
    expect(CreateElderSchema.safeParse({ displayName: 'M' }).success).toBe(false);
  });
});
