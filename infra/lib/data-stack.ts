import { RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import type { Construct } from 'constructs';
import type { SaathiEnvConfig } from './config.js';

export interface DataStackProps extends StackProps {
  config: SaathiEnvConfig;
}

export class SaathiDataStack extends Stack {
  public readonly dataKey: kms.Key;
  public readonly rateLimitsTable: dynamodb.Table;
  public readonly authAuditTable: dynamodb.Table;
  public readonly appTable: dynamodb.Table;
  public readonly otpHmacSecret: secretsmanager.Secret;

  constructor(scope: Construct, id: string, props: DataStackProps) {
    super(scope, id, props);
    const { config } = props;
    const removalPolicy = config.retainDataOnDelete
      ? RemovalPolicy.RETAIN
      : RemovalPolicy.DESTROY;

    this.dataKey = new kms.Key(this, 'DataKmsKey', {
      alias: `alias/saathi-${config.envName}-data`,
      description: `KMS key for Saathi (${config.envName}) DynamoDB tables and secrets`,
      enableKeyRotation: true,
      removalPolicy,
    });

    this.rateLimitsTable = new dynamodb.Table(this, 'RateLimitsTable', {
      tableName: `saathi-${config.envName}-rate-limits`,
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttlEpochSec',
      encryption: dynamodb.TableEncryption.CUSTOMER_MANAGED,
      encryptionKey: this.dataKey,
      pointInTimeRecoverySpecification: {
        pointInTimeRecoveryEnabled: config.retainDataOnDelete,
      },
      removalPolicy,
    });

    this.authAuditTable = new dynamodb.Table(this, 'AuthAuditTable', {
      tableName: `saathi-${config.envName}-auth-audit`,
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttlEpochSec',
      encryption: dynamodb.TableEncryption.CUSTOMER_MANAGED,
      encryptionKey: this.dataKey,
      pointInTimeRecoverySpecification: {
        pointInTimeRecoveryEnabled: config.retainDataOnDelete,
      },
      removalPolicy,
    });

    this.otpHmacSecret = new secretsmanager.Secret(this, 'OtpHmacSecret', {
      secretName: `saathi/${config.envName}/otp-hmac-secret`,
      description: 'HMAC-SHA256 pepper secret for OTP hashing and PKCE state signing',
      encryptionKey: this.dataKey,
      generateSecretString: {
        passwordLength: 48,
        excludePunctuation: true,
      },
      removalPolicy,
    });

    // Single-table app DynamoDB table for Part 2 (Users, Elders, Volunteers, Bookings, Config, Audit, Cache)
    this.appTable = new dynamodb.Table(this, 'SaathiAppTable', {
      tableName: `saathi-${config.envName}-app`,
      partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'sk', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttlEpochSec',
      encryption: dynamodb.TableEncryption.CUSTOMER_MANAGED,
      encryptionKey: this.dataKey,
      pointInTimeRecoverySpecification: {
        pointInTimeRecoveryEnabled: true,
      },
      removalPolicy,
    });

    // GSI1: Bookings by User (pk = USER#<userId>, sk = BOOKING#<createdAtIso>#<id>)
    this.appTable.addGlobalSecondaryIndex({
      indexName: 'gsi1',
      partitionKey: { name: 'gsi1pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'gsi1sk', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // GSI2: Bookings by Status & Date (pk = STATUS#<status>, sk = <dateIso>#<id>)
    this.appTable.addGlobalSecondaryIndex({
      indexName: 'gsi2',
      partitionKey: { name: 'gsi2pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'gsi2sk', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // GSI3: Volunteers by Geohash Prefix (pk = GEO#<prefix5>, sk = VOL#<volunteerId>)
    this.appTable.addGlobalSecondaryIndex({
      indexName: 'gsi3',
      partitionKey: { name: 'gsi3pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'gsi3sk', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // GSI4: Volunteers by Verification Status (pk = VOL_STATUS#<status>, sk = VOL#<volunteerId>)
    this.appTable.addGlobalSecondaryIndex({
      indexName: 'gsi4',
      partitionKey: { name: 'gsi4pk', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'gsi4sk', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });
  }
}
