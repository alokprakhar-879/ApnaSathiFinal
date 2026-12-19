import type {
  BookingLiveStatusView,
  BookingServiceType,
  IncomingRequestCard,
  SequentialDispatchState,
  VehicleType,
  VolunteerExtendedRecord,
} from '@saathi/shared';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api';

async function volFetch<T>(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T }> {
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

export async function onboardVolunteer(payload: {
  name: string;
  phoneNumber: string;
  isAdultConfirmed: true;
  servicesOffered: BookingServiceType[];
  languages: Array<'en' | 'hi' | 'bho' | 'mai'>;
  vehicle: VehicleType;
  availabilityHours: string;
  locationConsentGiven: true;
}) {
  return volFetch<{ volunteer?: VolunteerExtendedRecord; message?: string }>('/volunteers/onboard', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function getMyVolunteerProfile() {
  return volFetch<{ volunteer?: VolunteerExtendedRecord; effectivelyOnline?: boolean }>(
    '/volunteers/me',
    { method: 'GET' },
  );
}

export async function ackVolunteerGuidance() {
  return volFetch<{ volunteer?: VolunteerExtendedRecord }>('/volunteers/guidance-ack', {
    method: 'POST',
    body: '{}',
  });
}

export async function toggleVolunteerOnline(online: boolean) {
  return volFetch<{ volunteer?: VolunteerExtendedRecord; message?: string }>('/volunteers/online', {
    method: 'POST',
    body: JSON.stringify({ online }),
  });
}

export async function sendVolunteerLocation(lat: number, lng: number, text?: string) {
  return volFetch<{ volunteer?: VolunteerExtendedRecord }>('/volunteers/location', {
    method: 'POST',
    body: JSON.stringify({ lat, lng, text }),
  });
}

export async function pollIncomingRequests() {
  return volFetch<{ requests?: IncomingRequestCard[] }>('/volunteers/requests', {
    method: 'GET',
  });
}

export async function getVolunteerJobs() {
  return volFetch<{
    jobs?: Array<{
      bookingId: string;
      serviceType: BookingServiceType;
      status: string;
      pickupText: string;
      destinationText?: string;
      estimatedEarningPaise: number;
    }>;
  }>('/volunteers/jobs', { method: 'GET' });
}

export async function acceptBooking(bookingId: string, expectedVersion?: number) {
  return volFetch<{ status?: string; message?: string; errorCode?: string }>(
    `/bookings/${encodeURIComponent(bookingId)}/accept`,
    { method: 'POST', body: JSON.stringify({ expectedVersion }) },
  );
}

export async function declineBooking(bookingId: string) {
  return volFetch<{ declined?: boolean }>(`/bookings/${encodeURIComponent(bookingId)}/decline`, {
    method: 'POST',
    body: '{}',
  });
}

export async function volunteerCancelBooking(bookingId: string) {
  return volFetch<{ booking?: unknown }>(`/bookings/${encodeURIComponent(bookingId)}/volunteer-cancel`, {
    method: 'POST',
    body: '{}',
  });
}

export async function getBookingLiveStatus(bookingId: string) {
  return volFetch<{
    statusView?: BookingLiveStatusView;
    dispatchState?: SequentialDispatchState | null;
  }>(`/bookings/${encodeURIComponent(bookingId)}/live-status`, { method: 'GET' });
}

export async function createFamilyShareLink(bookingId: string) {
  return volFetch<{ token?: string; sharePath?: string; expiresAtIso?: string }>(
    `/bookings/${encodeURIComponent(bookingId)}/share`,
    { method: 'POST', body: '{}' },
  );
}

export async function getSharedStatusView(token: string) {
  return volFetch<{ statusView?: BookingLiveStatusView; message?: string }>(
    `/share/${encodeURIComponent(token)}`,
    { method: 'GET' },
  );
}
