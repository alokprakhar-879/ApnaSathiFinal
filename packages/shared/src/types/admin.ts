import type { BookingServiceType, PricingConfig } from './domain.js';
import type { DispatchConfig, VolunteerAntiAbuseStats } from './dispatch.js';
import type { EmergencyHelpline } from '../constants/emergency.js';

export type ExtendedVolunteerStatus =
  | 'pending'
  | 'verified'
  | 'rejected'
  | 'suspended'
  | 'blocked';

export interface RekognitionCheckSuggestion {
  similarityScore: number; // 0-100
  suggestedPass: boolean; // >= 80
  checkedAtIso: string;
  textractExtracted?: {
    extractedName?: string;
    extractedIdLast4?: string;
  };
}

export interface VolunteerKycSubmission {
  volunteerId: string;
  idDocumentS3Key: string;
  selfieS3Key: string;
  localReferenceName: string;
  localReferencePhone: string;
  backgroundCheckStubStatus: 'not_supported_yet' | 'pending_external';
  rekognition?: RekognitionCheckSuggestion;
  submittedAtIso: string;
  reviewedByAdminId?: string;
  reviewedAtIso?: string;
  rejectionReason?: string;
}

export interface HealthNeedsProfile {
  userId: string;
  consentGiven: boolean;
  consentUpdatedAtIso: string;
  age?: number;
  mobilityNeeds?: string;
  preferredLanguage?: 'en' | 'hi';
  allergies?: string;
  regularMedicines?: string;
  preferredDoctorOrHospital?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  updatedAtIso: string;
}

export interface ConsentRecord {
  userId: string;
  termsVersion: string;
  termsAccepted: boolean;
  privacyVersion: string;
  privacyAccepted: boolean;
  volunteerAgreementVersion?: string;
  volunteerAgreementAccepted?: boolean;
  healthProfileConsent: boolean;
  locationTrackingConsent: boolean;
  marketingConsent: boolean;
  updatedAtIso: string;
}

export interface AdminConfigVersionedPricing {
  version: number;
  config: PricingConfig;
  updatedByAdminId: string;
  updatedAtIso: string;
}

export interface AdminAnalyticsSnapshot {
  totalBookings: number;
  requestsPerDay: number;
  averageTimeToAcceptSeconds: number;
  acceptanceRatePercent: number;
  completionRatePercent: number;
  averageRating: number;
  totalRevenuePaise: number;
  cashRevenuePaise: number;
  onlineRevenuePaise: number;
  noVolunteerFoundRatePercent: number;
}

export interface AdminUserSummary {
  volunteerId?: string;
  userId: string;
  name: string;
  status: ExtendedVolunteerStatus;
  servicesOffered: BookingServiceType[];
  rating: number;
  completedVisits: number;
  stats: VolunteerAntiAbuseStats;
}

export interface AdminSystemConfig {
  pricing: AdminConfigVersionedPricing;
  dispatch: DispatchConfig;
  emergencyNumbers: EmergencyHelpline[];
  localHospitalHelpline: { name: string; number: string };
}
