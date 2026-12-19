import type { PaymentMethod, Paise } from './money.js';

export type BookingServiceType = 'errand' | 'hospital' | 'fullday';

export type BookingStatus =
  | 'DRAFT'
  | 'SEARCHING'
  | 'ACCEPTED'
  | 'ON_THE_WAY'
  | 'ARRIVED'
  | 'IN_PROGRESS'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_VOLUNTEER_FOUND';

export type VisitReason = 'check_up' | 'dialysis' | 'physiotherapy' | 'other';

export type VolunteerVerificationStatus = 'pending' | 'verified' | 'suspended';

export interface GeoPoint {
  text: string;
  lat: number;
  lng: number;
  geohash: string;
}

export interface UserProfile {
  userId: string;
  name: string;
  email?: string;
  phoneNumber?: string;
  preferredLanguage: 'en' | 'hi';
  role: 'client' | 'family' | 'volunteer' | 'admin';
  createdAtIso: string;
  updatedAtIso: string;
}

export interface ElderProfile {
  elderId: string;
  ownerUserId: string;
  displayName: string;
  age?: number;
  preferredLanguage: 'en' | 'hi';
  notes?: string;
  defaultPickup?: GeoPoint;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface VolunteerProfile {
  volunteerId: string;
  name: string;
  phoneMasked: string;
  status: VolunteerVerificationStatus;
  servicesOffered: BookingServiceType[];
  languages: Array<'en' | 'hi' | 'bho' | 'mai'>;
  online: boolean;
  lastLocation?: GeoPoint;
  geohashPrefix5?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface PriceBreakdownResult {
  currency: 'INR';
  serviceType: BookingServiceType;
  estimatedDurationMinutes: number;
  basePaise: Paise;
  extraHoursCount: number;
  extraHoursPaise: Paise;
  distanceKm: number;
  distancePaise: Paise;
  waitingMinutes: number;
  waitingPaise: Paise;
  surchargePaise: Paise;
  subtotalPaise: Paise;
  commissionBasisPoints: number;
  commissionPaise: Paise;
  totalPaise: Paise;
  receiptsExtraNoteKey: 'pricing.receiptsExtraNote';
}

export interface PricingConfig {
  countryCode: string; // e.g. 'IN'
  zone: string; // e.g. 'default' or 'patna'
  currency: 'INR';
  errandFlatPaise: number; // Rs 80 = 8000
  hospitalBasePaise: number; // Rs 200 = 20000
  hospitalBaseHours: number; // 2 hours
  hospitalExtraHourPaise: number; // Rs 60 = 6000
  fullDayFlatPaise: number; // Rs 600 = 60000
  fullDayMaxHours: number; // 8 hours
  distanceEnabled: boolean;
  distancePerKmPaise: number;
  waitingEnabled: boolean;
  waitingPerHourPaise: number;
  surchargeEnabled: boolean;
  surchargeBasisPoints: number;
  surchargeFlatPaise: number;
  commissionBasisPoints: number; // 0 by default (0%)
  updatedAtIso: string;
}

export interface BookingRecord {
  id: string;
  createdBy: string;
  forWhom: 'self' | 'elder';
  elderId?: string;
  elderName?: string;
  serviceType: BookingServiceType;
  pickup: GeoPoint;
  destination?: GeoPoint;
  scheduledMode: 'now' | 'scheduled';
  scheduledForIso?: string;
  reasonForVisit?: VisitReason;
  notes?: string;
  status: BookingStatus;
  priceEstimate: PriceBreakdownResult;
  currency: 'INR';
  paymentMethod: PaymentMethod;
  assignedVolunteerId?: string;
  version: number;
  cancellationReason?: string;
  dispatchIntentRecordedAtIso?: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface AuditLogEntry {
  auditId: string;
  entityType: 'USER' | 'ELDER' | 'VOLUNTEER' | 'BOOKING' | 'CONFIG';
  entityId: string;
  actorId: string;
  action: string;
  timestampIso: string;
  details?: Record<string, unknown>;
}
