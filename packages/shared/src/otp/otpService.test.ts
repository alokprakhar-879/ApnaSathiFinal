import { describe, expect, it } from 'vitest';
import { OTP_POLICY } from '../constants/security.js';
import { InMemoryOtpRepository, OtpService } from './otpService.js';

const TEST_SECRET = 'test-otp-hmac-secret-minimum-32-chars!!';

function createClock(startMs = 1_700_000_000_000) {
  let current = startMs;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
}

describe('OtpService', () => {
  it('stores only salted HMAC hash (never plain OTP) and verifies a valid 4-digit OTP once', async () => {
    const repo = new InMemoryOtpRepository();
    const clock = createClock();
    const service = new OtpService(repo, () => TEST_SECRET, clock.now);

    const issued = await service.issueOtp({
      subjectKey: 'booking:bk-101',
      purpose: 'door_confirmation',
      actorId: 'elder-1',
    });

    expect(issued.plainCode).toMatch(/^\d{4}$/);
    const stored = repo.records.get(issued.otpId);
    expect(stored).toBeDefined();
    expect(stored?.hmacHash).not.toContain(issued.plainCode);
    expect(stored?.salt).toHaveLength(32);
    expect(JSON.stringify(stored)).not.toContain(`"${issued.plainCode}"`);

    const verifyOk = await service.verifyOtp({
      otpId: issued.otpId,
      candidateCode: issued.plainCode,
      actorId: 'volunteer-9',
    });

    expect(verifyOk.valid).toBe(true);
    expect(verifyOk.outcome).toBe('VERIFIED');
    expect(repo.auditLog.map((a) => a.outcome)).toEqual(['ISSUED', 'VERIFIED']);
  });

  it('rejects replay of an already used OTP (single use)', async () => {
    const repo = new InMemoryOtpRepository();
    const clock = createClock();
    const service = new OtpService(repo, () => TEST_SECRET, clock.now);

    const issued = await service.issueOtp({
      subjectKey: 'booking:bk-102',
      purpose: 'door_confirmation',
    });

    const first = await service.verifyOtp({
      otpId: issued.otpId,
      candidateCode: issued.plainCode,
    });
    expect(first.valid).toBe(true);

    const replay = await service.verifyOtp({
      otpId: issued.otpId,
      candidateCode: issued.plainCode,
    });
    expect(replay.valid).toBe(false);
    expect(replay.outcome).toBe('ALREADY_USED');
    expect(repo.auditLog.at(-1)?.outcome).toBe('ALREADY_USED');
  });

  it('expires after 10 minutes', async () => {
    const repo = new InMemoryOtpRepository();
    const clock = createClock();
    const service = new OtpService(repo, () => TEST_SECRET, clock.now);

    const issued = await service.issueOtp({
      subjectKey: 'booking:bk-103',
      purpose: 'door_confirmation',
    });

    clock.advance(OTP_POLICY.expiryMs + 1);

    const res = await service.verifyOtp({
      otpId: issued.otpId,
      candidateCode: issued.plainCode,
    });
    expect(res.valid).toBe(false);
    expect(res.outcome).toBe('EXPIRED');
    expect(repo.auditLog.at(-1)?.outcome).toBe('EXPIRED');
  });

  it('locks for 15 minutes after 5 wrong attempts and logs every attempt', async () => {
    const repo = new InMemoryOtpRepository();
    const clock = createClock();
    const service = new OtpService(repo, () => TEST_SECRET, clock.now);

    const issued = await service.issueOtp({
      subjectKey: 'booking:bk-104',
      purpose: 'door_confirmation',
    });
    const wrongCode = issued.plainCode === '0000' ? '9999' : '0000';

    for (let i = 1; i <= 4; i++) {
      const attempt = await service.verifyOtp({
        otpId: issued.otpId,
        candidateCode: wrongCode,
        ipAddress: '203.0.113.10',
      });
      expect(attempt.valid).toBe(false);
      expect(attempt.outcome).toBe('INVALID_CODE');
      expect(attempt.remainingAttempts).toBe(5 - i);
    }

    const fifth = await service.verifyOtp({
      otpId: issued.otpId,
      candidateCode: wrongCode,
      ipAddress: '203.0.113.10',
    });
    expect(fifth.valid).toBe(false);
    expect(fifth.outcome).toBe('LOCKED');
    expect(fifth.remainingAttempts).toBe(0);
    expect(fifth.retryAfterSeconds).toBe(900);

    // Even the real code must be blocked while locked
    clock.advance(60_000);
    const duringLock = await service.verifyOtp({
      otpId: issued.otpId,
      candidateCode: issued.plainCode,
      ipAddress: '203.0.113.10',
    });
    expect(duringLock.valid).toBe(false);
    expect(duringLock.outcome).toBe('LOCKED');
    expect(duringLock.retryAfterSeconds).toBe(840);

    // Verify every single attempt was written to the audit log
    expect(repo.auditLog.map((e) => e.outcome)).toEqual([
      'ISSUED',
      'INVALID_CODE',
      'INVALID_CODE',
      'INVALID_CODE',
      'INVALID_CODE',
      'LOCKED',
      'LOCKED',
    ]);
  });

  it('rejects non-4-digit candidate codes without crashing constant-time comparison', async () => {
    const repo = new InMemoryOtpRepository();
    const clock = createClock();
    const service = new OtpService(repo, () => TEST_SECRET, clock.now);

    const issued = await service.issueOtp({
      subjectKey: 'booking:bk-105',
      purpose: 'phone_login',
    });

    const res = await service.verifyOtp({
      otpId: issued.otpId,
      candidateCode: 'abcd',
    });
    expect(res.valid).toBe(false);
    expect(res.outcome).toBe('INVALID_CODE');
    expect(res.remainingAttempts).toBe(4);
  });
});
