import type { AuthIntent, SessionState } from '@saathi/shared';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '/api';

async function apiFetch<T>(path: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const data = (await res.json().catch(() => ({}))) as T;
  return { status: res.status, data };
}

export async function fetchGoogleLoginUrl(): Promise<{ url: string; retryAfterSeconds?: number }> {
  const { status, data } = await apiFetch<{
    url?: string;
    retryAfterSeconds?: number;
    message?: string;
  }>('/auth/login-url', { method: 'GET' });
  if (status === 429) {
    return { url: '', retryAfterSeconds: data.retryAfterSeconds ?? 300 };
  }
  if (status >= 400 || !data.url) {
    throw new Error(data.message ?? 'Failed to start sign-in');
  }
  return { url: data.url };
}

const inFlightAuthExchanges = new Map<string, Promise<SessionState>>();

export async function exchangeAuthCode(code: string, state: string): Promise<SessionState> {
  const key = `${state}:${code}`;
  const existing = inFlightAuthExchanges.get(key);
  if (existing) {
    return existing;
  }

  const req = (async () => {
    const { status, data } = await apiFetch<SessionState>('/auth/callback', {
      method: 'POST',
      body: JSON.stringify({ code, state }),
    });
    if (status >= 400 || !data.authenticated) {
      throw new Error('Callback failed');
    }
    return data;
  })().finally(() => {
    inFlightAuthExchanges.delete(key);
  });

  inFlightAuthExchanges.set(key, req);
  return req;
}

export async function fetchSession(): Promise<SessionState> {
  const { status, data } = await apiFetch<SessionState>('/auth/session', { method: 'GET' });
  if (status === 401) {
    return {
      authenticated: false,
      user: null,
      errorCode: data.errorCode ?? 'SESSION_REVOKED',
    };
  }
  return data;
}

export async function refreshSession(): Promise<SessionState> {
  const { status, data } = await apiFetch<SessionState>('/auth/refresh', { method: 'POST' });
  if (status === 401) {
    return {
      authenticated: false,
      user: null,
      errorCode: data.errorCode ?? 'SESSION_REVOKED',
    };
  }
  return data;
}

export async function saveUserIntent(intent: AuthIntent): Promise<SessionState> {
  const { status, data } = await apiFetch<SessionState>('/auth/intent', {
    method: 'POST',
    body: JSON.stringify({ intent }),
  });
  if (status >= 400) {
    throw new Error('Failed to save intent');
  }
  return data;
}

export async function logoutThisDevice(): Promise<void> {
  await apiFetch('/auth/logout', { method: 'POST' });
}

export async function logoutEverywhere(): Promise<void> {
  await apiFetch('/auth/logout-all', { method: 'POST' });
}

export async function startPhoneOtp(phoneNumber: string): Promise<{
  ok: boolean;
  otpId?: string;
  devOtpPreview?: string;
  retryAfterSeconds?: number;
}> {
  const { status, data } = await apiFetch<{
    otpId?: string;
    devOtpPreview?: string;
    retryAfterSeconds?: number;
  }>('/auth/phone/start', {
    method: 'POST',
    body: JSON.stringify({ phoneNumber }),
  });
  if (status === 429) {
    return { ok: false, retryAfterSeconds: data.retryAfterSeconds ?? 300 };
  }
  if (status >= 400 || !data.otpId) {
    return { ok: false };
  }
  return { ok: true, otpId: data.otpId, devOtpPreview: data.devOtpPreview };
}

export async function verifyPhoneOtp(
  otpId: string,
  phoneNumber: string,
  code: string,
): Promise<{
  ok: boolean;
  session?: SessionState;
  remainingAttempts?: number;
  retryAfterSeconds?: number;
}> {
  const { status, data } = await apiFetch<
    SessionState & { remainingAttempts?: number; retryAfterSeconds?: number }
  >('/auth/phone/verify', {
    method: 'POST',
    body: JSON.stringify({ otpId, phoneNumber, code }),
  });

  if (status >= 400 || !data.authenticated) {
    return {
      ok: false,
      remainingAttempts: data.remainingAttempts,
      retryAfterSeconds: data.retryAfterSeconds,
    };
  }
  return { ok: true, session: data };
}
