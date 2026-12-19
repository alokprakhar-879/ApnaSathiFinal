import { CfnOutput, Duration, RemovalPolicy, Stack, type StackProps } from 'aws-cdk-lib';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as wafv2 from 'aws-cdk-lib/aws-wafv2';
import type { Construct } from 'constructs';
import type { SaathiEnvConfig } from './config.js';
import type { SaathiApiStack } from './api-stack.js';

export interface WafCloudFrontStackProps extends StackProps {
  config: SaathiEnvConfig;
  apiStack: SaathiApiStack;
  /** CloudFront WAF WebACL ARN created in us-east-1 (optional for regional-only tests) */
  cloudFrontWebAclArn?: string;
}

/**
 * Edge WAFv2 WebACL stack (must be deployed in us-east-1 for CLOUDFRONT scope).
 */
export class SaathiEdgeWafStack extends Stack {
  public readonly webAcl: wafv2.CfnWebACL;

  constructor(scope: Construct, id: string, props: StackProps & { config: SaathiEnvConfig }) {
    super(scope, id, props);
    const { config } = props;

    const rules: wafv2.CfnWebACL.RuleProperty[] = [
      {
        name: 'RateLimitAuthAndOtp',
        priority: 1,
        action: {
          block: {
            customResponse: {
              responseCode: 429,
              customResponseBodyKey: 'rateLimitWaitJson',
              responseHeaders: [{ name: 'Retry-After', value: '300' }],
            },
          },
        },
        statement: {
          rateBasedStatement: {
            limit: config.authWafRateLimitPer5Min,
            evaluationWindowSec: 300,
            aggregateKeyType: 'IP',
            scopeDownStatement: {
              orStatement: {
                statements: [
                  {
                    byteMatchStatement: {
                      fieldToMatch: { uriPath: {} },
                      positionalConstraint: 'STARTS_WITH',
                      searchString: '/api/auth',
                      textTransformations: [{ priority: 0, type: 'LOWERCASE' }],
                    },
                  },
                  {
                    byteMatchStatement: {
                      fieldToMatch: { uriPath: {} },
                      positionalConstraint: 'CONTAINS',
                      searchString: 'otp',
                      textTransformations: [{ priority: 0, type: 'LOWERCASE' }],
                    },
                  },
                ],
              },
            },
          },
        },
        visibilityConfig: {
          cloudWatchMetricsEnabled: true,
          metricName: `saathi-${config.envName}-auth-rate-limit`,
          sampledRequestsEnabled: true,
        },
      },
      {
        name: 'GlobalRateLimitPerIp',
        priority: 2,
        action: {
          block: {
            customResponse: {
              responseCode: 429,
              customResponseBodyKey: 'rateLimitWaitJson',
              responseHeaders: [{ name: 'Retry-After', value: '300' }],
            },
          },
        },
        statement: {
          rateBasedStatement: {
            limit: config.globalWafRateLimitPer5Min,
            evaluationWindowSec: 300,
            aggregateKeyType: 'IP',
          },
        },
        visibilityConfig: {
          cloudWatchMetricsEnabled: true,
          metricName: `saathi-${config.envName}-global-rate-limit`,
          sampledRequestsEnabled: true,
        },
      },
      {
        name: 'AWSManagedRulesCommonRuleSet',
        priority: 10,
        overrideAction: { none: {} },
        statement: {
          managedRuleGroupStatement: {
            vendorName: 'AWS',
            name: 'AWSManagedRulesCommonRuleSet',
          },
        },
        visibilityConfig: {
          cloudWatchMetricsEnabled: true,
          metricName: `saathi-${config.envName}-common-rules`,
          sampledRequestsEnabled: true,
        },
      },
      {
        name: 'AWSManagedRulesKnownBadInputsRuleSet',
        priority: 20,
        overrideAction: { none: {} },
        statement: {
          managedRuleGroupStatement: {
            vendorName: 'AWS',
            name: 'AWSManagedRulesKnownBadInputsRuleSet',
          },
        },
        visibilityConfig: {
          cloudWatchMetricsEnabled: true,
          metricName: `saathi-${config.envName}-bad-inputs`,
          sampledRequestsEnabled: true,
        },
      },
      {
        name: 'AWSManagedRulesAmazonIpReputationList',
        priority: 30,
        overrideAction: { none: {} },
        statement: {
          managedRuleGroupStatement: {
            vendorName: 'AWS',
            name: 'AWSManagedRulesAmazonIpReputationList',
          },
        },
        visibilityConfig: {
          cloudWatchMetricsEnabled: true,
          metricName: `saathi-${config.envName}-ip-rep`,
          sampledRequestsEnabled: true,
        },
      },
    ];

    if (config.enableBotControl) {
      rules.push({
        name: 'AWSManagedRulesBotControlRuleSet',
        priority: 40,
        overrideAction: { none: {} },
        statement: {
          managedRuleGroupStatement: {
            vendorName: 'AWS',
            name: 'AWSManagedRulesBotControlRuleSet',
            managedRuleGroupConfigs: [
              {
                awsManagedRulesBotControlRuleSet: {
                  inspectionLevel: 'COMMON',
                },
              },
            ],
          },
        },
        visibilityConfig: {
          cloudWatchMetricsEnabled: true,
          metricName: `saathi-${config.envName}-bot-control`,
          sampledRequestsEnabled: true,
        },
      });
    }

    this.webAcl = new wafv2.CfnWebACL(this, 'SaathiEdgeWebAcl', {
      name: `saathi-${config.envName}-edge-waf`,
      scope: 'CLOUDFRONT',
      defaultAction: { allow: {} },
      customResponseBodies: {
        rateLimitWaitJson: {
          contentType: 'APPLICATION_JSON',
          content: JSON.stringify({
            errorCode: 'RATE_LIMITED',
            retryAfterSeconds: 300,
            message: 'Too many requests. Please wait 5 minutes and try again.',
          }),
        },
      },
      rules,
      visibilityConfig: {
        cloudWatchMetricsEnabled: true,
        metricName: `saathi-${config.envName}-edge-waf`,
        sampledRequestsEnabled: true,
      },
    });

    new CfnOutput(this, 'WebAclArn', { value: this.webAcl.attrArn });
  }
}

