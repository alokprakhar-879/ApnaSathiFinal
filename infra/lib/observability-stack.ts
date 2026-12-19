import { Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as budgets from 'aws-cdk-lib/aws-budgets';
import * as cloudtrail from 'aws-cdk-lib/aws-cloudtrail';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as cloudwatchActions from 'aws-cdk-lib/aws-cloudwatch-actions';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as s3 from 'aws-cdk-lib/aws-s3';
import type { Construct } from 'constructs';
import type { SaathiApiStack } from './api-stack.js';
import type { SaathiEnvConfig } from './config.js';
import type { SaathiDataStack } from './data-stack.js';
import type { SaathiRealtimeDispatchStack } from './realtime-dispatch-stack.js';

export interface ObservabilityStackProps extends StackProps {
  config: SaathiEnvConfig;
  dataStack: SaathiDataStack;
  apiStack: SaathiApiStack;
  dispatchStack: SaathiRealtimeDispatchStack;
  budgetAlertEmail?: string;
}

/**
 * Part 5 Observability, Compliance Trail & Cost Control Stack:
 * - CloudWatch Dashboard (API p95 < 500ms, errors, dispatch broadcast < 2s, payment/webhook/WAF/Bedrock/Cost)
 * - CloudWatch Alarms wired to SNS alertTopic (5XX spikes, DynamoDB throttling, WAF spike)
 * - AWS CloudTrail trail backed by KMS-encrypted S3 bucket
 * - AWS Budgets monthly spend alert
 */
export class SaathiObservabilityStack extends Stack {
  public readonly dashboard: cloudwatch.Dashboard;
  public readonly trail: cloudtrail.Trail;

  constructor(scope: Construct, id: string, props: ObservabilityStackProps) {
    super(scope, id, props);
    const { config, dataStack, apiStack, dispatchStack } = props;
    const removalPolicy = config.retainDataOnDelete
      ? RemovalPolicy.RETAIN
      : RemovalPolicy.DESTROY;

    const trailBucket = new s3.Bucket(this, 'CloudTrailLogsBucket', {
      bucketName: `saathi-${config.envName}-cloudtrail-${config.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.KMS,
      encryptionKey: dataStack.dataKey,
      enforceSSL: true,
      removalPolicy,
      autoDeleteObjects: !config.retainDataOnDelete,
    });

    this.trail = new cloudtrail.Trail(this, 'SaathiAuditTrail', {
      trailName: `saathi-${config.envName}-trail`,
      bucket: trailBucket,
      encryptionKey: dataStack.dataKey,
      isMultiRegionTrail: false,
      includeGlobalServiceEvents: true,
    });

    const api5xxAlarm = new cloudwatch.Alarm(this, 'Api5xxSpikeAlarm', {
      alarmName: `saathi-${config.envName}-api-5xx-spike`,
      metric: apiStack.restApi.metricServerError({ period: Duration.minutes(5) }),
      threshold: 5,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });
    api5xxAlarm.addAlarmAction(new cloudwatchActions.SnsAction(dispatchStack.alertTopic));

    const ddbThrottleAlarm = new cloudwatch.Alarm(this, 'DynamoThrottleAlarm', {
      alarmName: `saathi-${config.envName}-ddb-throttles`,
      metric: dataStack.appTable.metricThrottledRequestsForOperations({
        operations: [
          dynamodb.Operation.GET_ITEM,
          dynamodb.Operation.PUT_ITEM,
          dynamodb.Operation.UPDATE_ITEM,
          dynamodb.Operation.QUERY,
        ],
        period: Duration.minutes(5),
      }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });
    ddbThrottleAlarm.addAlarmAction(new cloudwatchActions.SnsAction(dispatchStack.alertTopic));

    const wafSpikeMetric = new cloudwatch.Metric({
      namespace: 'AWS/WAFV2',
      metricName: 'BlockedRequests',
      dimensionsMap: { WebACL: `saathi-${config.envName}-edge-waf`, Rule: 'ALL' },
      period: Duration.minutes(5),
      statistic: 'Sum',
    });
    const wafBlockAlarm = new cloudwatch.Alarm(this, 'WafBlockSpikeAlarm', {
      alarmName: `saathi-${config.envName}-waf-block-spike`,
      metric: wafSpikeMetric,
      threshold: 100,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });
    wafBlockAlarm.addAlarmAction(new cloudwatchActions.SnsAction(dispatchStack.alertTopic));

    this.dashboard = new cloudwatch.Dashboard(this, 'SaathiOperationsDashboard', {
      dashboardName: `saathi-${config.envName}-operations`,
    });

    this.dashboard.addWidgets(
      new cloudwatch.GraphWidget({
        title: 'API Gateway Latency (p95 target < 500ms) & 5XX Errors',
        left: [
          apiStack.restApi.metricLatency({ statistic: 'p95', period: Duration.minutes(5) }),
        ],
        right: [apiStack.restApi.metricServerError({ period: Duration.minutes(5) })],
      }),
      new cloudwatch.GraphWidget({
        title: 'Dispatch Broadcast Latency (< 2s) & Step Functions Failures',
        left: [
          new cloudwatch.Metric({
            namespace: 'Saathi/Dispatch',
            metricName: 'BroadcastLatencyMs',
            statistic: 'p95',
            period: Duration.minutes(5),
          }),
        ],
        right: [dispatchStack.dispatchStateMachine.metricFailed({ period: Duration.minutes(5) })],
      }),
      new cloudwatch.GraphWidget({
        title: 'Payments, Webhooks, WAF Blocks & Bedrock Errors',
        left: [
          new cloudwatch.Metric({ namespace: 'Saathi/Payments', metricName: 'PaymentErrors', period: Duration.minutes(5) }),
          new cloudwatch.Metric({ namespace: 'Saathi/Payments', metricName: 'WebhookFailures', period: Duration.minutes(5) }),
        ],
        right: [
          wafSpikeMetric,
          new cloudwatch.Metric({ namespace: 'AWS/Bedrock', metricName: 'InvocationClientErrors', period: Duration.minutes(5) }),
        ],
      }),
      new cloudwatch.GraphWidget({
        title: 'Service Usage & Cost Tracking (Location, Rekognition, SNS)',
        left: [
          new cloudwatch.Metric({ namespace: 'AWS/Location', metricName: 'RequestCount', period: Duration.hours(1) }),
          new cloudwatch.Metric({ namespace: 'AWS/Rekognition', metricName: 'SuccessfulRequestCount', period: Duration.hours(1) }),
        ],
        right: [
          new cloudwatch.Metric({ namespace: 'AWS/SNS', metricName: 'NumberOfMessagesPublished', period: Duration.hours(1) }),
        ],
      }),
    );

    new budgets.CfnBudget(this, 'MonthlyCostBudget', {
      budget: {
        budgetName: `saathi-${config.envName}-monthly-budget`,
        budgetType: 'COST',
        timeUnit: 'MONTHLY',
        budgetLimit: {
          amount: config.envName === 'prod' ? 200 : 25,
          unit: 'USD',
        },
      },
      notificationsWithSubscribers: [
        {
          notification: {
            notificationType: 'ACTUAL',
            comparisonOperator: 'GREATER_THAN',
            threshold: 80,
            thresholdType: 'PERCENTAGE',
          },
          subscribers: [
            {
              subscriptionType: 'EMAIL',
              address: props.budgetAlertEmail ?? 'ops@saathi.example.in',
            },
          ],
        },
      ],
    });
  }
}
