export type SaathiEnvName = 'dev' | 'staging' | 'prod';

export interface SaathiEnvConfig {
  envName: SaathiEnvName;
  region: string;
  account: string;
  appDomain: string;
  allowedOrigins: string[];
  callbackUrls: string[];
  logoutUrls: string[];
  cognitoDomainPrefix: string;
  googleClientId: string;
  googleClientSecretName: string;
  enableBotControl: boolean;
  globalWafRateLimitPer5Min: number;
  authWafRateLimitPer5Min: number;
  apiThrottling: {
    generalRateLimit: number;
    generalBurstLimit: number;
    authRateLimit: number;
    authBurstLimit: number;
  };
  retainDataOnDelete: boolean;
}

export function getEnvConfig(envName: SaathiEnvName): SaathiEnvConfig {
  const account = process.env.CDK_DEFAULT_ACCOUNT ?? process.env.AWS_ACCOUNT_ID ?? '123456789012';
  const region = process.env.CDK_DEFAULT_REGION ?? process.env.AWS_REGION ?? 'ap-south-1';

  const configs: Record<SaathiEnvName, SaathiEnvConfig> = {
    dev: {
      envName: 'dev',
      region,
      account,
      appDomain: process.env.APP_DOMAIN_NAME ?? 'dev.saathi.example.in',
      allowedOrigins: ['https://dev.saathi.example.in', 'http://localhost:5173'],
      callbackUrls: [
        'https://dev.saathi.example.in/auth/callback',
        'http://localhost:5173/auth/callback',
      ],
      logoutUrls: ['https://dev.saathi.example.in/', 'http://localhost:5173/'],
      cognitoDomainPrefix: `saathi-dev-${account.slice(-4)}`,
      googleClientId: process.env.GOOGLE_CLIENT_ID ?? 'REPLACE_WITH_GOOGLE_CLIENT_ID',
      googleClientSecretName: 'saathi/dev/google-oauth-client-secret',
      enableBotControl: process.env.ENABLE_WAF_BOT_CONTROL === 'true',
      globalWafRateLimitPer5Min: 100,
      authWafRateLimitPer5Min: 10,
      apiThrottling: {
        generalRateLimit: 50,
        generalBurstLimit: 100,
        authRateLimit: 5,
        authBurstLimit: 10,
      },
      retainDataOnDelete: false,
    },
    staging: {
      envName: 'staging',
      region,
      account,
      appDomain: process.env.APP_DOMAIN_NAME ?? 'staging.saathi.example.in',
      allowedOrigins: ['https://staging.saathi.example.in'],
      callbackUrls: ['https://staging.saathi.example.in/auth/callback'],
      logoutUrls: ['https://staging.saathi.example.in/'],
      cognitoDomainPrefix: `saathi-staging-${account.slice(-4)}`,
      googleClientId: process.env.GOOGLE_CLIENT_ID ?? 'REPLACE_WITH_GOOGLE_CLIENT_ID',
      googleClientSecretName: 'saathi/staging/google-oauth-client-secret',
      enableBotControl: true,
      globalWafRateLimitPer5Min: 100,
      authWafRateLimitPer5Min: 10,
      apiThrottling: {
        generalRateLimit: 100,
        generalBurstLimit: 200,
        authRateLimit: 10,
        authBurstLimit: 20,
      },
      retainDataOnDelete: true,
    },
    prod: {
      envName: 'prod',
      region,
      account,
      appDomain: process.env.APP_DOMAIN_NAME ?? 'saathi.example.in',
      allowedOrigins: ['https://saathi.example.in'],
      callbackUrls: ['https://saathi.example.in/auth/callback'],
      logoutUrls: ['https://saathi.example.in/'],
      cognitoDomainPrefix: `saathi-prod-${account.slice(-4)}`,
      googleClientId: process.env.GOOGLE_CLIENT_ID ?? 'REPLACE_WITH_GOOGLE_CLIENT_ID',
      googleClientSecretName: 'saathi/prod/google-oauth-client-secret',
      enableBotControl: true,
      globalWafRateLimitPer5Min: 100,
      authWafRateLimitPer5Min: 10,
      apiThrottling: {
        generalRateLimit: 200,
        generalBurstLimit: 400,
        authRateLimit: 10,
        authBurstLimit: 25,
      },
      retainDataOnDelete: true,
    },
  };

  return configs[envName];
}
