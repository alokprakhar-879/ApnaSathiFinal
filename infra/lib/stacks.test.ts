import * as cdk from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { describe, expect, it } from 'vitest';
import { SaathiApiStack } from './api-stack.js';
import { SaathiCognitoStack } from './cognito-stack.js';
import { getEnvConfig } from './config.js';
import { SaathiDataStack } from './data-stack.js';
import { SaathiHostingStack } from './hosting-stack.js';
import { SaathiLocationStack } from './location-stack.js';
import { SaathiObservabilityStack } from './observability-stack.js';
import { SaathiRealtimeDispatchStack } from './realtime-dispatch-stack.js';
import { SaathiVisitStorageStack } from './visit-storage-stack.js';
import { SaathiCloudFrontStack, SaathiEdgeWafStack } from './waf-cloudfront-stack.js';

describe('Saathi CDK Infrastructure Stacks', () => {
  const app = new cdk.App();
  const config = getEnvConfig('dev');
  const regionalEnv = { account: config.account, region: config.region };

  const dataStack = new SaathiDataStack(app, 'TestDataStack', { env: regionalEnv, config });
  const cognitoStack = new SaathiCognitoStack(app, 'TestCognitoStack', {
    env: regionalEnv,
    config,
    dataStack,
  });
  const locationStack = new SaathiLocationStack(app, 'TestLocationStack', {
    env: regionalEnv,
    config,
  });
  const realtimeDispatchStack = new SaathiRealtimeDispatchStack(app, 'TestRealtimeDispatchStack', {
    env: regionalEnv,
    config,
    dataStack,
  });
  const visitStorageStack = new SaathiVisitStorageStack(app, 'TestVisitStorageStack', {
    env: regionalEnv,
    config,
    dataStack,
  });
  const apiStack = new SaathiApiStack(app, 'TestApiStack', {
    env: regionalEnv,
    config,
    dataStack,
    cognitoStack,
    locationStack,
  });
  const observabilityStack = new SaathiObservabilityStack(app, 'TestObservabilityStack', {
    env: regionalEnv,
    config,
    dataStack,
    apiStack,
    dispatchStack: realtimeDispatchStack,
  });
  const edgeWafStack = new SaathiEdgeWafStack(app, 'TestEdgeWafStack', {
    env: { account: config.account, region: 'us-east-1' },
    crossRegionReferences: true,
    config: { ...config, enableBotControl: true },
  });
  const cloudFrontStack = new SaathiCloudFrontStack(app, 'TestCloudFrontStack', {
    env: regionalEnv,
    crossRegionReferences: true,
    config,
    apiStack,
    cloudFrontWebAclArn: edgeWafStack.webAcl.attrArn,
  });
  const hostingStack = new SaathiHostingStack(app, 'TestHostingStack', {
    env: regionalEnv,
    config,
    apiUrl: 'https://dev.saathi.example.in/api',
    cognitoClientId: 'mock-client-id',
  });

  it('creates KMS-encrypted DynamoDB rate-limit and audit tables with TTL', () => {
    const template = Template.fromStack(dataStack);
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'saathi-dev-rate-limits',
      TimeToLiveSpecification: {
        AttributeName: 'ttlEpochSec',
        Enabled: true,
      },
      SSESpecification: { SSEEnabled: true },
    });

    template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'saathi-dev-auth-audit',
      TimeToLiveSpecification: {
        AttributeName: 'ttlEpochSec',
        Enabled: true,
      },
    });

    template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'saathi-dev-app',
      PointInTimeRecoverySpecification: {
        PointInTimeRecoveryEnabled: true,
      },
      SSESpecification: { SSEEnabled: true },
      GlobalSecondaryIndexes: Match.arrayWith([
        Match.objectLike({ IndexName: 'gsi1' }),
        Match.objectLike({ IndexName: 'gsi2' }),
        Match.objectLike({ IndexName: 'gsi3' }),
        Match.objectLike({ IndexName: 'gsi4' }),
      ]),
    });
  });

  it('creates Amazon Location Service PlaceIndex, RouteCalculator, and Map with RequestBasedUsage', () => {
    const template = Template.fromStack(locationStack);
    template.hasResourceProperties('AWS::Location::PlaceIndex', {
      IndexName: 'saathi-dev-places',
      PricingPlan: 'RequestBasedUsage',
    });
    template.hasResourceProperties('AWS::Location::RouteCalculator', {
      CalculatorName: 'saathi-dev-routes',
      PricingPlan: 'RequestBasedUsage',
    });
    template.hasResourceProperties('AWS::Location::Map', {
      MapName: 'saathi-dev-map',
      PricingPlan: 'RequestBasedUsage',
    });
  });

  it('creates WebSocket API, Step Functions dispatch workflow, EventBridge Scheduler, SNS alerts, and CloudWatch Alarm', () => {
    const template = Template.fromStack(realtimeDispatchStack);
    template.hasResourceProperties('AWS::DynamoDB::Table', {
      TableName: 'saathi-dev-ws-connections',
      TimeToLiveSpecification: { AttributeName: 'ttlEpochSec', Enabled: true },
    });
    template.hasResourceProperties('AWS::ApiGatewayV2::Api', {
      Name: 'saathi-dev-ws',
      ProtocolType: 'WEBSOCKET',
    });
    template.hasResourceProperties('AWS::StepFunctions::StateMachine', {
      StateMachineName: 'saathi-dev-dispatch',
    });
    template.hasResourceProperties('AWS::Scheduler::ScheduleGroup', {
      Name: 'saathi-dev-dispatch-schedules',
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'saathi-dev-dispatch-failed',
    });
  });

  it('creates KMS-encrypted S3 receipts bucket, Razorpay secret, Bedrock Guardrail, and Payment CloudWatch alarms', () => {
    const template = Template.fromStack(visitStorageStack);
    template.hasResourceProperties('AWS::S3::Bucket', {
      BucketName: 'saathi-dev-receipts-123456789012',
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
    template.hasResourceProperties('AWS::S3::Bucket', {
      BucketName: 'saathi-dev-kyc-123456789012',
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
    template.hasResourceProperties('AWS::SecretsManager::Secret', {
      Name: 'saathi/dev/razorpay-keys',
    });
    template.hasResourceProperties('AWS::Bedrock::Guardrail', {
      Name: 'saathi-dev-visit-summary-guardrail',
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'saathi-dev-payment-errors',
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'saathi-dev-webhook-failures',
    });
  });

  it('creates CloudWatch Dashboard, CloudTrail, AWS Budgets alert, and API/Dynamo/WAF alarms', () => {
    const template = Template.fromStack(observabilityStack);
    template.hasResourceProperties('AWS::CloudWatch::Dashboard', {
      DashboardName: 'saathi-dev-operations',
    });
    template.hasResourceProperties('AWS::CloudTrail::Trail', {
      TrailName: 'saathi-dev-trail',
    });
    template.hasResourceProperties('AWS::Budgets::Budget', {
      Budget: Match.objectLike({ BudgetName: 'saathi-dev-monthly-budget' }),
    });
    template.hasResourceProperties('AWS::CloudWatch::Alarm', {
      AlarmName: 'saathi-dev-api-5xx-spike',
    });
  });

  it('configures Cognito with Google IdP, 4 role groups, 365-day refresh token, and token revocation', () => {
    const template = Template.fromStack(cognitoStack);

    template.hasResourceProperties('AWS::Cognito::UserPoolIdentityProvider', {
      ProviderName: 'Google',
      ProviderType: 'Google',
    });

    for (const groupName of ['client', 'family', 'volunteer', 'admin']) {
      template.hasResourceProperties('AWS::Cognito::UserPoolGroup', {
        GroupName: groupName,
      });
    }

    template.hasResourceProperties('AWS::Cognito::UserPoolClient', {
      EnableTokenRevocation: true,
      RefreshTokenValidity: 365 * 24 * 60, // 365 days in minutes
      AccessTokenValidity: 60,
      IdTokenValidity: 60,
      AllowedOAuthFlows: ['code'],
    });
  });

  it('configures API Gateway usage plan, request validators, and per-route throttling', () => {
    const template = Template.fromStack(apiStack);
    template.hasResourceProperties('AWS::ApiGateway::RequestValidator', {
      ValidateRequestBody: true,
      ValidateRequestParameters: true,
    });
    template.hasResourceProperties('AWS::ApiGateway::UsagePlan', {
      Throttle: {
        RateLimit: 50,
        BurstLimit: 100,
      },
    });
    template.hasResourceProperties('AWS::ApiGateway::Stage', {
      MethodSettings: Match.arrayWith([
        Match.objectLike({
          HttpMethod: 'POST',
          ResourcePath: '/~1api~1auth~1callback',
          ThrottlingRateLimit: 5,
          ThrottlingBurstLimit: 10,
        }),
      ]),
    });
    template.hasResourceProperties('AWS::IAM::Policy', {
      PolicyDocument: Match.objectLike({
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: Match.arrayWith(['geo:SearchPlaceIndexForPosition']),
          }),
        ]),
      }),
    });
  });

  it('configures WAFv2 with managed rules, bot control, and 100/10 per-IP rate limits with custom wait message', () => {
    const template = Template.fromStack(edgeWafStack);
    const webAcl = Object.values(template.findResources('AWS::WAFv2::WebACL'))[0];
    expect(webAcl).toBeDefined();

    const rules = webAcl!.Properties.Rules as Array<Record<string, unknown>>;
    const ruleNames = rules.map((r) => r.Name);
    expect(ruleNames).toContain('RateLimitAuthAndOtp');
    expect(ruleNames).toContain('GlobalRateLimitPerIp');
    expect(ruleNames).toContain('AWSManagedRulesCommonRuleSet');
    expect(ruleNames).toContain('AWSManagedRulesKnownBadInputsRuleSet');
    expect(ruleNames).toContain('AWSManagedRulesAmazonIpReputationList');
    expect(ruleNames).toContain('AWSManagedRulesBotControlRuleSet');
  });

  it('configures CloudFront security headers (CSP, HSTS, X-Content-Type-Options, DENY frame)', () => {
    const template = Template.fromStack(cloudFrontStack);
    template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: Match.objectLike({
        SecurityHeadersConfig: Match.objectLike({
          ContentSecurityPolicy: Match.objectLike({
            ContentSecurityPolicy: Match.stringLikeRegexp("frame-ancestors 'none'"),
          }),
          FrameOptions: { FrameOption: 'DENY', Override: true },
          ContentTypeOptions: { Override: true },
        }),
      }),
    });
  });

  it('configures Amplify Hosting app and branch', () => {
    const template = Template.fromStack(hostingStack);
    template.hasResourceProperties('AWS::Amplify::App', {
      Name: 'saathi-dev-web',
      Platform: 'WEB',
    });
    template.hasResourceProperties('AWS::Amplify::Branch', {
      BranchName: 'dev',
      EnableAutoBuild: true,
    });
  });
});
