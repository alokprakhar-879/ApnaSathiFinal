import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { OTP_POLICY } from '../constants/security.js';
import type {
  OtpAttemptOutcome,
  OtpAuditEntry,
  OtpPurpose,
  OtpRecord,
  OtpVerificationResult,
} from '../types/otp.js';

export interface OtpRepository {
  saveRecord(record: OtpRecord): Promise<void>;
  getRecord(otpId: string): Promise<OtpRecord | null>;
  /**
   * Atomically updates wrongAttempts / lockedUntilMs or marks the OTP used.
   * Returns false if an optimistic/conditional constraint failed (e.g. concurrent single-use race).
   */
  markUsedIfUnused(otpId: string, usedAtMs: number): Promise<boolean>;
  recordFailedAttempt(
    otpId: string,
    expectedPreviousWrongAttempts: number,
    newWrongAttempts: number,
    lockedUntilMs: number | null,
  ): Promise<boolean>;
  appendAudit(entry: OtpAuditEntry): Promise<void>;
}

export interface IssueOtpParams {
  subjectKey: string;
  purpose: OtpPurpose;
  actorId?: string;
  ipAddress?: string;
  ttlMs?: number;
}

export interface IssuedOtp {
  otpId: string;
  /** Returned ONLY to the delivery channel (e.g. elder SMS/screen); never persisted in plain text. */
  plainCode: string;
  expiresAtMs: number;
}

export interface VerifyOtpParams {
  otpId: string;
  candidateCode: string;
  actorId?: string;
  ipAddress?: string;
}

export function generateFourDigitOtp(): string {
  const num = randomInt(0, 10000);
  return String(num).padStart(OTP_POLICY.digits, '0');
}

export function hashOtpCode(
  pepperSecret: string,
  otpId: string,
  saltHex: string,
  code: string,
): string {
  if (!pepperSecret || pepperSecret.length < 16) {
    throw new Error('OTP HMAC secret must be configured and at least 16 characters');
  }
  return createHmac('sha256', pepperSecret)
    .update(`${otpId}:${saltHex}:${code}`)
    .digest('hex');
}

export function constantTimeHexEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length) {
    return false;
  }
  const aBuf = Buffer.from(aHex, 'hex');
  const bBuf = Buffer.from(bHex, 'hex');
  if (aBuf.length === 0 || aBuf.length !== bBuf.length) {
    return false;
  }
  return timingSafeEqual(aBuf, bBuf);
}

export class OtpService {
  constructor(
    private readonly repo: OtpRepository,
    private readonly getHmacSecret: () => Promise<string> | string,
    private readonly nowMs: () => number = () => Date.now(),
  ) {}

  async issueOtp(params: IssueOtpParams): Promise<IssuedOtp> {
    const now = this.nowMs();
    const otpId = randomUUID();
    const plainCode = generateFourDigitOtp();
    const salt = randomBytes(16).toString('hex');
    const secret = await this.getHmacSecret();
    const hmacHash = hashOtpCode(secret, otpId, salt, plainCode);
    const expiresAtMs = now + (params.ttlMs ?? OTP_POLICY.expiryMs);

    const record: OtpRecord = {
      otpId,
      subjectKey: params.subjectKey,
      purpose: params.purpose,
      hmacHash,
      salt,
      issuedAtMs: now,
      expiresAtMs,
      wrongAttempts: 0,
      lockedUntilMs: null,
      usedAtMs: null,
    };

    await this.repo.saveRecord(record);
    await this.emitAudit({
      otpId,
      subjectKey: params.subjectKey,
      purpose: params.purpose,
      outcome: 'ISSUED',
      timestampMs: now,
      actorId: params.actorId,
      ipAddress: params.ipAddress,
      wrongAttemptsAfter: 0,
      lockedUntilMs: null,
    });

    return { otpId, plainCode, expiresAtMs };
  }

