import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';
import { TOKEN_LIFETIMES } from '@saathi/shared';
import type { SaathiEnvConfig } from './config.js';
import type { SaathiDataStack } from './data-stack.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface CognitoStackProps extends StackProps {
  config: SaathiEnvConfig;
  dataStack: SaathiDataStack;
}

export class SaathiCognitoStack extends Stack {
  public readonly userPool: cognito.UserPool;
  public readonly userPoolClient: cognito.UserPoolClient;
  public readonly userPoolDomain: cognito.UserPoolDomain;

  constructor(scope: Construct, id: string, props: CognitoStackProps) {
    super(scope, id, props);
    const { config, dataStack } = props;
    const removalPolicy = config.retainDataOnDelete
      ? RemovalPolicy.RETAIN
      : RemovalPolicy.DESTROY;

    const triggerEntry = path.resolve(__dirname, '../../services/src/handlers/cognitoTriggers.ts');
    const sharedEnv = {
      SAATHI_ENV: config.envName,
      OTP_HMAC_SECRET_ARN: dataStack.otpHmacSecret.secretArn,
    };

    const defineAuthFn = new NodejsFunction(this, 'DefineAuthChallengeFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      entry: triggerEntry,
      handler: 'defineAuthChallengeHandler',
      timeout: Duration.seconds(5),
      memorySize: 256,
      environment: sharedEnv,
    });

    const createAuthFn = new NodejsFunction(this, 'CreateAuthChallengeFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      entry: triggerEntry,
      handler: 'createAuthChallengeHandler',
      timeout: Duration.seconds(10),
      memorySize: 256,
      environment: sharedEnv,
    });

    const verifyAuthFn = new NodejsFunction(this, 'VerifyAuthChallengeFn', {
      runtime: lambda.Runtime.NODEJS_22_X,
      entry: triggerEntry,
      handler: 'verifyAuthChallengeResponseHandler',
      timeout: Duration.seconds(5),
      memorySize: 256,
      environment: sharedEnv,
    });

    const secretReadPolicy = new iam.PolicyStatement({
      actions: ['secretsmanager:GetSecretValue', 'secretsmanager:DescribeSecret'],
      resources: [dataStack.otpHmacSecret.secretArn],
    });
    const kmsDecryptPolicy = new iam.PolicyStatement({
      actions: ['kms:Decrypt'],
      resources: [dataStack.dataKey.keyArn],
    });
    createAuthFn.addToRolePolicy(secretReadPolicy);
    createAuthFn.addToRolePolicy(kmsDecryptPolicy);
    verifyAuthFn.addToRolePolicy(secretReadPolicy);
    verifyAuthFn.addToRolePolicy(kmsDecryptPolicy);

    this.userPool = new cognito.UserPool(this, 'SaathiUserPool', {
      userPoolName: `saathi-${config.envName}-users`,
      selfSignUpEnabled: true,
      signInAliases: { email: true, phone: true },
      autoVerify: { email: true, phone: true },
      standardAttributes: {
        fullname: { required: false, mutable: true },
        email: { required: false, mutable: true },
        phoneNumber: { required: false, mutable: true },
      },
      passwordPolicy: {
        minLength: 12,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: false,
      },
      accountRecovery: cognito.AccountRecovery.PHONE_AND_EMAIL,
      mfa: cognito.Mfa.OPTIONAL,
      mfaSecondFactor: { sms: false, otp: true },
      lambdaTriggers: {
        defineAuthChallenge: defineAuthFn,
        createAuthChallenge: createAuthFn,
        verifyAuthChallengeResponse: verifyAuthFn,
      },
      removalPolicy,
    });

    this.userPoolDomain = this.userPool.addDomain('SaathiUserPoolDomain', {
      cognitoDomain: {
        domainPrefix: config.cognitoDomainPrefix,
      },
    });

    const googleSecret = secretsmanager.Secret.fromSecretNameV2(
      this,
      'GoogleOAuthSecret',
      config.googleClientSecretName,
    );

    const googleIdp = new cognito.UserPoolIdentityProviderGoogle(this, 'GoogleIdentityProvider', {
      userPool: this.userPool,
      clientId: config.googleClientId,
      clientSecretValue: googleSecret.secretValue,
      scopes: ['openid', 'email', 'profile'],
      attributeMapping: {
        email: cognito.ProviderAttribute.GOOGLE_EMAIL,
        fullname: cognito.ProviderAttribute.GOOGLE_NAME,
        profilePicture: cognito.ProviderAttribute.GOOGLE_PICTURE,
      },
    });

    // Groups: client, family, volunteer, admin
    for (const groupName of ['client', 'family', 'volunteer', 'admin'] as const) {
      new cognito.CfnUserPoolGroup(this, `Group-${groupName}`, {
        userPoolId: this.userPool.userPoolId,
        groupName,
        description: `Saathi ${groupName} role group`,
      });
    }

    this.userPoolClient = this.userPool.addClient('SaathiWebClient', {
      userPoolClientName: `saathi-${config.envName}-web`,
      generateSecret: false, // Public/PKCE authorization code client
      authFlows: {
        custom: true,
        userSrp: true,
      },
      oAuth: {
        flows: {
          authorizationCodeGrant: true,
        },
        scopes: [cognito.OAuthScope.OPENID, cognito.OAuthScope.EMAIL, cognito.OAuthScope.PROFILE],
        callbackUrls: config.callbackUrls,
        logoutUrls: config.logoutUrls,
      },
      supportedIdentityProviders: [
        cognito.UserPoolClientIdentityProvider.GOOGLE,
        cognito.UserPoolClientIdentityProvider.COGNITO,
      ],
      accessTokenValidity: Duration.minutes(60),
      idTokenValidity: Duration.minutes(60),
      refreshTokenValidity: Duration.days(TOKEN_LIFETIMES.refreshTokenDays), // 365 days
      enableTokenRevocation: true,
      preventUserExistenceErrors: true,
    });

    this.userPoolClient.node.addDependency(googleIdp);

    new CfnOutput(this, 'UserPoolId', { value: this.userPool.userPoolId });
    new CfnOutput(this, 'UserPoolClientId', { value: this.userPoolClient.userPoolClientId });
    new CfnOutput(this, 'CognitoDomainUrl', {
      value: `https://${config.cognitoDomainPrefix}.auth.${config.region}.amazoncognito.com`,
    });
  }
}
