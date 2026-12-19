import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { GetCommand, type UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { describe, expect, it } from 'vitest';
import { DynamoRateLimiter, type RateLimitDocClient } from './rateLimiter.js';

/**
 * In-memory atomic DynamoDB simulator that faithfully enforces ConditionExpressions
 * used by DynamoRateLimiter so parallel Promise.all calls exercise real race conditions.
 */
class AtomicInMemoryRateTable implements RateLimitDocClient {
  readonly rows = new Map<string, Record<string, unknown>>();

  async send(command: GetCommand | UpdateCommand): Promise<{
    Attributes?: Record<string, unknown>;
    Item?: Record<string, unknown>;
  }> {
    if (command instanceof GetCommand) {
      const pk = String(command.input.Key?.pk);
      const item = this.rows.get(pk);
      return { Item: item ? { ...item } : undefined };
    }

    const pk = String(command.input.Key?.pk);
    const existing = this.rows.get(pk);
    const vals = command.input.ExpressionAttributeValues ?? {};
    const cond = command.input.ConditionExpression ?? '';
    const update = command.input.UpdateExpression ?? '';

    // Evaluate condition atomically (single-threaded JS microtask turn)
    if (cond) {
      const now = Number(vals[':now']);
      const windowCutoff = Number(vals[':windowCutoff']);
      const maxAttempts = Number(vals[':maxAttempts']);

      const lockedUntil = existing?.lockedUntilEpochSec as number | undefined;
      const windowStart = existing?.windowStartEpochSec as number | undefined;
      const attempts = existing?.attempts as number | undefined;

      const notLocked = lockedUntil === undefined || lockedUntil <= now;

      if (cond.includes('attribute_exists(pk)')) {
        const ok =
          existing !== undefined &&
          notLocked &&
          (attempts ?? 0) >= maxAttempts &&
          (windowStart ?? 0) > windowCutoff;
        if (!ok) {
          throw new ConditionalCheckFailedException({ message: 'Condition failed', $metadata: {} });
        }
      } else if (cond.includes('attempts < :maxAttempts')) {
        const windowActive = windowStart === undefined || windowStart > windowCutoff;
        const underLimit = attempts === undefined || attempts < maxAttempts;
        if (!(notLocked && windowActive && underLimit)) {
          throw new ConditionalCheckFailedException({ message: 'Condition failed', $metadata: {} });
        }
      } else if (cond.includes('windowStartEpochSec <= :windowCutoff')) {
        const expired = windowStart !== undefined && windowStart <= windowCutoff;
        if (!(notLocked && expired)) {
          throw new ConditionalCheckFailedException({ message: 'Condition failed', $metadata: {} });
        }
      }
    }

    const next: Record<string, unknown> = existing ? { ...existing } : { pk };

    if (update.includes('if_not_exists(attempts')) {
      next.attempts = (typeof next.attempts === 'number' ? next.attempts : 0) + 1;
      if (next.windowStartEpochSec === undefined) {
        next.windowStartEpochSec = vals[':now'];
      }
      next.ttlEpochSec = vals[':ttl'];
    } else if (update.includes('SET attempts = :one')) {
      next.attempts = 1;
      next.windowStartEpochSec = vals[':now'];
      next.ttlEpochSec = vals[':ttl'];
      delete next.lockedUntilEpochSec;
    } else if (update.includes('SET lockedUntilEpochSec = :lockUntil')) {
      next.lockedUntilEpochSec = vals[':lockUntil'];
      next.ttlEpochSec = vals[':lockTtl'];
    } else if (update.includes('SET attempts = :zero')) {
      next.attempts = 0;
      next.windowStartEpochSec = vals[':now'];
      next.ttlEpochSec = vals[':ttl'];
      delete next.lockedUntilEpochSec;
    }

    this.rows.set(pk, next);
    return { Attributes: { ...next } };
  }
}

describe('DynamoRateLimiter', () => {
  it('allows up to maxAttempts, locks for lockSeconds, and resets after lock + window expire', async () => {
    let now = 1_700_000_000;
    const db = new AtomicInMemoryRateTable();
    const limiter = new DynamoRateLimiter(db, 'saathi-dev-rate-limits', () => now);
    const policy = { maxAttempts: 3, windowSeconds: 300, lockSeconds: 900 };

    const r1 = await limiter.consumeAttempt('ip:198.51.100.2', policy);
    expect(r1).toEqual({
      allowed: true,
      remainingAttempts: 2,
      retryAfterSeconds: 0,
      lockedUntilEpochSec: null,
    });

    const r2 = await limiter.consumeAttempt('ip:198.51.100.2', policy);
    expect(r2.remainingAttempts).toBe(1);

    const r3 = await limiter.consumeAttempt('ip:198.51.100.2', policy);
    expect(r3).toEqual({
      allowed: true,
      remainingAttempts: 0,
      retryAfterSeconds: 0,
      lockedUntilEpochSec: null,
    });

    // 4th attempt triggers lock
    const r4 = await limiter.consumeAttempt('ip:198.51.100.2', policy);
    expect(r4.allowed).toBe(false);
    expect(r4.retryAfterSeconds).toBe(900);
    expect(r4.lockedUntilEpochSec).toBe(now + 900);

    // 100s later still locked
    now += 100;
    const r5 = await limiter.consumeAttempt('ip:198.51.100.2', policy);
    expect(r5.allowed).toBe(false);
    expect(r5.retryAfterSeconds).toBe(800);

    // After lock + window expire, attempts reset cleanly
    now += 801;
    const r6 = await limiter.consumeAttempt('ip:198.51.100.2', policy);
    expect(r6.allowed).toBe(true);
    expect(r6.remainingAttempts).toBe(2);
  });

  it('prevents parallel requests from bypassing the limit', async () => {
    const now = 1_700_000_000;
    const db = new AtomicInMemoryRateTable();
    const limiter = new DynamoRateLimiter(db, 'saathi-dev-rate-limits', () => now);
    const policy = { maxAttempts: 5, windowSeconds: 300, lockSeconds: 900 };

    const results = await Promise.all(
      Array.from({ length: 20 }, () => limiter.consumeAttempt('booking:bk-999', policy)),
    );

    const allowedCount = results.filter((r) => r.allowed).length;
    const blockedCount = results.filter((r) => !r.allowed).length;

    expect(allowedCount).toBe(5);
    expect(blockedCount).toBe(15);
  });
});
