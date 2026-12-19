import { describe, expect, it } from 'vitest';
import {
  ALL_BOOKING_STATUSES,
  BOOKING_ALLOWED_TRANSITIONS,
  canTransitionBooking,
  InvalidBookingTransitionError,
  transitionBookingStatus,
} from './stateMachine.js';

describe('Booking status state machine', () => {
  it('exhaustively enforces every allowed and every forbidden transition across all 9x9 pairs', () => {
    for (const from of ALL_BOOKING_STATUSES) {
      const allowedSet = new Set(BOOKING_ALLOWED_TRANSITIONS[from]);
      for (const to of ALL_BOOKING_STATUSES) {
        const expected = allowedSet.has(to);
        expect(canTransitionBooking(from, to), `${from} -> ${to}`).toBe(expected);

        const booking = {
          status: from,
          version: 1,
          updatedAtIso: '2026-01-01T00:00:00.000Z',
        };

        if (expected) {
          const next = transitionBookingStatus(booking, to, '2026-01-01T00:05:00.000Z');
          expect(next.status).toBe(to);
          expect(next.version).toBe(2);
          expect(next.updatedAtIso).toBe('2026-01-01T00:05:00.000Z');
        } else {
          expect(() => transitionBookingStatus(booking, to)).toThrow(InvalidBookingTransitionError);
        }
      }
    }
  });

  it('prevents backward moves and moves out of terminal states', () => {
    expect(canTransitionBooking('ACCEPTED', 'SEARCHING')).toBe(false);
    expect(canTransitionBooking('IN_PROGRESS', 'CANCELLED')).toBe(false);
    expect(canTransitionBooking('COMPLETED', 'IN_PROGRESS')).toBe(false);
    expect(canTransitionBooking('CANCELLED', 'SEARCHING')).toBe(false);
    expect(canTransitionBooking('NO_VOLUNTEER_FOUND', 'SEARCHING')).toBe(false);
  });
});
