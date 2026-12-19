import type { BookingStatus } from '../types/domain.js';

export const ALL_BOOKING_STATUSES: readonly BookingStatus[] = [
  'DRAFT',
  'SEARCHING',
  'ACCEPTED',
  'ON_THE_WAY',
  'ARRIVED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_VOLUNTEER_FOUND',
] as const;

/**
 * Forward-only booking status state machine.
 * Status may ONLY move forward along these allowed edges.
 */
export const BOOKING_ALLOWED_TRANSITIONS: Readonly<
  Record<BookingStatus, readonly BookingStatus[]>
> = {
  DRAFT: ['SEARCHING', 'CANCELLED'],
  SEARCHING: ['ACCEPTED', 'CANCELLED', 'NO_VOLUNTEER_FOUND'],
  ACCEPTED: ['ON_THE_WAY', 'CANCELLED'],
  ON_THE_WAY: ['ARRIVED', 'CANCELLED'],
  ARRIVED: ['IN_PROGRESS', 'CANCELLED'],
  IN_PROGRESS: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_VOLUNTEER_FOUND: [],
} as const;

export const TERMINAL_BOOKING_STATUSES: readonly BookingStatus[] = [
  'COMPLETED',
  'CANCELLED',
  'NO_VOLUNTEER_FOUND',
] as const;

export function canTransitionBooking(from: BookingStatus, to: BookingStatus): boolean {
  const allowed = BOOKING_ALLOWED_TRANSITIONS[from];
  return allowed.includes(to);
}

export class InvalidBookingTransitionError extends Error {
  constructor(
    public readonly fromStatus: BookingStatus,
    public readonly toStatus: BookingStatus,
  ) {
    super(`Forbidden booking transition: ${fromStatus} -> ${toStatus}`);
    this.name = 'InvalidBookingTransitionError';
  }
}

export function assertTransitionAllowed(from: BookingStatus, to: BookingStatus): void {
  if (!canTransitionBooking(from, to)) {
    throw new InvalidBookingTransitionError(from, to);
  }
}

/**
 * Pure reusable transition function used by API handlers and DynamoDB conditional updates.
 */
export function transitionBookingStatus<T extends { status: BookingStatus; version: number; updatedAtIso: string }>(
  booking: T,
  toStatus: BookingStatus,
  nowIso: string = new Date().toISOString(),
): T {
  assertTransitionAllowed(booking.status, toStatus);
  return {
    ...booking,
    status: toStatus,
    version: booking.version + 1,
    updatedAtIso: nowIso,
  };
}
