#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { SaathiApiStack } from '../lib/api-stack.js';
import { SaathiCognitoStack } from '../lib/cognito-stack.js';
import { getEnvConfig, type SaathiEnvName } from '../lib/config.js';
import { SaathiDataStack } from '../lib/data-stack.js';
import { SaathiHostingStack } from '../lib/hosting-stack.js';
import { SaathiLocationStack } from '../lib/location-stack.js';
import { SaathiObservabilityStack } from '../lib/observability-stack.js';
import { SaathiRealtimeDispatchStack } from '../lib/realtime-dispatch-stack.js';
import { SaathiVisitStorageStack } from '../lib/visit-storage-stack.js';
import { SaathiCloudFrontStack, SaathiEdgeWafStack } from '../lib/waf-cloudfront-stack.js';

const app = new cdk.App();
const rawEnv = (app.node.tryGetContext('env') ?? process.env.SAATHI_ENV ?? 'dev') as string;
const envName: SaathiEnvName =
  rawEnv === 'staging' || rawEnv === 'prod' ? rawEnv : 'dev';

const config = getEnvConfig(envName);

const regionalEnv = {
  account: config.account,
  region: config.region,
};

const edgeWafEnv = {
  account: config.account,
  region: 'us-east-1',
};

const dataStack = new SaathiDataStack(app, `Saathi-${envName}-Data`, {
  env: regionalEnv,
  config,
});

const cognitoStack = new SaathiCognitoStack(app, `Saathi-${envName}-Cognito`, {
  env: regionalEnv,
  config,
  dataStack,
});

const locationStack = new SaathiLocationStack(app, `Saathi-${envName}-Location`, {
  env: regionalEnv,
  config,
});

const dispatchStack = new SaathiRealtimeDispatchStack(app, `Saathi-${envName}-RealtimeDispatch`, {
  env: regionalEnv,
  config,
  dataStack,
});

new SaathiVisitStorageStack(app, `Saathi-${envName}-VisitStorage`, {
  env: regionalEnv,
  config,
  dataStack,
});

const apiStack = new SaathiApiStack(app, `Saathi-${envName}-Api`, {
  env: regionalEnv,
  config,
  dataStack,
  cognitoStack,
  locationStack,
});

new SaathiObservabilityStack(app, `Saathi-${envName}-Observability`, {
  env: regionalEnv,
  config,
  dataStack,
  apiStack,
  dispatchStack,
});

const edgeWafStack = new SaathiEdgeWafStack(app, `Saathi-${envName}-EdgeWaf`, {
  env: edgeWafEnv,
  crossRegionReferences: true,
  config,
});

new SaathiCloudFrontStack(app, `Saathi-${envName}-CloudFront`, {
  env: regionalEnv,
  crossRegionReferences: true,
  config,
  apiStack,
  cloudFrontWebAclArn: edgeWafStack.webAcl.attrArn,
});

new SaathiHostingStack(app, `Saathi-${envName}-Hosting`, {
  env: regionalEnv,
  config,
  apiUrl: `https://${config.appDomain}/api`,
  cognitoClientId: cognitoStack.userPoolClient.userPoolClientId,
});
