import type {
  AdminAnalyticsSnapshot,
  AdminSystemConfig,
  AuditLogEntry,
  BookingRecord,
  ConsentRecord,
  HealthNeedsProfile,
  VolunteerExtendedRecord,
  VolunteerKycSubmission,
} from '@saathi/shared';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api';

async function apiCall<T>(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T;
  return { ok: res.ok, status: res.status, data };
}

export async function presignKycUpload(
  docKind: 'gov_id' | 'selfie',
  contentType: 'image/jpeg' | 'image/png' | 'image/webp',
  sizeBytes: number,
) {
  return apiCall<{ s3Key: string; uploadUrl: string }>('/volunteers/kyc/presign', {
    method: 'POST',
    body: JSON.stringify({ docKind, contentType, sizeBytes }),
  });
}

export async function submitVolunteerKyc(payload: {
  idDocumentS3Key: string;
  selfieS3Key: string;
  localReferenceName: string;
  localReferencePhone: string;
  volunteerAgreementAccepted: true;
}) {
  return apiCall<{ submission?: VolunteerKycSubmission; status?: string }>(
    '/volunteers/kyc/submit',
    { method: 'POST', body: JSON.stringify(payload) },
  );
}

export async function adminListPendingVolunteers() {
  return apiCall<{
    queue?: Array<{ volunteer: VolunteerExtendedRecord; kyc: VolunteerKycSubmission | null }>;
  }>('/admin/volunteers/pending', { method: 'GET' });
}

export async function adminViewVolunteerDocs(volunteerId: string) {
  return apiCall<{ kyc: VolunteerKycSubmission; idDocumentUrl: string; selfieUrl: string }>(
    `/admin/volunteers/${encodeURIComponent(volunteerId)}/docs`,
    { method: 'GET' },
  );
}

export async function adminDecideVolunteer(
  volunteerId: string,
  decision: 'VERIFIED' | 'REJECTED',
  reason?: string,
) {
  return apiCall(`/admin/volunteers/${encodeURIComponent(volunteerId)}/decision`, {
    method: 'POST',
    body: JSON.stringify({ decision, reason }),
  });
}

export async function adminListLiveBookings() {
  return apiCall<{ bookings?: BookingRecord[]; alerts?: BookingRecord[] }>(
    '/admin/bookings/live',
    { method: 'GET' },
  );
}

export async function adminListReports() {
  return apiCall<{
    reports?: Array<{ reportId: string; bookingId: string; category: string; description: string }>;
    billDisputes?: Array<{ billId: string; bookingId: string; label: string; disputeReason?: string }>;
    doorFlags?: Array<{ bookingId: string; flagReason?: string }>;
  }>('/admin/reports', { method: 'GET' });
}

export async function adminResolveCase(
  caseId: string,
  action: 'close_only' | 'suspend_volunteer' | 'block_volunteer' | 'refund_payment',
  notes: string,
  extra?: { bookingId?: string; volunteerId?: string },
) {
  return apiCall(`/admin/reports/${encodeURIComponent(caseId)}/resolve`, {
    method: 'POST',
    body: JSON.stringify({ action, notes, ...extra }),
  });
}

export async function adminListVolunteers() {
  return apiCall<{ volunteers?: VolunteerExtendedRecord[] }>('/admin/users', { method: 'GET' });
}

export async function adminGetConfig() {
  return apiCall<AdminSystemConfig>('/admin/config', { method: 'GET' });
}

export async function adminUpdatePricing(payload: {
  countryCode: string;
  zone: string;
  errandFlatPaise: number;
  hospitalBasePaise: number;
  hospitalBaseHours: number;
  hospitalExtraHourPaise: number;
  fullDayFlatPaise: number;
  fullDayMaxHours: number;
  commissionBasisPoints: number;
}) {
  return apiCall('/admin/config/pricing', { method: 'PUT', body: JSON.stringify(payload) });
}

export async function adminGetAnalytics() {
  return apiCall<{ analytics?: AdminAnalyticsSnapshot }>('/admin/analytics', { method: 'GET' });
}

export async function adminGetAuditLogs() {
  return apiCall<{ auditLogs?: AuditLogEntry[] }>('/admin/audit-logs', { method: 'GET' });
}

export async function getHealthNeedsProfile() {
  return apiCall<{ profile?: HealthNeedsProfile | null }>('/profile/health-needs', {
    method: 'GET',
  });
}

export async function saveHealthNeedsProfile(payload: {
  consentGiven: boolean;
  age?: number;
  mobilityNeeds?: string;
  allergies?: string;
  regularMedicines?: string;
  preferredDoctorOrHospital?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
}) {
  return apiCall<{ profile?: HealthNeedsProfile }>('/profile/health-needs', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function deleteHealthNeedsProfile() {
  return apiCall('/profile/health-needs', { method: 'DELETE' });
}

export async function getConsents() {
  return apiCall<{ consents?: ConsentRecord }>('/privacy/consents', { method: 'GET' });
}

export async function updateConsents(payload: Partial<ConsentRecord>) {
  return apiCall<{ consents?: ConsentRecord }>('/privacy/consents', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function exportMyData() {
  return apiCall<Record<string, unknown>>('/privacy/export', { method: 'GET' });
}

export async function deleteMyAccount() {
  return apiCall<{ deleted?: boolean; retainedExceptions?: string[] }>('/privacy/delete-account', {
    method: 'POST',
    body: '{}',
  });
}
