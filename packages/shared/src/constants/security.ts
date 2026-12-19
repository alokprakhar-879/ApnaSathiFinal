export const AUTH_COOKIE_NAMES = {
  accessToken: 'saathi_access',
  idToken: 'saathi_id',
  refreshToken: 'saathi_refresh',
  sessionMeta: 'saathi_session_meta',
} as const;

export const TOKEN_LIFETIMES = {
  accessTokenSeconds: 60 * 60, // 60 minutes
  idTokenSeconds: 60 * 60, // 60 minutes
  refreshTokenDays: 365,
  refreshTokenSeconds: 365 * 24 * 60 * 60,
  silentRefreshLeadSeconds: 5 * 60, // refresh 5 min before expiry
} as const;

export const OTP_POLICY = {
  digits: 4,
  expiryMs: 10 * 60 * 1000, // 10 minutes
  maxWrongAttempts: 5,
  lockoutMs: 15 * 60 * 1000, // 15 minutes
} as const;

export const WAF_RATE_LIMITS = {
  globalPer5MinPerIp: 100,
  authAndOtpPer5MinPerIp: 10,
  evaluationWindowSec: 300,
} as const;
