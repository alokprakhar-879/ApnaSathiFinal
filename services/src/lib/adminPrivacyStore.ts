import {
  DEFAULT_DISPATCH_CONFIG,
  EMERGENCY_HELPLINES_CONFIG,
  INDIA_DEFAULT_PRICING_CONFIG,
  type AdminConfigVersionedPricing,
  type ConsentRecord,
  type DispatchConfig,
  type EmergencyHelpline,
  type HealthNeedsProfile,
  type VolunteerKycSubmission,
} from '@saathi/shared';

export interface ResolvedCaseRecord {
  caseId: string;
  caseType: 'report' | 'bill_dispute' | 'door_flag';
  notes: string;
  action: 'close_only' | 'suspend_volunteer' | 'block_volunteer' | 'refund_payment';
  resolvedByAdminId: string;
  resolvedAtIso: string;
}

export class InMemoryAdminPrivacyStore {
  readonly kycByVolunteer = new Map<string, VolunteerKycSubmission>();
  readonly kycPresigns = new Map<string, { volunteerId: string; expiresAtMs: number }>();
  readonly healthByUser = new Map<string, HealthNeedsProfile>();
  readonly consentsByUser = new Map<string, ConsentRecord>();
  readonly deletedUsers = new Set<string>();
  readonly resolvedCases = new Map<string, ResolvedCaseRecord>();
  readonly pricingHistory: AdminConfigVersionedPricing[] = [
    {
      version: 1,
      config: INDIA_DEFAULT_PRICING_CONFIG,
      updatedByAdminId: 'system-seed',
      updatedAtIso: INDIA_DEFAULT_PRICING_CONFIG.updatedAtIso,
    },
  ];
  dispatchConfig: DispatchConfig = { ...DEFAULT_DISPATCH_CONFIG };
  emergencyNumbers: EmergencyHelpline[] = [...EMERGENCY_HELPLINES_CONFIG];
  localHospitalHelpline = { name: 'PMCH Patna Emergency Desk', number: '0612-2300088' };
}
