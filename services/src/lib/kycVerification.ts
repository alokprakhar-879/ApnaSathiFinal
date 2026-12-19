import { CompareFacesCommand, RekognitionClient } from '@aws-sdk/client-rekognition';
import { AnalyzeIDCommand, TextractClient } from '@aws-sdk/client-textract';
import type { RekognitionCheckSuggestion } from '@saathi/shared';

export interface KycVerificationConfig {
  kycBucketName: string;
  similarityThreshold: number; // default 80
  enableTextract: boolean;
  useAwsApis: boolean;
}

/**
 * Compares the volunteer's live selfie against the government ID photo using Amazon Rekognition.
 * Stores ONLY the similarity score and pass/fail suggestion.
 * Final verification decision is ALWAYS made by a human admin, never automatically.
 */
export async function runKycSuggestionCheck(
  params: {
    idDocumentS3Key: string;
    selfieS3Key: string;
    nowIso: string;
  },
  config: KycVerificationConfig,
  rekognitionClient: RekognitionClient = new RekognitionClient({}),
  textractClient: TextractClient = new TextractClient({}),
): Promise<RekognitionCheckSuggestion> {
  if (!config.useAwsApis || !config.kycBucketName) {
    // Local dev deterministic suggestion (human admin still approves/rejects)
    return {
      similarityScore: 94.5,
      suggestedPass: true,
      checkedAtIso: params.nowIso,
      ...(config.enableTextract
        ? { textractExtracted: { extractedName: 'Dev Preview', extractedIdLast4: '4321' } }
        : {}),
    };
  }

  const compareRes = await rekognitionClient.send(
    new CompareFacesCommand({
      SourceImage: { S3Object: { Bucket: config.kycBucketName, Name: params.idDocumentS3Key } },
      TargetImage: { S3Object: { Bucket: config.kycBucketName, Name: params.selfieS3Key } },
      SimilarityThreshold: 0,
    }),
  );

  const topMatch = compareRes.FaceMatches?.[0];
  const score = Number((topMatch?.Similarity ?? 0).toFixed(2));
  const result: RekognitionCheckSuggestion = {
    similarityScore: score,
    suggestedPass: score >= config.similarityThreshold,
    checkedAtIso: params.nowIso,
  };

  // Optional feature-flagged Textract step for reading name & last 4 digits of ID
  if (config.enableTextract) {
    const texRes = await textractClient.send(
      new AnalyzeIDCommand({
        DocumentPages: [{ S3Object: { Bucket: config.kycBucketName, Name: params.idDocumentS3Key } }],
      }),
    );
    const fields = texRes.IdentityDocuments?.[0]?.IdentityDocumentFields ?? [];
    const nameField = fields.find((f) => f.Type?.Text === 'FULL_NAME')?.ValueDetection?.Text;
    const idField = fields.find((f) => f.Type?.Text === 'DOCUMENT_NUMBER')?.ValueDetection?.Text;
    result.textractExtracted = {
      extractedName: nameField,
      extractedIdLast4: idField ? idField.slice(-4) : undefined,
    };
  }

  return result;
}
