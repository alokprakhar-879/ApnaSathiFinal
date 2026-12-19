# Incident Runbook — Saathi (Apno Saath)

## Escalation Contacts (Update before Pilot Launch)
- **Primary On-Call Engineer:** `<ONCALL_ENGINEER_NAME / PHONE / EMAIL>`
- **Operations / Volunteer Lead (Bihar Pilot):** `<OPS_LEAD_NAME / PHONE / EMAIL>`
- **Security / DPO Lead:** `<DPO_NAME / EMAIL>`
- **SNS Alert Topic:** `saathi-{env}-dispatch-alerts`

---

### 1. Dispatch Failing (`saathi-{env}-dispatch-failed` alarm)
1. Open CloudWatch Dashboard `saathi-{env}-operations` and Step Functions console (`saathi-{env}-dispatch`) to inspect the failed execution input & error trace.
2. Check DynamoDB `saathi-{env}-app` (`gsi3` volunteer queries) and WebSocket `$connect` logs for throttling or token rejections.
3. Verify `online` verified volunteers exist in the target geohash; if Step Functions is degraded, instruct Ops Lead to manually call standby verified helpers while deploying a fix.

### 2. Payments Failing or Webhook Errors (`saathi-{env}-payment-errors` / `webhook-failures`)
1. Check CloudWatch Logs for `BookingHandlerFn` / `VisitHandler` and verify Razorpay dashboard webhook delivery logs.
2. Confirm Secrets Manager `saathi/{env}/razorpay-keys` contains the active `webhookSecret` matching Razorpay Dashboard.
3. Advise affected families to complete settlement via **Cash after visit** (which also issues the PDF receipt) while resolving gateway issues.

### 3. Amazon Bedrock Down or Guardrail Blocking Valid Summaries
1. Check `AWS/Bedrock` `InvocationClientErrors` on the Operations Dashboard.
2. Verify that automatic fallback to the deterministic template (`buildFallbackVisitSummary`) is succeeding so receipts are not delayed.
3. If Bedrock latency spikes, set `ENABLE_BEDROCK_VISIT_SUMMARY=false` in Lambda environment variables to bypass Bedrock cleanly until AWS service recovers.

### 4. WAF False Positives (`saathi-{env}-waf-block-spike`)
1. Open AWS WAFv2 console -> `saathi-{env}-edge-waf` -> **Sampled requests** to identify the triggered rule (`RateLimitAuthAndOtp`, `GlobalRateLimitPerIp`, or `AWSManagedRulesCommonRuleSet`).
2. Check whether legitimate shared-NAT mobile carrier IPs in Bihar are hitting the 100 req/5 min threshold.
3. Add a temporary `Count` override on the noisy managed rule or raise the global rate-limit threshold in `infra/lib/config.ts` and redeploy `Saathi-{env}-EdgeWaf`.

### 5. Suspected Data Leak or Unauthorized KYC Access
1. Immediately query `/admin/audit-logs?entityType=VOLUNTEER` or DynamoDB `AUDIT#` items and AWS CloudTrail for unexpected `ADMIN_VIEWED_KYC_DOCUMENTS` or `USER_DATA_EXPORTED` events.
2. Suspend the compromised Cognito user / admin account (`aws cognito-idp admin-user-global-sign-out` + `admin-disable-user`) and rotate `saathi/{env}/otp-hmac-secret` and S3 presigning keys.
3. Notify the DPO Lead within 1 hour to assess DPDP Act 2023 breach notification obligations.

### 6. Volunteer Misconduct Report or Door "No" Flag
1. Immediately check `/admin` -> **Reports & Disputes** for the flagged booking and contact the elder/family via Operations Lead.
2. In `/admin`, suspend or block the volunteer (`ADMIN_SET_VOLUNTEER_STATUS_SUSPENDED` / `BLOCKED`) so they cannot go online or accept any further visits.
3. If safety-critical, advise the family to dial `112` (police/emergency) or `108` (ambulance) immediately and preserve all audit logs & chat transcripts for investigation.
