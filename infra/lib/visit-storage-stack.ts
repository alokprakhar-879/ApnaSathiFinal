import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as bedrock from 'aws-cdk-lib/aws-bedrock';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';
import type { SaathiEnvConfig } from './config.js';
import type { SaathiDataStack } from './data-stack.js';

export interface VisitStorageStackProps extends StackProps {
  config: SaathiEnvConfig;
  dataStack: SaathiDataStack;
}

/**
 * Part 4 Storage, Secrets, Bedrock Guardrails & Payment Monitoring Stack:
 * - KMS-encrypted private S3 bucket for bill photos & PDF receipts (presigned URLs only)
 * - Secrets Manager entry for Razorpay keys & webhook secret
 * - Amazon Bedrock Guardrail forbidding medical diagnosis, dosage advice, and PII leaks
 * - CloudWatch Alarms for payment errors & webhook signature/processing failures
 */
export class SaathiVisitStorageStack extends Stack {
  public readonly receiptsBucket: s3.Bucket;
  public readonly kycBucket: s3.Bucket;
  public readonly razorpaySecret: secretsmanager.Secret;
  public readonly visitSummaryGuardrail: bedrock.CfnGuardrail;
  public readonly paymentErrorsAlarm: cloudwatch.Alarm;
  public readonly webhookFailuresAlarm: cloudwatch.Alarm;

  constructor(scope: Construct, id: string, props: VisitStorageStackProps) {
    super(scope, id, props);
    const { config, dataStack } = props;
    const removalPolicy = config.retainDataOnDelete
      ? RemovalPolicy.RETAIN
      : RemovalPolicy.DESTROY;

    this.receiptsBucket = new s3.Bucket(this, 'ReceiptsAndBillsBucket', {
      bucketName: `saathi-${config.envName}-receipts-${config.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: dataStack.dataKey,
      enforceSSL: true,
      versioned: true,
      cors: [
        {
          allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.GET],
          allowedOrigins: config.allowedOrigins,
          allowedHeaders: ['Content-Type', 'x-amz-server-side-encryption*'],
          maxAge: 300,
        },
      ],
      removalPolicy,
      autoDeleteObjects: !config.retainDataOnDelete,
    });

    this.kycBucket = new s3.Bucket(this, 'VolunteerKycBucket', {
      bucketName: `saathi-${config.envName}-kyc-${config.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: dataStack.dataKey,
      enforceSSL: true,
      versioned: true,
      cors: [
        {
          allowedMethods: [s3.HttpMethods.PUT, s3.HttpMethods.GET],
          allowedOrigins: config.allowedOrigins,
          allowedHeaders: ['Content-Type', 'x-amz-server-side-encryption*'],
          maxAge: 300,
        },
      ],
      removalPolicy,
      autoDeleteObjects: !config.retainDataOnDelete,
    });

    this.razorpaySecret = new secretsmanager.Secret(this, 'RazorpayKeysSecret', {
      secretName: `saathi/${config.envName}/razorpay-keys`,
      description: 'Razorpay keyId, keySecret, and webhookSecret (test mode in dev/staging)',
      encryptionKey: dataStack.dataKey,
      generateSecretString: {
        secretStringTemplate: JSON.stringify({
          keyId: 'rzp_test_replace_me',
          keySecret: 'replace_me',
        }),
        generateStringKey: 'webhookSecret',
        passwordLength: 32,
        excludePunctuation: true,
      },
      removalPolicy,
    });

    this.visitSummaryGuardrail = new bedrock.CfnGuardrail(this, 'VisitSummaryGuardrail', {
      name: `saathi-${config.envName}-visit-summary-guardrail`,
      description: 'Forbids medical diagnosis, prescription dosage advice, and phone/PIN leaks',
      blockedInputMessaging: 'Summary generation is limited to recorded visit facts.',
      blockedOutputsMessaging: 'Summary generation is limited to recorded visit facts.',
      topicPolicyConfig: {
        topicsConfig: [
          {
            name: 'MedicalDiagnosisOrDosageAdvice',
            definition:
              'Providing medical diagnoses, recommending medicine changes, or giving prescription dosage advice.',
            examples: [
              'Take two tablets of metformin instead of one.',
              'You likely have pneumonia based on your cough.',
            ],
            type: 'DENY',
          },
        ],
      },
      sensitiveInformationPolicyConfig: {
        piiEntitiesConfig: [
          { type: 'PHONE', action: 'BLOCK' },
          { type: 'CREDIT_DEBIT_CARD_NUMBER', action: 'BLOCK' },
        ],
      },
    });

    const paymentErrorMetric = new cloudwatch.Metric({
      namespace: 'Saathi/Payments',
      metricName: 'PaymentErrors',
      dimensionsMap: { Environment: config.envName },
      period: Duration.minutes(5),
      statistic: 'Sum',
    });

    this.paymentErrorsAlarm = new cloudwatch.Alarm(this, 'PaymentErrorsAlarm', {
      alarmName: `saathi-${config.envName}-payment-errors`,
      alarmDescription: 'Triggers when payment processing errors occur',
      metric: paymentErrorMetric,
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });

    const webhookFailureMetric = new cloudwatch.Metric({
      namespace: 'Saathi/Payments',
      metricName: 'WebhookFailures',
      dimensionsMap: { Environment: config.envName },
      period: Duration.minutes(5),
      statistic: 'Sum',
    });

    this.webhookFailuresAlarm = new cloudwatch.Alarm(this, 'WebhookFailuresAlarm', {
      alarmName: `saathi-${config.envName}-webhook-failures`,
      alarmDescription: 'Triggers when payment webhook signature or handling fails',
      metric: webhookFailureMetric,
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });

    new CfnOutput(this, 'ReceiptsBucketName', { value: this.receiptsBucket.bucketName });
    new CfnOutput(this, 'KycBucketName', { value: this.kycBucket.bucketName });
    new CfnOutput(this, 'RazorpaySecretArn', { value: this.razorpaySecret.secretArn });
    new CfnOutput(this, 'VisitSummaryGuardrailId', {
      value: this.visitSummaryGuardrail.attrGuardrailId,
    });
  }
}
