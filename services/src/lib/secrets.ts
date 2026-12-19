import { GetSecretValueCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';

const secretCache = new Map<string, { value: string; fetchedAtMs: number }>();
const CACHE_TTL_MS = 5 * 60 * 1000;

export async function getSecretValue(
  secretArnOrEnvFallback: { secretArn?: string; devFallback?: string },
  client: SecretsManagerClient = new SecretsManagerClient({}),
): Promise<string> {
  if (!secretArnOrEnvFallback.secretArn) {
    if (secretArnOrEnvFallback.devFallback) {
      return secretArnOrEnvFallback.devFallback;
    }
    throw new Error('Secret ARN not configured');
  }

  const cached = secretCache.get(secretArnOrEnvFallback.secretArn);
  if (cached && Date.now() - cached.fetchedAtMs < CACHE_TTL_MS) {
    return cached.value;
  }

  const res = await client.send(
    new GetSecretValueCommand({ SecretId: secretArnOrEnvFallback.secretArn }),
  );
  if (!res.SecretString) {
    throw new Error(`Secret ${secretArnOrEnvFallback.secretArn} has no SecretString`);
  }

  secretCache.set(secretArnOrEnvFallback.secretArn, {
    value: res.SecretString,
    fetchedAtMs: Date.now(),
  });
  return res.SecretString;
}
