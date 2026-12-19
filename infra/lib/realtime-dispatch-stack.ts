import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as apigatewayv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import type { Construct } from 'constructs';
import type { SaathiEnvConfig } from './config.js';
import type { SaathiDataStack } from './data-stack.js';

export interface RealtimeDispatchStackProps extends StackProps {
  config: SaathiEnvConfig;
  dataStack: SaathiDataStack;
}

/**
 * Part 3 Real-Time & Dispatch Infrastructure Stack:
 * - DynamoDB WebSocket Connections table (KMS encrypted, TTL enabled)
 * - API Gateway WebSocket API (chosen over AppSync for lowest cost & direct Lambda fan-out)
 * - SNS Alert Topic (configurable fallback alerts for online volunteers without open socket & admin alerts)
 * - AWS Step Functions widening dispatch workflow (3km -> 5km -> 8km -> NO_VOLUNTEER_FOUND)
 * - EventBridge Scheduler group for scheduled booking dispatch lead-time triggers
 * - CloudWatch Alarm for failed dispatch executions
 */
export class SaathiRealtimeDispatchStack extends Stack {
  public readonly wsConnectionsTable: dynamodb.Table;
  public readonly webSocketApi: apigatewayv2.CfnApi;
  public readonly alertTopic: sns.Topic;
  public readonly dispatchStateMachine: sfn.StateMachine;
  public readonly scheduleGroup: scheduler.CfnScheduleGroup;
  public readonly failedDispatchAlarm: cloudwatch.Alarm;

  constructor(scope: Construct, id: string, props: RealtimeDispatchStackProps) {
    super(scope, id, props);
    const { config, dataStack } = props;
    const removalPolicy = config.retainDataOnDelete
      ? RemovalPolicy.RETAIN
      : RemovalPolicy.DESTROY;

    this.wsConnectionsTable = new dynamodb.Table(this, 'WsConnectionsTable', {
      tableName: `saathi-${config.envName}-ws-connections`,
      partitionKey: { name: 'connectionId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttlEpochSec',
      encryption: dynamodb.TableEncryption.CUSTOMER_MANAGED,
      encryptionKey: dataStack.dataKey,
      removalPolicy,
    });

    this.wsConnectionsTable.addGlobalSecondaryIndex({
      indexName: 'byUser',
      partitionKey: { name: 'userId', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    this.webSocketApi = new apigatewayv2.CfnApi(this, 'SaathiWebSocketApi', {
      name: `saathi-${config.envName}-ws`,
      protocolType: 'WEBSOCKET',
      routeSelectionExpression: '$request.body.action',
    });

    new apigatewayv2.CfnStage(this, 'SaathiWebSocketStage', {
      apiId: this.webSocketApi.ref,
      stageName: config.envName,
      autoDeploy: true,
    });

    this.alertTopic = new sns.Topic(this, 'DispatchAlertTopic', {
      topicName: `saathi-${config.envName}-dispatch-alerts`,
      displayName: `Saathi (${config.envName}) Dispatch Alerts`,
      masterKey: dataStack.dataKey,
    });

    this.scheduleGroup = new scheduler.CfnScheduleGroup(this, 'DispatchScheduleGroup', {
      name: `saathi-${config.envName}-dispatch-schedules`,
    });

    // Step Functions widening dispatch workflow:
    // Round 1 (3km, 45s) -> Round 2 (5km, 45s) -> Round 3 (8km, 45s) -> NO_VOLUNTEER_FOUND
    const round1 = new sfn.Pass(this, 'DispatchRound1_3km', {
      result: sfn.Result.fromObject({ roundNumber: 1, radiusKm: 3, waitSeconds: 45 }),
      resultPath: '$.round',
    });
    const wait1 = new sfn.Wait(this, 'WaitRound1', {
      time: sfn.WaitTime.secondsPath('$.round.waitSeconds'),
    });

    const round2 = new sfn.Pass(this, 'DispatchRound2_5km', {
      result: sfn.Result.fromObject({ roundNumber: 2, radiusKm: 5, waitSeconds: 45 }),
      resultPath: '$.round',
    });
    const wait2 = new sfn.Wait(this, 'WaitRound2', {
      time: sfn.WaitTime.secondsPath('$.round.waitSeconds'),
    });

    const round3 = new sfn.Pass(this, 'DispatchRound3_8km', {
      result: sfn.Result.fromObject({ roundNumber: 3, radiusKm: 8, waitSeconds: 45 }),
      resultPath: '$.round',
    });
    const wait3 = new sfn.Wait(this, 'WaitRound3', {
      time: sfn.WaitTime.secondsPath('$.round.waitSeconds'),
    });

    const acceptedStop = new sfn.Succeed(this, 'BookingAcceptedStop');
    const noVolunteerFound = new sfn.Pass(this, 'MarkNoVolunteerFound', {
      result: sfn.Result.fromObject({ status: 'NO_VOLUNTEER_FOUND' }),
      resultPath: '$.outcome',
    });

    const checkAccepted1 = new sfn.Choice(this, 'AcceptedAfterRound1?')
      .when(sfn.Condition.booleanEquals('$.accepted', true), acceptedStop)
      .otherwise(round2.next(wait2));

    const checkAccepted2 = new sfn.Choice(this, 'AcceptedAfterRound2?')
      .when(sfn.Condition.booleanEquals('$.accepted', true), acceptedStop)
      .otherwise(round3.next(wait3));

    const checkAccepted3 = new sfn.Choice(this, 'AcceptedAfterRound3?')
      .when(sfn.Condition.booleanEquals('$.accepted', true), acceptedStop)
      .otherwise(noVolunteerFound);

    wait2.next(checkAccepted2);
    wait3.next(checkAccepted3);

    const definition = round1.next(wait1).next(checkAccepted1);

    this.dispatchStateMachine = new sfn.StateMachine(this, 'DispatchStateMachine', {
      stateMachineName: `saathi-${config.envName}-dispatch`,
      definitionBody: sfn.DefinitionBody.fromChainable(definition),
      timeout: Duration.minutes(10),
      tracingEnabled: true,
    });

    this.failedDispatchAlarm = new cloudwatch.Alarm(this, 'FailedDispatchAlarm', {
      alarmName: `saathi-${config.envName}-dispatch-failed`,
      alarmDescription: 'Triggers when Step Functions dispatch workflow executions fail',
      metric: this.dispatchStateMachine.metricFailed({
        period: Duration.minutes(5),
        statistic: 'sum',
      }),
      threshold: 1,
      evaluationPeriods: 1,
      comparisonOperator: cloudwatch.ComparisonOperator.GREATER_THAN_OR_EQUAL_TO_THRESHOLD,
    });

    new CfnOutput(this, 'WebSocketApiId', { value: this.webSocketApi.ref });
    new CfnOutput(this, 'DispatchStateMachineArn', {
      value: this.dispatchStateMachine.stateMachineArn,
    });
    new CfnOutput(this, 'DispatchAlertTopicArn', { value: this.alertTopic.topicArn });
  }
}