export class SaathiCloudFrontStack extends Stack {
  public readonly distribution: cloudfront.Distribution;
  public readonly webBucket: s3.Bucket;

  constructor(scope: Construct, id: string, props: WafCloudFrontStackProps) {
    super(scope, id, props);
    const { config, apiStack, cloudFrontWebAclArn } = props;

    this.webBucket = new s3.Bucket(this, 'WebAssetsBucket', {
      bucketName: `saathi-${config.envName}-web-${config.account}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: config.retainDataOnDelete ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      autoDeleteObjects: !config.retainDataOnDelete,
    });

    const securityHeadersPolicy = new cloudfront.ResponseHeadersPolicy(
      this,
      'SecurityHeadersPolicy',
      {
        responseHeadersPolicyName: `saathi-${config.envName}-security-headers`,
        securityHeadersBehavior: {
          contentSecurityPolicy: {
            contentSecurityPolicy: [
              "default-src 'self'",
              "script-src 'self'",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "font-src 'self' https://fonts.gstatic.com",
              "img-src 'self' data: https://lh3.googleusercontent.com",
              `connect-src 'self' https://${config.cognitoDomainPrefix}.auth.${config.region}.amazoncognito.com`,
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join('; '),
            override: true,
          },
          strictTransportSecurity: {
            accessControlMaxAge: Duration.days(730),
            includeSubdomains: true,
            preload: true,
            override: true,
          },
          contentTypeOptions: { override: true },
          frameOptions: {
            frameOption: cloudfront.HeadersFrameOption.DENY,
            override: true,
          },
          referrerPolicy: {
            referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
            override: true,
          },
        },
        customHeadersBehavior: {
          customHeaders: [
            {
              header: 'Permissions-Policy',
              value: 'camera=(), microphone=(), geolocation=(self)',
              override: true,
            },
          ],
        },
      },
    );

    const apiOriginDomain = `${apiStack.restApi.restApiId}.execute-api.${config.region}.amazonaws.com`;

    this.distribution = new cloudfront.Distribution(this, 'SaathiDistribution', {
      comment: `Saathi (${config.envName}) CloudFront + Security Headers`,
      webAclId: cloudFrontWebAclArn,
      defaultRootObject: 'index.html',
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(this.webBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: securityHeadersPolicy,
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new origins.HttpOrigin(apiOriginDomain, {
            originPath: `/${config.envName}`,
            protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
          }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          responseHeadersPolicy: securityHeadersPolicy,
        },
      },
      errorResponses: [
        {
          httpStatus: 404,
          responseHttpStatus: 200,
          responsePagePath: '/index.html',
          ttl: Duration.minutes(5),
        },
      ],
    });

    new CfnOutput(this, 'CloudFrontUrl', {
      value: `https://${this.distribution.distributionDomainName}`,
    });
  }
}
