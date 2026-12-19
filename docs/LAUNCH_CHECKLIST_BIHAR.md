# Launch Checklist — Bihar Town Pilot (e.g. Patna)

- [ ] **Legal Review**: Have qualified Indian counsel review and finalize `Terms of Service`, `Privacy Policy (DPDP Act 2023)`, and `Volunteer Agreement` (remove `"DRAFT, REQUIRES LEGAL REVIEW"` banner and bump `LEGAL_DOC_VERSIONS`).
- [ ] **Insurance Decision**: Finalize group accident and third-party liability coverage terms and update the Insurance & Liability section in `/legal/*`.
- [ ] **Live Razorpay KYC**: Complete Razorpay merchant KYC, switch from `rzp_test_*` to live keys, and store live credentials in AWS Secrets Manager (`saathi/prod/razorpay-keys`).
- [ ] **SES & SNS SMS Production Access**: Request AWS SES production access (verify sender domain & DKIM/SPF) and AWS SNS SMS India DLT registration (Principal Entity ID + Sender ID + Hindi/English templates).
- [ ] **Domain & Certificates**: Configure production domain (`saathi.in` / `app.saathi.in`), Route 53 DNS, and ACM TLS certificate in `us-east-1` for CloudFront + Amplify Hosting.
- [ ] **Google OAuth Production Verification**: Move Google Cloud Console OAuth consent screen from `Testing` to `Published` with verified domain ownership.
- [ ] **Volunteer Recruitment & Training**: Onboard initial cohort of 15–25 local volunteers, conduct in-person safety/dignity/no-medical-advice briefing, verify IDs + local references via `/admin`.
- [ ] **Support Contact**: Publish active local helpline number & email for family support during daytime hours (7 AM – 9 PM IST).
- [ ] **Monitoring Contacts**: Confirm Ops Lead and On-Call Engineer emails/SMS are subscribed to `saathi-prod-dispatch-alerts` SNS topic and AWS Budgets alarm.
- [ ] **Budget Limits**: Confirm `SaathiObservabilityStack` monthly AWS Budget limit (`$200/mo` prod, `$25/mo` dev) and Amazon Location `RequestBasedUsage` billing plan.
