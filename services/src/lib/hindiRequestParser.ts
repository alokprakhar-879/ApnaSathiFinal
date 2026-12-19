import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import { ParsedHindiResultSchema, type ParsedHindiResult } from '@saathi/shared';

export interface HindiParserConfig {
  enabled: boolean;
  modelId: string;
}

/**
 * Optional Amazon Bedrock helper that parses a free-text/dictated Hindi request
 * into a structured draft (service type, place, time, reason) behind a feature flag.
 * The frontend MUST always show the parsed draft for user confirmation before saving.
 */
export async function parseHindiRequestWithBedrock(
  text: string,
  config: HindiParserConfig,
  client: BedrockRuntimeClient = new BedrockRuntimeClient({}),
): Promise<ParsedHindiResult | null> {
  if (!config.enabled) {
    return null;
  }

  const prompt = [
    'You convert a Hindi or Hinglish elder-care booking request into strict JSON only.',
    'Never invent medical advice. Allowed serviceType values: errand, hospital, fullday, or null.',
    'Allowed reasonForVisit values: check_up, dialysis, physiotherapy, other, or null.',
    'Allowed scheduledMode values: now, scheduled, or null.',
    'Return ONLY JSON matching: {"serviceType":..., "pickupText":..., "destinationText":..., "scheduledMode":..., "scheduledHint":..., "reasonForVisit":..., "confidence":"high"|"medium"|"low"}',
    `User request: ${text}`,
  ].join('\n');

  const res = await client.send(
    new InvokeModelCommand({
      modelId: config.modelId,
      contentType: 'application/json',
      accept: 'application/json',
      body: JSON.stringify({
        anthropic_version: 'bedrock-2023-05-31',
        max_tokens: 256,
        temperature: 0,
        messages: [{ role: 'user', content: prompt }],
      }),
    }),
  );

  const raw = JSON.parse(new TextDecoder().decode(res.body)) as {
    content?: Array<{ text?: string }>;
  };
  const jsonText = raw.content?.[0]?.text ?? '{}';
  const parsed = JSON.parse(jsonText) as unknown;
  return ParsedHindiResultSchema.parse(parsed);
}
