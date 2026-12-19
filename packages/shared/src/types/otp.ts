export type OtpPurpose = 'door_confirmation' | 'phone_login';

export type OtpAttemptOutcome =
  | 'ISSUED'
  | 'VERIFIED'
  | 'INVALID_CODE'
  | 'EXPIRED'
  | 'LOCKED'
  | 'ALREADY_USED'
  | 'NOT_FOUND';

export interface OtpRecord {
  otpId: string;
  subjectKey: string;
  purpose: OtpPurpose;
  /** Hex-encoded HMAC-SHA256(pepper, `${otpId}:${salt}:${code}`) */
  hmacHash: string;
  /** Hex-encoded per-OTP random salt */
  salt: string;
  issuedAtMs: number;
  expiresAtMs: number;
  wrongAttempts: number;
  lockedUntilMs: number | null;
  usedAtMs: number | null;
}

export interface OtpAuditEntry {
  auditId: string;
  otpId: string;
  subjectKey: string;
  purpose: OtpPurpose;
  outcome: OtpAttemptOutcome;
  timestampMs: number;
  actorId?: string;
  ipAddress?: string;
  wrongAttemptsAfter: number;
  lockedUntilMs: number | null;
}

export interface OtpVerificationResult {
  valid: boolean;
  outcome: OtpAttemptOutcome;
  remainingAttempts: number;
  retryAfterSeconds: number;
  lockedUntilMs: number | null;
}
