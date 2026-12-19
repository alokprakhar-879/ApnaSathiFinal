import { CfnOutput, SecretValue, Stack, type StackProps } from 'aws-cdk-lib';
import * as amplify from 'aws-cdk-lib/aws-amplify';
import type { Construct } from 'constructs';
import type { SaathiEnvConfig } from './config.js';

export interface HostingStackProps extends StackProps {
  config: SaathiEnvConfig;
  apiUrl: string;
  cognitoClientId: string;
  githubOwner?: string;
  githubRepo?: string;
  githubTokenSecretName?: string;
}

/**
 * AWS Amplify Hosting stack for the React + TypeScript PWA.
 */
export class SaathiHostingStack extends Stack {
  public readonly amplifyApp: amplify.CfnApp;

  constructor(scope: Construct, id: string, props: HostingStackProps) {
    super(scope, id, props);
    const { config, apiUrl, cognitoClientId } = props;

    const owner = props.githubOwner ?? process.env.GITHUB_REPO_OWNER ?? 'your-org';
    const repo = props.githubRepo ?? process.env.GITHUB_REPO_NAME ?? 'apna-sathi';
    const tokenSecret = props.githubTokenSecretName ?? 'saathi/github-token';

    const buildSpec = [
      'version: 1',
      'applications:',
      '  - appRoot: apps/web',
      '    frontend:',
      '      phases:',
      '        preBuild:',
      '          commands:',
      '            - corepack enable',
      '            - pnpm install --frozen-lockfile',
      '        build:',
      '          commands:',
      '            - pnpm --filter @saathi/shared build',
      '            - pnpm --filter @saathi/web build',
      '      artifacts:',
      '        baseDirectory: dist',
      '        files:',
      '          - "**/*"',
      '      cache:',
      '        paths:',
      '          - ../../node_modules/**/*',
    ].join('\n');

    this.amplifyApp = new amplify.CfnApp(this, 'SaathiAmplifyApp', {
      name: `saathi-${config.envName}-web`,
      platform: 'WEB',
      repository: `https://github.com/${owner}/${repo}`,
      oauthToken: SecretValue.secretsManager(tokenSecret).unsafeUnwrap(),
      buildSpec,
      customRules: [
        {
          source: '</^[^.]+$|\\.(?!(css|gif|ico|jpg|js|png|txt|svg|woff|woff2|ttf|map|json|webp|webmanifest)$)([^.]+$)/>',
          target: '/index.html',
          status: '200',
        },
      ],
      customHeaders: [
        'customHeaders:',
        '  - pattern: "**/*"',
        '    headers:',
        '      - key: Strict-Transport-Security',
        '        value: "max-age=63072000; includeSubDomains; preload"',
        '      - key: X-Content-Type-Options',
        '        value: nosniff',
        '      - key: X-Frame-Options',
        '        value: DENY',
        '      - key: Referrer-Policy',
        '        value: strict-origin-when-cross-origin',
      ].join('\n'),
      environmentVariables: [
        { name: 'VITE_APP_ENV', value: config.envName },
        { name: 'VITE_API_BASE_URL', value: apiUrl },
        {
          name: 'VITE_COGNITO_DOMAIN',
          value: `https://${config.cognitoDomainPrefix}.auth.${config.region}.amazoncognito.com`,
        },
        { name: 'VITE_COGNITO_CLIENT_ID', value: cognitoClientId },
        { name: 'VITE_REDIRECT_URI', value: config.callbackUrls[0] ?? '' },
        { name: 'VITE_POST_LOGOUT_URI', value: config.logoutUrls[0] ?? '' },
        { name: 'VITE_COOKIE_SECURE', value: 'true' },
      ],
    });

    const branchName = config.envName === 'prod' ? 'main' : config.envName;
    new amplify.CfnBranch(this, 'SaathiAmplifyBranch', {
      appId: this.amplifyApp.attrAppId,
      branchName,
      enableAutoBuild: true,
      stage: config.envName === 'prod' ? 'PRODUCTION' : 'DEVELOPMENT',
    });

    new CfnOutput(this, 'AmplifyAppId', { value: this.amplifyApp.attrAppId });
    new CfnOutput(this, 'AmplifyDefaultDomain', { value: this.amplifyApp.attrDefaultDomain });
  }
}
