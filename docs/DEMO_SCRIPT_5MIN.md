# 5-Minute Judge Demo Script — Saathi (Apno Saath)

1. **0:00–0:45 — Elder-Friendly Landing Page (`/`):**
   - Show calm high-contrast design (`18px` Atkinson Hyperlegible + Noto Sans Devanagari), toggle **हिंदी / English**, toggle **Larger text**, and click **Emergency numbers** (`112` / `108`) showing *"Saathi is not an emergency service"*.
2. **0:45–1:30 — Family Booking for "Maa" (`/book`):**
   - Choose **Book for my parent** -> select/add **Maa**, pick **Hospital visit**, pick **Kankarbagh -> PMCH Hospital** (Amazon Location autocomplete + geohash), choose **Tomorrow 10:00 AM**, show dark **PriceCard** (`₹200 for first 2 hrs`, *"Medicines and other bills are extra, at actual cost"*), tap **Request helper**.
3. **1:30–2:15 — Multi-Volunteer Broadcast & First-Accept-Wins (`/volunteer/dashboard`):**
   - Open two volunteer browsers, toggle **Online**. Request appears simultaneously with a 30s countdown (no client phone shown).
   - Volunteer 1 clicks **Accept** -> Volunteer 2 immediately sees **"Already taken by another helper."**
4. **2:15–3:15 — Door OTP Handover & Bill with Photo (`/bookings/:id` + `/volunteer/visit/:id`):**
   - Volunteer marks **On the way** -> **Arrived**.
   - Elder/family sees **"Is this your helper?"** -> taps **"Yes, this is them"** -> 4-digit OTP appears in 4 large boxes.
   - Volunteer enters the 4-digit code -> visit moves to `IN_PROGRESS`, ticks checklist, uploads a medicine bill photo (presigned S3 URL).
5. **3:15–4:00 — Completion, UPI Test Payment, PDF Receipt & Bedrock Recap:**
   - Volunteer clicks **Complete visit** -> final amount recalculated. Client triggers **Razorpay Test Mode UPI**, receives **PDF Receipt** + plain-language **Visit recap**, and submits a 5-star rating.
6. **4:00–5:00 — Admin Panel (`/admin`) & AWS Architecture Walkthrough:**
   - Open `/admin`: show KYC verification queue (Rekognition similarity score + audited ID view), Live Bookings & Alerts, PricingConfig versioning, and Audit Logs.
   - Walk through AWS stack: CloudFront + WAF -> API Gateway -> TypeScript Lambdas -> DynamoDB (single-table + conditional writes) -> Step Functions -> WebSocket API -> S3 (KMS) -> Cognito -> Location Service -> Rekognition -> Bedrock Guardrails -> CloudWatch + CloudTrail + Budgets.
