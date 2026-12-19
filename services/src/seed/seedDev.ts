import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import {
  createDevSeedElders,
  createDevSeedVolunteers,
  EMERGENCY_HELPLINES_CONFIG,
  INDIA_DEFAULT_PRICING_CONFIG,
} from '@saathi/shared';
import { DynamoSaathiRepository } from '../lib/saathiRepository.js';

/**
 * Dev seed script for DynamoDB single-table app data:
 * - India PricingConfig (INR in paise)
 * - India EmergencyNumbers config (112, 108)
 * - 2 sample elders (Maa, Papa) under SEED_OWNER_USER_ID
 * - 5 sample volunteers around Patna, Bihar (fake names & coordinates)
 *
 * Usage:
 *   APP_TABLE_NAME=saathi-dev-app AWS_REGION=ap-south-1 npx tsx services/src/seed/seedDev.ts
 */
async function main() {
  const tableName = process.env.APP_TABLE_NAME ?? 'saathi-dev-app';
  const ownerUserId = process.env.SEED_OWNER_USER_ID ?? 'dev-family-user-01';
  const ddbDoc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const repo = new DynamoSaathiRepository(ddbDoc, tableName);

  await repo.savePricingConfig(INDIA_DEFAULT_PRICING_CONFIG);
  await repo.saveEmergencyNumbers('IN', EMERGENCY_HELPLINES_CONFIG);

  const elders = createDevSeedElders(ownerUserId);
  for (const elder of elders) {
    await repo.createElder(elder);
  }

  const volunteers = createDevSeedVolunteers();
  for (const vol of volunteers) {
    await repo.saveVolunteer(vol);
  }

  await repo.writeAuditLog({
    entityType: 'CONFIG',
    entityId: 'DEV_SEED',
    actorId: 'seed-script',
    action: 'SEED_DEV_COMPLETED',
    timestampIso: new Date().toISOString(),
    details: { elders: elders.length, volunteers: volunteers.length },
  });

  console.info(`Seeded ${tableName}: pricing, emergency numbers (112/108), ${elders.length} elders, ${volunteers.length} volunteers.`);
}

void main();
