import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { DynamoSaathiRepository } from '../lib/saathiRepository.js';

/**
 * Dev-only helper script to mark a volunteer VERIFIED until the Part 5 Admin panel exists.
 * Usage:
 *   VOLUNTEER_ID=vol-patna-04 APP_TABLE_NAME=saathi-dev-app npx tsx services/src/seed/verifyVolunteer.ts
 */
async function main() {
  const volunteerId = process.env.VOLUNTEER_ID;
  const tableName = process.env.APP_TABLE_NAME ?? 'saathi-dev-app';
  if (!volunteerId) {
    throw new Error('Set VOLUNTEER_ID env var');
  }
  const ddbDoc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const repo = new DynamoSaathiRepository(ddbDoc, tableName);
  const existing = await repo.listVolunteersByStatus('pending');
  const target = existing.find((v) => v.volunteerId === volunteerId);
  if (!target) {
    throw new Error(`Pending volunteer not found: ${volunteerId}`);
  }
  await repo.saveVolunteer({
    ...target,
    status: 'verified',
    updatedAtIso: new Date().toISOString(),
  });
  await repo.writeAuditLog({
    entityType: 'VOLUNTEER',
    entityId: volunteerId,
    actorId: 'dev-verify-script',
    action: 'VOLUNTEER_VERIFIED_DEV',
    timestampIso: new Date().toISOString(),
  });
  console.info(`Verified volunteer ${volunteerId} in ${tableName}`);
}

void main();
