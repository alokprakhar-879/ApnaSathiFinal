import type {
  BillItem,
  ChatMessageRecord,
  PaymentRecord,
  PdfReceiptRecord,
  VisitChecklistItem,
  VisitFinalBreakdown,
  VisitStateRecord,
} from '@saathi/shared';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api';

async function visitFetch<T>(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T }> {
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

export interface VisitDetailsPayload {
  booking: {
    id: string;
    status: string;
    serviceType: 'errand' | 'hospital' | 'fullday';
    pickup: { text: string; lat: number; lng: number; geohash: string };
    destination?: { text: string; lat: number; lng: number; geohash: string };
    paymentMethod: 'cash' | 'upi';
    elderName?: string;
    version: number;
  };
  assignedVolunteer: {
    volunteerId: string;
    name: string;
    verifiedBadge: true;
    rating: number;
    lastLocation?: { lat: number; lng: number };
  } | null;
  visit: VisitStateRecord;
  bills: BillItem[];
  breakdown: VisitFinalBreakdown | null;
  payment: PaymentRecord | null;
  receipt: PdfReceiptRecord | null;
  summary: { summaryText: string; language: 'en' | 'hi'; source: string } | null;
  doorOtpForFamily: { code: string; expiresAtMs: number } | null;
}

export async function getVisitDetails(bookingId: string) {
  return visitFetch<VisitDetailsPayload>(`/bookings/${encodeURIComponent(bookingId)}/visit-details`, {
    method: 'GET',
  });
}

export async function advanceVisitStatus(
  bookingId: string,
  toStatus: 'ON_THE_WAY' | 'ARRIVED' | 'COMPLETED',
) {
  return visitFetch<{ booking?: unknown; visit?: VisitStateRecord; message?: string }>(
    `/bookings/${encodeURIComponent(bookingId)}/visit-status`,
    { method: 'POST', body: JSON.stringify({ toStatus }) },
  );
}

export async function updateChecklistItem(
  bookingId: string,
  itemId: VisitChecklistItem['id'],
  done: boolean,
) {
  return visitFetch<{ visit?: VisitStateRecord }>(
    `/bookings/${encodeURIComponent(bookingId)}/checklist`,
    { method: 'POST', body: JSON.stringify({ itemId, done }) },
  );
}

export async function confirmHelperAtDoor(bookingId: string, confirmed: boolean, reason?: string) {
  return visitFetch<{ confirmed?: boolean; code?: string; blocked?: boolean }>(
    `/bookings/${encodeURIComponent(bookingId)}/door-confirm`,
    { method: 'POST', body: JSON.stringify({ confirmed, reason }) },
  );
}

export async function verifyDoorOtp(bookingId: string, code: string) {
  return visitFetch<{
    verified?: boolean;
    remainingAttempts?: number;
    retryAfterSeconds?: number;
    message?: string;
  }>(`/bookings/${encodeURIComponent(bookingId)}/door-verify-otp`, {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
}

export async function presignBillUpload(
  bookingId: string,
  contentType: 'image/jpeg' | 'image/png' | 'image/webp',
  sizeBytes: number,
) {
  return visitFetch<{ s3Key: string; uploadUrl: string }>(
    `/bookings/${encodeURIComponent(bookingId)}/bills/presign`,
    { method: 'POST', body: JSON.stringify({ contentType, sizeBytes }) },
  );
}

export async function addBillItem(
  bookingId: string,
  payload: {
    label: string;
    amountPaise: number;
    s3Key: string;
    contentType: 'image/jpeg' | 'image/png' | 'image/webp';
    sizeBytes: number;
    photoPreviewUrl?: string;
  },
) {
  return visitFetch<{ bill?: BillItem }>(`/bookings/${encodeURIComponent(bookingId)}/bills`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function disputeBillItem(bookingId: string, billId: string, reason: string) {
  return visitFetch<{ bill?: BillItem }>(
    `/bookings/${encodeURIComponent(bookingId)}/bills/${encodeURIComponent(billId)}/dispute`,
    { method: 'POST', body: JSON.stringify({ reason }) },
  );
}

export async function markCashReceived(bookingId: string) {
  return visitFetch<{ payment?: PaymentRecord }>(
    `/bookings/${encodeURIComponent(bookingId)}/pay/cash-received`,
    { method: 'POST', body: '{}' },
  );
}

export async function confirmCashPayment(bookingId: string) {
  return visitFetch<{ payment?: PaymentRecord; receipt?: PdfReceiptRecord; summaryText?: string }>(
    `/bookings/${encodeURIComponent(bookingId)}/pay/cash-confirm`,
    { method: 'POST', body: '{}' },
  );
}

export async function createUpiTestOrder(bookingId: string) {
  return visitFetch<{
    order?: { orderId: string; amountPaise: number; keyId: string; mode: 'test' };
    payment?: PaymentRecord;
  }>(`/bookings/${encodeURIComponent(bookingId)}/pay/upi-order`, {
    method: 'POST',
    body: '{}',
  });
}

export async function fetchReceiptAndSummary(bookingId: string) {
  return visitFetch<{ receipt?: PdfReceiptRecord; summaryText?: string }>(
    `/bookings/${encodeURIComponent(bookingId)}/receipt`,
    { method: 'GET' },
  );
}

export async function submitProblemReport(
  bookingId: string,
  category: 'safety' | 'billing' | 'conduct' | 'delay' | 'other',
  description: string,
) {
  return visitFetch(`/bookings/${encodeURIComponent(bookingId)}/report`, {
    method: 'POST',
    body: JSON.stringify({ category, description }),
  });
}

export async function submitVolunteerRating(
  bookingId: string,
  stars: number,
  comment: string,
  addToFavourites: boolean,
) {
  return visitFetch(`/bookings/${encodeURIComponent(bookingId)}/rating`, {
    method: 'POST',
    body: JSON.stringify({ stars, comment, addToFavourites }),
  });
}

export async function getVisitChat(bookingId: string) {
  return visitFetch<{ messages?: ChatMessageRecord[] }>(
    `/bookings/${encodeURIComponent(bookingId)}/chat`,
    { method: 'GET' },
  );
}

export async function sendVisitChat(bookingId: string, text: string) {
  return visitFetch<{ message?: ChatMessageRecord }>(
    `/bookings/${encodeURIComponent(bookingId)}/chat`,
    { method: 'POST', body: JSON.stringify({ text }) },
  );
}

export async function getVolunteerEarnings() {
  return visitFetch<{
    cashTotalPaise: number;
    onlineTotalPaise: number;
    weeklyTotalPaise: number;
    monthlyTotalPaise: number;
    bookings: Array<{ bookingId: string; method: 'cash' | 'upi'; amountPaise: number; paidAtIso: string }>;
  }>('/volunteers/earnings', { method: 'GET' });
}
