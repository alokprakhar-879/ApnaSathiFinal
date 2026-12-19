import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CfnOutput, Duration, Stack, type StackProps } from 'aws-cdk-lib';
import * as apigateway from 'aws-cdk-lib/aws-apigateway';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';
import type { SaathiEnvConfig } from './config.js';
import type { SaathiCognitoStack } from './cognito-stack.js';
import type { SaathiDataStack } from './data-stack.js';
import type { SaathiLocationStack } from './location-stack.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface ApiStackProps extends StackProps {
  config: SaathiEnvConfig;
  dataStack: SaathiDataStack;
  cognitoStack: SaathiCognitoStack;
  locationStack?: SaathiLocationStack;
}

export class SaathiApiStack extends Stack {
  public readonly restApi: apigateway.RestApi;
  public readonly authLambda: NodejsFunction;
  public readonly bookingLambda: NodejsFunction;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);
    const { config, dataStack, cognitoStack, locationStack } = props;

    const cognitoDomainUrl = `https://${config.cognitoDomainPrefix}.auth.${config.region}.amazoncognito.com`;

    this.authLambda = new NodejsFunction(this, 'AuthHandlerFn', {
      functionName: `saathi-${config.envName}-auth`,
      runtime: lambda.Runtime.NODEJS_22_X,
      entry: path.resolve(__dirname, '../../services/src/handlers/auth.ts'),
      handler: 'handler',
      timeout: Duration.seconds(15),
      memorySize: 512,
      tracing: lambda.Tracing.ACTIVE,
      environment: {
        SAATHI_ENV: config.envName,
        COGNITO_DOMAIN: cognitoDomainUrl,
        COGNITO_CLIENT_ID: cognitoStack.userPoolClient.userPoolClientId,
        COGNITO_USER_POOL_ID: cognitoStack.userPool.userPoolId,
        REDIRECT_URI: config.callbackUrls[0] ?? 'http://localhost:5173/auth/callback',
        ALLOWED_ORIGINS: config.allowedOrigins.join(','),
        COOKIE_SECURE: 'true',
        RATE_LIMIT_TABLE_NAME: dataStack.rateLimitsTable.tableName,
        AUTH_AUDIT_TABLE_NAME: dataStack.authAuditTable.tableName,
        OTP_HMAC_SECRET_ARN: dataStack.otpHmacSecret.secretArn,
      },
    });

    const healthLambda = new NodejsFunction(this, 'HealthHandlerFn', {
      functionName: `saathi-${config.envName}-health`,
      runtime: lambda.Runtime.NODEJS_22_X,
      entry: path.resolve(__dirname, '../../services/src/handlers/health.ts'),
      handler: 'handler',
      timeout: Duration.seconds(5),
      memorySize: 256,
      tracing: lambda.Tracing.ACTIVE,
      environment: {
        SAATHI_ENV: config.envName,
        ALLOWED_ORIGINS: config.allowedOrigins.join(','),
      },
    });

    this.bookingLambda = new NodejsFunction(this, 'BookingHandlerFn', {
      functionName: `saathi-${config.envName}-booking`,
      runtime: lambda.Runtime.NODEJS_22_X,
      entry: path.resolve(__dirname, '../../services/src/handlers/booking.ts'),
      handler: 'handler',
      timeout: Duration.seconds(15),
      memorySize: 512,
      tracing: lambda.Tracing.ACTIVE,
      environment: {
        SAATHI_ENV: config.envName,
        ALLOWED_ORIGINS: config.allowedOrigins.join(','),
        APP_TABLE_NAME: dataStack.appTable.tableName,
        RATE_LIMIT_TABLE_NAME: dataStack.rateLimitsTable.tableName,
        LOCATION_PLACE_INDEX_NAME: locationStack?.placeIndex.indexName ?? '',
        LOCATION_ROUTE_CALCULATOR_NAME: locationStack?.routeCalculator.calculatorName ?? '',
        ENABLE_BEDROCK_HINDI_PARSER: process.env.ENABLE_BEDROCK_HINDI_PARSER ?? 'false',
        BEDROCK_MODEL_ID: process.env.BEDROCK_MODEL_ID ?? 'anthropic.claude-3-haiku-20240307-v1:0',
      },
    });

    // Least-privilege IAM for bookingLambda
    this.bookingLambda.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem', 'dynamodb:Query'],
        resources: [dataStack.appTable.tableArn, `${dataStack.appTable.tableArn}/index/*`],
      }),
    );
    this.bookingLambda.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem'],
        resources: [dataStack.rateLimitsTable.tableArn],
      }),
    );
    this.bookingLambda.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['kms:Decrypt', 'kms:GenerateDataKey'],
        resources: [dataStack.dataKey.keyArn],
      }),
    );
    if (locationStack) {
      this.bookingLambda.addToRolePolicy(
        new iam.PolicyStatement({
          actions: [
            'geo:SearchPlaceIndexForSuggestions',
            'geo:SearchPlaceIndexForText',
            'geo:SearchPlaceIndexForPosition',
          ],
          resources: [locationStack.placeIndex.attrArn],
        }),
      );
      this.bookingLambda.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['geo:CalculateRoute'],
          resources: [locationStack.routeCalculator.attrArn],
        }),
      );
    }

    // Least-privilege IAM permissions (attached to Lambda role to avoid KMS policy cycles)
    this.authLambda.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:UpdateItem'],
        resources: [dataStack.rateLimitsTable.tableArn],
      }),
    );
    this.authLambda.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['dynamodb:GetItem', 'dynamodb:PutItem', 'dynamodb:UpdateItem'],
        resources: [dataStack.authAuditTable.tableArn],
      }),
    );
    this.authLambda.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['secretsmanager:GetSecretValue', 'secretsmanager:DescribeSecret'],
        resources: [dataStack.otpHmacSecret.secretArn],
      }),
    );
    this.authLambda.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['kms:Decrypt', 'kms:GenerateDataKey'],
        resources: [dataStack.dataKey.keyArn],
      }),
    );

    this.authLambda.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ['cognito-idp:AdminAddUserToGroup'],
        resources: [cognitoStack.userPool.userPoolArn],
      }),
    );

    const accessLogGroup = new logs.LogGroup(this, 'ApiAccessLogs', {
      logGroupName: `/aws/apigateway/saathi-${config.envName}`,
      retention: config.retainDataOnDelete
        ? logs.RetentionDays.THREE_MONTHS
        : logs.RetentionDays.ONE_WEEK,
    });

    this.restApi = new apigateway.RestApi(this, 'SaathiRestApi', {
      restApiName: `saathi-${config.envName}-api`,
      description: `Saathi (${config.envName}) API Gateway with request validation and throttling`,
      deployOptions: {
        stageName: config.envName,
        tracingEnabled: true,
        metricsEnabled: true,
        loggingLevel: apigateway.MethodLoggingLevel.INFO,
        accessLogDestination: new apigateway.LogGroupLogDestination(accessLogGroup),
        accessLogFormat: apigateway.AccessLogFormat.jsonWithStandardFields(),
        throttlingRateLimit: config.apiThrottling.generalRateLimit,
        throttlingBurstLimit: config.apiThrottling.generalBurstLimit,
        methodOptions: {
          '/api/auth/login-url/GET': {
            throttlingRateLimit: config.apiThrottling.authRateLimit,
            throttlingBurstLimit: config.apiThrottling.authBurstLimit,
          },
          '/api/auth/callback/POST': {
            throttlingRateLimit: config.apiThrottling.authRateLimit,
            throttlingBurstLimit: config.apiThrottling.authBurstLimit,
          },
          '/api/auth/phone/start/POST': {
            throttlingRateLimit: config.apiThrottling.authRateLimit,
            throttlingBurstLimit: config.apiThrottling.authBurstLimit,
          },
          '/api/auth/phone/verify/POST': {
            throttlingRateLimit: config.apiThrottling.authRateLimit,
            throttlingBurstLimit: config.apiThrottling.authBurstLimit,
          },
        },
      },
      defaultCorsPreflightOptions: {
        allowOrigins: config.allowedOrigins,
        allowMethods: ['GET', 'POST', 'OPTIONS'],
        allowHeaders: ['Content-Type', 'X-Requested-With'],
        allowCredentials: true,
      },
    });

    const bodyValidator = new apigateway.RequestValidator(this, 'StrictBodyValidator', {
      restApi: this.restApi,
      requestValidatorName: `saathi-${config.envName}-body-validator`,
      validateRequestBody: true,
      validateRequestParameters: true,
    });

    const callbackModel = this.restApi.addModel('AuthCallbackModel', {
      contentType: 'application/json',
      schema: {
        type: apigateway.JsonSchemaType.OBJECT,
        required: ['code', 'state'],
        additionalProperties: false,
        properties: {
          code: { type: apigateway.JsonSchemaType.STRING, minLength: 4, maxLength: 512 },
          state: { type: apigateway.JsonSchemaType.STRING, minLength: 8, maxLength: 256 },
        },
      },
    });

    const intentModel = this.restApi.addModel('AuthIntentModel', {
      contentType: 'application/json',
      schema: {
        type: apigateway.JsonSchemaType.OBJECT,
        required: ['intent'],
        additionalProperties: false,
        properties: {
          intent: {
            type: apigateway.JsonSchemaType.STRING,
            enum: ['need_help', 'book_for_parent', 'want_to_help'],
          },
        },
      },
    });

    const phoneStartModel = this.restApi.addModel('PhoneStartModel', {
      contentType: 'application/json',
      schema: {
        type: apigateway.JsonSchemaType.OBJECT,
        required: ['phoneNumber'],
        additionalProperties: false,
        properties: {
          phoneNumber: {
            type: apigateway.JsonSchemaType.STRING,
            pattern: '^\\+91[6-9]\\d{9}$',
          },
        },
      },
    });

    const phoneVerifyModel = this.restApi.addModel('PhoneVerifyModel', {
      contentType: 'application/json',
      schema: {
        type: apigateway.JsonSchemaType.OBJECT,
        required: ['otpId', 'code', 'phoneNumber'],
        additionalProperties: false,
        properties: {
          otpId: { type: apigateway.JsonSchemaType.STRING, minLength: 8, maxLength: 128 },
          code: { type: apigateway.JsonSchemaType.STRING, pattern: '^\\d{4}$' },
          phoneNumber: {
            type: apigateway.JsonSchemaType.STRING,
            pattern: '^\\+91[6-9]\\d{9}$',
          },
        },
      },
    });

    const apiRoot = this.restApi.root.addResource('api');
    const healthRes = apiRoot.addResource('health');
    healthRes.addMethod('GET', new apigateway.LambdaIntegration(healthLambda));

    const authRes = apiRoot.addResource('auth');
    const authIntegration = new apigateway.LambdaIntegration(this.authLambda);

    authRes.addResource('login-url').addMethod('GET', authIntegration);
    authRes.addResource('session').addMethod('GET', authIntegration);
    authRes.addResource('refresh').addMethod('POST', authIntegration);
    authRes.addResource('logout').addMethod('POST', authIntegration);
    authRes.addResource('logout-all').addMethod('POST', authIntegration);

    authRes.addResource('callback').addMethod('POST', authIntegration, {
      requestValidator: bodyValidator,
      requestModels: { 'application/json': callbackModel },
    });

    authRes.addResource('intent').addMethod('POST', authIntegration, {
      requestValidator: bodyValidator,
      requestModels: { 'application/json': intentModel },
    });

    const phoneRes = authRes.addResource('phone');
    phoneRes.addResource('start').addMethod('POST', authIntegration, {
      requestValidator: bodyValidator,
      requestModels: { 'application/json': phoneStartModel },
    });
    phoneRes.addResource('verify').addMethod('POST', authIntegration, {
      requestValidator: bodyValidator,
      requestModels: { 'application/json': phoneVerifyModel },
    });

    // Part 2: Elders, Bookings, and Location API routes
    const bookingIntegration = new apigateway.LambdaIntegration(this.bookingLambda);

    const eldersRes = apiRoot.addResource('elders');
    eldersRes.addMethod('GET', bookingIntegration);
    eldersRes.addMethod('POST', bookingIntegration);

    const bookingsRes = apiRoot.addResource('bookings');
    bookingsRes.addMethod('GET', bookingIntegration);
    bookingsRes.addMethod('POST', bookingIntegration);
    bookingsRes.addResource('estimate').addMethod('POST', bookingIntegration);
    bookingsRes.addResource('parse-hindi').addMethod('POST', bookingIntegration);

    const bookingByIdRes = bookingsRes.addResource('{id}');
    bookingByIdRes.addMethod('GET', bookingIntegration);
    bookingByIdRes.addResource('request').addMethod('POST', bookingIntegration);
    bookingByIdRes.addResource('cancel').addMethod('POST', bookingIntegration);

    const locationRes = apiRoot.addResource('location');
    locationRes.addResource('suggest').addMethod('GET', bookingIntegration);
    locationRes.addResource('route').addMethod('POST', bookingIntegration);
    locationRes.addResource('reverse').addMethod('POST', bookingIntegration);

    // Part 4: Payment webhook & Volunteer earnings routes (wired to booking/visit API)
    const paymentsRes = apiRoot.addResource('payments');
    paymentsRes
      .addResource('razorpay')
      .addResource('webhook')
      .addMethod('POST', bookingIntegration);

    const volunteersRes = apiRoot.addResource('volunteers');
    volunteersRes.addResource('earnings').addMethod('GET', bookingIntegration);

    const usagePlan = this.restApi.addUsagePlan('SaathiUsagePlan', {
      name: `saathi-${config.envName}-usage-plan`,
      throttle: {
        rateLimit: config.apiThrottling.generalRateLimit,
        burstLimit: config.apiThrottling.generalBurstLimit,
      },
    });

    usagePlan.addApiStage({
      stage: this.restApi.deploymentStage,
    });

    new CfnOutput(this, 'ApiUrl', { value: this.restApi.url });
  }
}
