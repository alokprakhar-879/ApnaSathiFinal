import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import {
  type DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  UpdateCommand,
} from '@aws-sdk/lib-dynamodb';
import type { OtpAuditEntry, OtpRecord } from '@saathi/shared';
import type { OtpRepository } from '@saathi/shared/otp';

function isConditionalCheckFailed(err: unknown): boolean {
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
 * DynamoDB implementation of OtpRepository storing OTP records and immutable audit entries
 * in a single-table (pk/sk) or dedicated audit table with TTL.
 */
export class DynamoOtpRepository implements OtpRepository {
  constructor(
    private readonly docClient: DynamoDBDocumentClient,
    private readonly tableName: string,
  ) {}

  async saveRecord(record: OtpRecord): Promise<void> {
    const ttlEpochSec = Math.ceil((record.expiresAtMs + 24 * 60 * 60 * 1000) / 1000);
    await this.docClient.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: `OTP#${record.otpId}`,
          sk: 'META',
          ...record,
          ttlEpochSec,
        },
      }),
    );
  }

  async getRecord(otpId: string): Promise<OtpRecord | null> {
    const res = await this.docClient.send(
      new GetCommand({
        TableName: this.tableName,
        Key: { pk: `OTP#${otpId}`, sk: 'META' },
        ConsistentRead: true,
      }),
    );

    if (!res.Item) {
      return null;
    }

    return {
      otpId: String(res.Item.otpId),
      subjectKey: String(res.Item.subjectKey),
      purpose: res.Item.purpose as OtpRecord['purpose'],
      hmacHash: String(res.Item.hmacHash),
      salt: String(res.Item.salt),
      issuedAtMs: Number(res.Item.issuedAtMs),
      expiresAtMs: Number(res.Item.expiresAtMs),
      wrongAttempts: Number(res.Item.wrongAttempts),
      lockedUntilMs: res.Item.lockedUntilMs === null ? null : Number(res.Item.lockedUntilMs),
      usedAtMs: res.Item.usedAtMs === null ? null : Number(res.Item.usedAtMs),
    };
  }

  async markUsedIfUnused(otpId: string, usedAtMs: number): Promise<boolean> {
    try {
      await this.docClient.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `OTP#${otpId}`, sk: 'META' },
          UpdateExpression: 'SET usedAtMs = :usedAtMs',
          ConditionExpression: 'attribute_exists(pk) AND usedAtMs = :nullVal',
          ExpressionAttributeValues: {
            ':usedAtMs': usedAtMs,
            ':nullVal': null,
          },
        }),
      );
      return true;
    } catch (err) {
      if (isConditionalCheckFailed(err)) {
        return false;
      }
      throw err;
    }
  }

  async recordFailedAttempt(
    otpId: string,
    expectedPreviousWrongAttempts: number,
    newWrongAttempts: number,
    lockedUntilMs: number | null,
  ): Promise<boolean> {
    try {
      await this.docClient.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: `OTP#${otpId}`, sk: 'META' },
          UpdateExpression:
            'SET wrongAttempts = :newWrongAttempts, lockedUntilMs = :lockedUntilMs',
          ConditionExpression:
            'attribute_exists(pk) AND wrongAttempts = :expectedPrev AND usedAtMs = :nullVal',
          ExpressionAttributeValues: {
            ':newWrongAttempts': newWrongAttempts,
            ':lockedUntilMs': lockedUntilMs,
            ':expectedPrev': expectedPreviousWrongAttempts,
            ':nullVal': null,
          },
        }),
      );
      return true;
    } catch (err) {
      if (isConditionalCheckFailed(err)) {
        return false;
      }
      throw err;
    }
  }

  async appendAudit(entry: OtpAuditEntry): Promise<void> {
    // Keep audit logs for 90 days
    const ttlEpochSec = Math.ceil(entry.timestampMs / 1000) + 90 * 24 * 60 * 60;
    await this.docClient.send(
      new PutCommand({
        TableName: this.tableName,
        Item: {
          pk: `OTP_AUDIT#${entry.otpId}`,
          sk: `${entry.timestampMs}#${entry.auditId}`,
          ...entry,
          ttlEpochSec,
        },
      }),
    );
  }
}
