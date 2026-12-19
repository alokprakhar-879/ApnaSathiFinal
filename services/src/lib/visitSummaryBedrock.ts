import { BedrockRuntimeClient, InvokeModelCommand } from '@aws-sdk/client-bedrock-runtime';
import {
  formatInrFromPaise,
  type BillItem,
  type BookingRecord,
  type VisitChecklistItem,
  type VisitFinalBreakdown,
  type VisitSummaryRecord,
} from '@saathi/shared';
import type { SaathiDataRepository } from './saathiRepository.js';

export interface BedrockSummaryConfig {
  enabled: boolean;
  modelId: string;
  guardrailIdentifier?: string;
  guardrailVersion?: string;
}

export function buildFallbackVisitSummary(params: {
  booking: BookingRecord;
  breakdown: VisitFinalBreakdown;
  checklist: VisitChecklistItem[];
  bills: BillItem[];
  language: 'en' | 'hi';
}): string {
  const { booking, breakdown, checklist, bills, language } = params;
  const completedItems = checklist.filter((c) => c.done).map((c) => c.id.replace(/_/g, ' '));
  const totalStr = formatInrFromPaise(breakdown.finalTotalPaise, language);
  const billsCount = bills.filter((b) => !b.disputed).length;

  if (language === 'hi') {
    return `${breakdown.helperName} ने ${booking.elderName ?? 'आपके परिवार'} की ${booking.serviceType} विज़िट पूरी कर ली है (अवधि: ${breakdown.actualDurationMinutes} मिनट)। कुल ${billsCount} बिल शामिल किए गए और कुल भुगतान ${totalStr} रहा।`;
  }

  const checklistNote =
    completedItems.length > 0 ? ` Completed steps: ${completedItems.join(', ')}.` : '';
  return `${breakdown.helperName} completed the ${booking.serviceType} visit for ${booking.elderName ?? 'you'} (${breakdown.actualDurationMinutes} minutes).${checklistNote} ${billsCount} bill(s) recorded; total paid ${totalStr}.`;
}

/**
 * Generates a warm, factual visit summary using Amazon Bedrock + Bedrock Guardrails,
 * strictly forbidden from medical advice, diagnosis, or invented facts.
 * Logs model input & output to AuditLog; falls back cleanly to a deterministic template if disabled or failing.
 */
export async function generateVisitSummary(params: {
  booking: BookingRecord;
  breakdown: VisitFinalBreakdown;
  checklist: VisitChecklistItem[];
  bills: BillItem[];
  language: 'en' | 'hi';
  config: BedrockSummaryConfig;
  repo: SaathiDataRepository;
  nowIso: string;
  client?: BedrockRuntimeClient;
}): Promise<VisitSummaryRecord> {
  const fallbackText = buildFallbackVisitSummary(params);

  if (!params.config.enabled) {
    return {
      bookingId: params.booking.id,
      language: params.language,
      summaryText: fallbackText,
      source: 'fallback_template',
      guardrailApplied: false,
      generatedAtIso: params.nowIso,
    };
  }

  const facts = {
    helperName: params.breakdown.helperName,
    serviceType: params.booking.serviceType,
    durationMinutes: params.breakdown.actualDurationMinutes,
    checklistDone: params.checklist.filter((c) => c.done).map((c) => c.id),
    bills: params.bills
      .filter((b) => !b.disputed)
      .map((b) => ({ label: b.label, amountInr: formatInrFromPaise(b.amountPaise, params.language) })),
    totalInr: formatInrFromPaise(params.breakdown.finalTotalPaise, params.language),
  };

  const prompt = [
    `Write a warm, 2-sentence plain-language visit recap in ${params.language === 'hi' ? 'Hindi' : 'English'} using ONLY the facts below.`,
    'STRICT RULES: Do NOT give any diagnosis, medical advice, or medicine dosage advice. Do NOT invent any detail not in the JSON facts.',
    `Facts: ${JSON.stringify(facts)}`,
  ].join('\n');

  try {
    const bedrock = params.client ?? new BedrockRuntimeClient({});
    const res = await bedrock.send(
      new InvokeModelCommand({
        modelId: params.config.modelId,
        contentType: 'application/json',
        accept: 'application/json',
        ...(params.config.guardrailIdentifier
          ? {
              guardrailIdentifier: params.config.guardrailIdentifier,
              guardrailVersion: params.config.guardrailVersion ?? '1',
            }
          : {}),
        body: JSON.stringify({
          anthropic_version: 'bedrock-2023-05-31',
          max_tokens: 200,
          temperature: 0,
          messages: [{ role: 'user', content: prompt }],
        }),
      }),
    );

    const parsed = JSON.parse(new TextDecoder().decode(res.body)) as {
      content?: Array<{ text?: string }>;
    };
    const outputText = parsed.content?.[0]?.text?.trim() || fallbackText;

    await params.repo.writeAuditLog({
      entityType: 'BOOKING',
      entityId: params.booking.id,
      actorId: 'bedrock-summary',
      action: 'VISIT_SUMMARY_GENERATED',
      timestampIso: params.nowIso,
      details: { prompt, outputText, guardrailApplied: Boolean(params.config.guardrailIdentifier) },
    });

    return {
      bookingId: params.booking.id,
      language: params.language,
      summaryText: outputText,
      source: 'bedrock',
      guardrailApplied: Boolean(params.config.guardrailIdentifier),
      generatedAtIso: params.nowIso,
    };
  } catch (err) {
    await params.repo.writeAuditLog({
      entityType: 'BOOKING',
      entityId: params.booking.id,
      actorId: 'bedrock-summary',
      action: 'VISIT_SUMMARY_FALLBACK',
      timestampIso: params.nowIso,
      details: { error: err instanceof Error ? err.message : 'bedrock_error' },
    });

    return {
      bookingId: params.booking.id,
      language: params.language,
      summaryText: fallbackText,
      source: 'fallback_template',
      guardrailApplied: false,
      generatedAtIso: params.nowIso,
    };
  }
}
