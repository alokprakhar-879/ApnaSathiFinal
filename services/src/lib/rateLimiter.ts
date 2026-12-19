import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  type DynamoDBDocumentClient,
  GetCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';

export interface RateLimitPolicy {
  maxAttempts: number;
  windowSeconds: number;
  lockSeconds: number;
}

export interface RateLimitDecision {
  allowed: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
  lockedUntilEpochSec: number | null;
}

export interface RateLimitDocClient {
  send(command: GetCommand | UpdateCommand): Promise<{
    Attributes?: Record<string, unknown>;
    Item?: Record<string, unknown>;
  }>;
}

function isConditionalCheckFailure(err: unknown): boolean {
  if (err instanceof ConditionalCheckFailedException) {
    return true;
  }
  return (
    typeof err === 'object' &&
    err !== null &&
    'name' in err &&
    (err as { name?: string }).name === 'ConditionalCheckFailedException'
  );
}

/**
 * Reusable DynamoDB-backed rate limiter with TTL and atomic conditional updates
 * so concurrent requests cannot race past the configured limit.
 */
export class DynamoRateLimiter {
  constructor(
    private readonly docClient: DynamoDBDocumentClient | RateLimitDocClient,
    private readonly tableName: string,
    private readonly nowEpochSec: () => number = () => Math.floor(Date.now() / 1000),
  ) {}

  async consumeAttempt(
    key: string,
    policy: RateLimitPolicy,
    retried = false,
  ): Promise<RateLimitDecision> {
    if (policy.maxAttempts < 1 || policy.windowSeconds < 1) {
      throw new RangeError('maxAttempts and windowSeconds must be positive integers');
    }

    const now = this.nowEpochSec();
    const pk = `RATE#${key}`;
    const windowCutoff = now - policy.windowSeconds;
    const ttlEpochSec = now + Math.max(policy.windowSeconds, policy.lockSeconds) + 60;

    // 1. Atomic increment within active window (or initialize new key)
    try {
      const res = await this.docClient.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk },
          UpdateExpression:
            'SET attempts = if_not_exists(attempts, :zero) + :one, ' +
            'windowStartEpochSec = if_not_exists(windowStartEpochSec, :now), ' +
            'ttlEpochSec = :ttl',
          ConditionExpression:
            '(attribute_not_exists(lockedUntilEpochSec) OR lockedUntilEpochSec <= :now) AND ' +
            '(attribute_not_exists(windowStartEpochSec) OR windowStartEpochSec > :windowCutoff) AND ' +
            '(attribute_not_exists(attempts) OR attempts < :maxAttempts)',
          ExpressionAttributeValues: {
            ':zero': 0,
            ':one': 1,
            ':now': now,
            ':ttl': ttlEpochSec,
            ':windowCutoff': windowCutoff,
            ':maxAttempts': policy.maxAttempts,
          },
          ReturnValues: 'ALL_NEW',
        }),
      );

      const attempts = Number(res.Attributes?.attempts ?? 1);
      return {
        allowed: true,
        remainingAttempts: Math.max(0, policy.maxAttempts - attempts),
        retryAfterSeconds: 0,
        lockedUntilEpochSec: null,
      };
    } catch (err) {
      if (!isConditionalCheckFailure(err)) {
        throw err;
      }
    }

    // 2. If previous window expired and not locked, atomically reset window
    try {
      await this.docClient.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk },
          UpdateExpression:
            'SET attempts = :one, windowStartEpochSec = :now, ttlEpochSec = :ttl REMOVE lockedUntilEpochSec',
          ConditionExpression:
            '(attribute_not_exists(lockedUntilEpochSec) OR lockedUntilEpochSec <= :now) AND ' +
            'windowStartEpochSec <= :windowCutoff',
          ExpressionAttributeValues: {
            ':one': 1,
            ':now': now,
            ':ttl': ttlEpochSec,
            ':windowCutoff': windowCutoff,
          },
          ReturnValues: 'ALL_NEW',
        }),
      );

      return {
        allowed: true,
        remainingAttempts: Math.max(0, policy.maxAttempts - 1),
        retryAfterSeconds: 0,
        lockedUntilEpochSec: null,
      };
    } catch (err) {
      if (!isConditionalCheckFailure(err)) {
        throw err;
      }
    }

    // 3. Attempt to apply lock atomically if limit was reached without an active lock
    if (policy.lockSeconds > 0) {
      const lockUntil = now + policy.lockSeconds;
      const lockTtl = lockUntil + 60;
      try {
        await this.docClient.send(
          new UpdateCommand({
            TableName: this.tableName,
            Key: { pk },
            UpdateExpression: 'SET lockedUntilEpochSec = :lockUntil, ttlEpochSec = :lockTtl',
            ConditionExpression:
              'attribute_exists(pk) AND ' +
              '(attribute_not_exists(lockedUntilEpochSec) OR lockedUntilEpochSec <= :now) AND ' +
              'attempts >= :maxAttempts AND windowStartEpochSec > :windowCutoff',
            ExpressionAttributeValues: {
              ':lockUntil': lockUntil,
              ':lockTtl': lockTtl,
              ':now': now,
              ':maxAttempts': policy.maxAttempts,
              ':windowCutoff': windowCutoff,
            },
            ReturnValues: 'ALL_NEW',
          }),
        );

        return {
          allowed: false,
          remainingAttempts: 0,
          retryAfterSeconds: policy.lockSeconds,
          lockedUntilEpochSec: lockUntil,
        };
      } catch (err) {
        if (!isConditionalCheckFailure(err)) {
          throw err;
        }
      }
    }

    // 4. Read current state to report accurate retry-after
    const current = await this.docClient.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk },
        ConsistentRead: true,
      }),
    );

    const item = current.Item;
    if (!item && !retried) {
      return this.consumeAttempt(key, policy, true);
    }

    const lockedUntil =
      typeof item?.lockedUntilEpochSec === 'number' ? item.lockedUntilEpochSec : null;
    if (lockedUntil !== null && lockedUntil > now) {
      return {
        allowed: false,
        remainingAttempts: 0,
        retryAfterSeconds: Math.max(1, lockedUntil - now),
        lockedUntilEpochSec: lockedUntil,
      };
    }

    const windowStart =
      typeof item?.windowStartEpochSec === 'number' ? item.windowStartEpochSec : now;
    const retryAfter = Math.max(1, windowStart + policy.windowSeconds - now);
    return {
      allowed: false,
      remainingAttempts: 0,
      retryAfterSeconds: retryAfter,
      lockedUntilEpochSec: null,
    };
  }

  async resetKey(key: string): Promise<void> {
    const now = this.nowEpochSec();
    await this.docClient.send(
      new UpdateCommand({
        TableName: this.tableName,
        Key: { pk: `RATE#${key}` },
        UpdateExpression:
          'SET attempts = :zero, windowStartEpochSec = :now, ttlEpochSec = :ttl REMOVE lockedUntilEpochSec',
        ExpressionAttributeValues: {
          ':zero': 0,
          ':now': now,
          ':ttl': now + 60,
        },
      }),
    );
  }
}