  async verifyOtp(params: VerifyOtpParams): Promise<OtpVerificationResult> {
    const now = this.nowMs();
    const record = await this.repo.getRecord(params.otpId);

    if (!record) {
      await this.emitAudit({
        otpId: params.otpId,
        subjectKey: 'unknown',
        purpose: 'door_confirmation',
        outcome: 'NOT_FOUND',
        timestampMs: now,
        actorId: params.actorId,
        ipAddress: params.ipAddress,
        wrongAttemptsAfter: 0,
        lockedUntilMs: null,
      });
      return {
        valid: false,
        outcome: 'NOT_FOUND',
        remainingAttempts: 0,
        retryAfterSeconds: 0,
        lockedUntilMs: null,
      };
    }

    if (record.usedAtMs !== null) {
      await this.emitAudit({
        otpId: record.otpId,
        subjectKey: record.subjectKey,
        purpose: record.purpose,
        outcome: 'ALREADY_USED',
        timestampMs: now,
        actorId: params.actorId,
        ipAddress: params.ipAddress,
        wrongAttemptsAfter: record.wrongAttempts,
        lockedUntilMs: record.lockedUntilMs,
      });
      return {
        valid: false,
        outcome: 'ALREADY_USED',
        remainingAttempts: 0,
        retryAfterSeconds: 0,
        lockedUntilMs: null,
      };
    }

    if (record.lockedUntilMs !== null && now < record.lockedUntilMs) {
      const retryAfterSeconds = Math.ceil((record.lockedUntilMs - now) / 1000);
      await this.emitAudit({
        otpId: record.otpId,
        subjectKey: record.subjectKey,
        purpose: record.purpose,
        outcome: 'LOCKED',
        timestampMs: now,
        actorId: params.actorId,
        ipAddress: params.ipAddress,
        wrongAttemptsAfter: record.wrongAttempts,
        lockedUntilMs: record.lockedUntilMs,
      });
      return {
        valid: false,
        outcome: 'LOCKED',
        remainingAttempts: 0,
        retryAfterSeconds,
        lockedUntilMs: record.lockedUntilMs,
      };
    }

    if (now > record.expiresAtMs) {
      await this.emitAudit({
        otpId: record.otpId,
        subjectKey: record.subjectKey,
        purpose: record.purpose,
        outcome: 'EXPIRED',
        timestampMs: now,
        actorId: params.actorId,
        ipAddress: params.ipAddress,
        wrongAttemptsAfter: record.wrongAttempts,
        lockedUntilMs: record.lockedUntilMs,
      });
      return {
        valid: false,
        outcome: 'EXPIRED',
        remainingAttempts: 0,
        retryAfterSeconds: 0,
        lockedUntilMs: null,
      };
    }

    const normalizedCandidate = params.candidateCode.trim();
    const isFourDigits = /^\d{4}$/.test(normalizedCandidate);
    const secret = await this.getHmacSecret();
    const candidateHash = isFourDigits
      ? hashOtpCode(secret, record.otpId, record.salt, normalizedCandidate)
      : '';

    const matches = isFourDigits && constantTimeHexEqual(candidateHash, record.hmacHash);

    if (matches) {
      const marked = await this.repo.markUsedIfUnused(record.otpId, now);
      if (!marked) {
        await this.emitAudit({
          otpId: record.otpId,
          subjectKey: record.subjectKey,
          purpose: record.purpose,
          outcome: 'ALREADY_USED',
          timestampMs: now,
          actorId: params.actorId,
          ipAddress: params.ipAddress,
          wrongAttemptsAfter: record.wrongAttempts,
          lockedUntilMs: record.lockedUntilMs,
        });
        return {
          valid: false,
          outcome: 'ALREADY_USED',
          remainingAttempts: 0,
          retryAfterSeconds: 0,
          lockedUntilMs: null,
        };
      }

      await this.emitAudit({
        otpId: record.otpId,
        subjectKey: record.subjectKey,
        purpose: record.purpose,
        outcome: 'VERIFIED',
        timestampMs: now,
        actorId: params.actorId,
        ipAddress: params.ipAddress,
        wrongAttemptsAfter: record.wrongAttempts,
        lockedUntilMs: null,
      });
      return {
        valid: true,
        outcome: 'VERIFIED',
        remainingAttempts: Math.max(0, OTP_POLICY.maxWrongAttempts - record.wrongAttempts),
        retryAfterSeconds: 0,
        lockedUntilMs: null,
      };
    }

    // Wrong attempt handling
    const effectivePreviousAttempts =
      record.lockedUntilMs !== null && now >= record.lockedUntilMs ? 0 : record.wrongAttempts;
    const nextWrongAttempts = effectivePreviousAttempts + 1;
    const shouldLock = nextWrongAttempts >= OTP_POLICY.maxWrongAttempts;
    const lockedUntilMs = shouldLock ? now + OTP_POLICY.lockoutMs : null;

    await this.repo.recordFailedAttempt(
      record.otpId,
      record.wrongAttempts,
      nextWrongAttempts,
      lockedUntilMs,
    );

    const outcome: OtpAttemptOutcome = shouldLock ? 'LOCKED' : 'INVALID_CODE';
    const remainingAttempts = Math.max(0, OTP_POLICY.maxWrongAttempts - nextWrongAttempts);
    const retryAfterSeconds = shouldLock ? Math.ceil(OTP_POLICY.lockoutMs / 1000) : 0;

    await this.emitAudit({
      otpId: record.otpId,
      subjectKey: record.subjectKey,
      purpose: record.purpose,
      outcome,
      timestampMs: now,
      actorId: params.actorId,
      ipAddress: params.ipAddress,
      wrongAttemptsAfter: nextWrongAttempts,
      lockedUntilMs,
    });

    return {
      valid: false,
      outcome,
      remainingAttempts,
      retryAfterSeconds,
      lockedUntilMs,
    };
  }

  private async emitAudit(entry: Omit<OtpAuditEntry, 'auditId'>): Promise<void> {
    await this.repo.appendAudit({
      auditId: randomUUID(),
      ...entry,
    });
  }
}

export class InMemoryOtpRepository implements OtpRepository {
  readonly records = new Map<string, OtpRecord>();
  readonly auditLog: OtpAuditEntry[] = [];

  async saveRecord(record: OtpRecord): Promise<void> {
    this.records.set(record.otpId, { ...record });
  }

  async getRecord(otpId: string): Promise<OtpRecord | null> {
    const rec = this.records.get(otpId);
    return rec ? { ...rec } : null;
  }

  async markUsedIfUnused(otpId: string, usedAtMs: number): Promise<boolean> {
    const rec = this.records.get(otpId);
    if (!rec || rec.usedAtMs !== null) {
      return false;
    }
    this.records.set(otpId, { ...rec, usedAtMs });
    return true;
  }

  async recordFailedAttempt(
    otpId: string,
    expectedPreviousWrongAttempts: number,
    newWrongAttempts: number,
    lockedUntilMs: number | null,
  ): Promise<boolean> {
    const rec = this.records.get(otpId);
    if (!rec || rec.wrongAttempts !== expectedPreviousWrongAttempts || rec.usedAtMs !== null) {
      return false;
    }
    this.records.set(otpId, {
      ...rec,
      wrongAttempts: newWrongAttempts,
      lockedUntilMs,
    });
    return true;
  }

  async appendAudit(entry: OtpAuditEntry): Promise<void> {
    this.auditLog.push({ ...entry });
  }
}
