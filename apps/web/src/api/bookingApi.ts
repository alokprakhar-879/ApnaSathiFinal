import type {
  BookingRecord,
  BookingServiceType,
  ElderProfile,
  GeoPoint,
  PaymentMethod,
  PriceBreakdownResult,
  VisitReason,
} from '@saathi/shared';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api';

async function apiJson<T>(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T }> {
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

export interface PlaceSuggestion {
  text: string;
  lat: number;
  lng: number;
  geohash: string;
  source: 'amazon_location' | 'cache' | 'local_fallback';
}

export async function listElders(): Promise<ElderProfile[]> {
  const res = await apiJson<{ elders?: ElderProfile[] }>('/elders', { method: 'GET' });
  return res.ok ? (res.data.elders ?? []) : [];
}

export async function createElder(payload: {
  displayName: string;
  age?: number;
  preferredLanguage: 'en' | 'hi';
}): Promise<{ ok: boolean; elder?: ElderProfile; message?: string }> {
  const res = await apiJson<{ elder?: ElderProfile; message?: string }>('/elders', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return { ok: res.ok, elder: res.data.elder, message: res.data.message };
}

export async function suggestLocations(query: string): Promise<PlaceSuggestion[]> {
  const res = await apiJson<{ suggestions?: PlaceSuggestion[] }>(
    `/location/suggest?q=${encodeURIComponent(query)}`,
    { method: 'GET' },
  );
  return res.ok ? (res.data.suggestions ?? []) : [];
}

export async function reverseGeocodeLocation(
  lat: number,
  lng: number,
): Promise<PlaceSuggestion | null> {
  try {
    const res = await apiJson<{ location?: PlaceSuggestion }>('/location/reverse', {
      method: 'POST',
      body: JSON.stringify({ lat, lng }),
    });
    return res.ok ? (res.data.location ?? null) : null;
  } catch {
    return null;
  }
}

export async function fetchPriceEstimate(payload: {
  serviceType: BookingServiceType;
  durationMinutes?: number;
  distanceKm?: number;
}): Promise<PriceBreakdownResult | null> {
  const res = await apiJson<{ estimate?: PriceBreakdownResult }>('/bookings/estimate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.ok ? (res.data.estimate ?? null) : null;
}

export async function createBookingDraft(payload: {
  forWhom: 'self' | 'elder';
  elderId?: string;
  serviceType: BookingServiceType;
  pickup: GeoPoint;
  destination?: GeoPoint;
  scheduledMode: 'now' | 'scheduled';
  scheduledForIso?: string;
  durationMinutes?: number;
  reasonForVisit?: VisitReason;
  notes?: string;
  paymentMethod: PaymentMethod;
}): Promise<{ ok: boolean; booking?: BookingRecord; message?: string }> {
  const res = await apiJson<{ booking?: BookingRecord; message?: string }>('/bookings', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return { ok: res.ok, booking: res.data.booking, message: res.data.message };
}

export async function requestHelperForBooking(
  bookingId: string,
): Promise<{ ok: boolean; booking?: BookingRecord; message?: string }> {
  const res = await apiJson<{ booking?: BookingRecord; message?: string }>(
    `/bookings/${encodeURIComponent(bookingId)}/request`,
    { method: 'POST', body: '{}' },
  );
  return { ok: res.ok, booking: res.data.booking, message: res.data.message };
}

export async function listMyBookings(): Promise<BookingRecord[]> {
  const res = await apiJson<{ bookings?: BookingRecord[] }>('/bookings', { method: 'GET' });
  return res.ok ? (res.data.bookings ?? []) : [];
}

export async function cancelBooking(
  bookingId: string,
  reason?: string,
): Promise<{ ok: boolean; booking?: BookingRecord; message?: string }> {
  const res = await apiJson<{ booking?: BookingRecord; message?: string }>(
    `/bookings/${encodeURIComponent(bookingId)}/cancel`,
    { method: 'POST', body: JSON.stringify({ reason }) },
  );
  return { ok: res.ok, booking: res.data.booking, message: res.data.message };
}
