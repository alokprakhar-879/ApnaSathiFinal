# Saathi (Apno Saath) — Part 1: Foundation, Design System, Landing Page, Login & Security Gatekeeper

Saathi (Apno Saath) is an elder-companion web platform where elders or their children living away can request a verified local volunteer for errands, hospital visits, and full-day help. Nearby verified volunteers receive the broadcast, and the first to accept takes the visit. Elders confirm the helper at the door with a 4-digit OTP. Payment is strictly per booking (Cash or UPI).

> **Important:** Saathi is **not** an emergency service. Official Indian emergency helplines (`112` general, `108` ambulance) are surfaced across the site from a central configuration table.

---

## Monorepo Layout

- `apps/web`: React + TypeScript (Vite) installable PWA, elder-friendly design system, English & Hindi (`react-i18next`), landing page, login, OAuth callback, and post-login role selection.
- `packages/shared`: Shared TypeScript types, service & helpline configs, integer-paise money utilities (no floats), and the shared 4-digit OTP verification & audit module.
- `services`: AWS Lambda TypeScript handlers (auth cookie BFF, phone OTP auth, Cognito custom auth triggers, health check) and atomic DynamoDB rate-limiter helper.
- `infra`: AWS CDK (TypeScript) infrastructure stacks for `dev`, `staging`, and `prod`:
  - `Saathi-{env}-Data`: KMS-encrypted DynamoDB rate-limit & audit tables (with TTL) + Secrets Manager OTP HMAC pepper.
  - `Saathi-{env}-Cognito`: Cognito User Pool with Google IdP, groups (`client`, `family`, `volunteer`, `admin`), 365-day refresh token / 60-min access & ID tokens, token revocation, and Custom Auth triggers.
  - `Saathi-{env}-Api`: API Gateway REST API with Usage Plans, per-route throttling, JSON Schema request validators, strict CORS, and least-privilege Lambdas.
  - `Saathi-{env}-EdgeWaf` (`us-east-1`) + `Saathi-{env}-CloudFront`: WAFv2 WebACL (AWS Managed Rules, Bot Control, global 100 req/5 min per IP, auth/OTP 10 req/5 min per IP with custom retry-after wait message) + CloudFront security headers (CSP, HSTS, `X-Content-Type-Options`, `frame-ancestors 'none'`).
  - `Saathi-{env}-Hosting`: AWS Amplify Hosting app & branch with SPA rewrites and security headers.

---

## Part 1 Setup

### Prerequisites
- Node.js `>= 20` (tested with Node 22)
- `pnpm >= 10`
- AWS CLI v2 & AWS CDK CLI (`aws-cdk`) configured for deploying to AWS

### 1. Install dependencies & verify locally
```bash
pnpm install
pnpm typecheck
pnpm test
pnpm lint
pnpm build
```

### 2. Run locally (dev)
1. Copy `.env.example` to `.env` and fill in your `COGNITO_DOMAIN` and `COGNITO_CLIENT_ID` (once Cognito is deployed, or test Phone OTP locally with `ALLOW_DEV_OTP_PREVIEW=true`).
2. Start the local auth dev server (terminal 1):
   ```bash
   npx tsx services/src/devServer.ts
   ```
3. Start the Vite frontend (terminal 2):
   ```bash
   pnpm dev
   ```
4. Open `http://localhost:5173`.

### 3. Deploy Part 1 stacks to AWS (`dev`)
1. Bootstrap CDK in both your primary region (`ap-south-1`) and `us-east-1` (required for CloudFront WAFv2):
   ```bash
   npx cdk bootstrap aws://<ACCOUNT_ID>/ap-south-1
   npx cdk bootstrap aws://<ACCOUNT_ID>/us-east-1
   ```
2. Create the Google OAuth secret in AWS Secrets Manager (see section below), then deploy:
   ```bash
   cd infra
   npx cdk deploy --all -c env=dev
   ```

---

## Step-by-Step: Google OAuth Client & Cognito Connection

Follow these exact steps to create the Google OAuth 2.0 client and connect it to Amazon Cognito:

1. **Open Google Cloud Console**
   - Go to [Google Cloud Console](https://console.cloud.google.com/) and select or create a project (e.g. `saathi-dev`).
2. **Configure OAuth Consent Screen**
   - Go to **APIs & Services -> OAuth consent screen**.
   - Choose **External** (or Internal for Workspace testing) and click **Create**.
   - App name: `Saathi (Apno Saath)`, User support email & Developer contact: your email.
   - Add scopes: `openid`, `email`, `profile`.
   - Save and continue (add your test Google accounts under **Test users** while in Testing status).
3. **Create OAuth 2.0 Client ID**
   - Go to **APIs & Services -> Credentials -> Create Credentials -> OAuth client ID**.
   - Application type: **Web application** (`Saathi Web via Cognito`).
   - **Authorized JavaScript origins**:
     - `https://<your-cognito-domain-prefix>.auth.ap-south-1.amazoncognito.com`
   - **Authorized redirect URIs**:
     - `https://<your-cognito-domain-prefix>.auth.ap-south-1.amazoncognito.com/oauth2/idpresponse`
   - Click **Create** and copy the **Client ID** and **Client Secret**.
4. **Store Client Secret in AWS Secrets Manager (never in code)**
   ```bash
   aws secretsmanager create-secret \
     --name saathi/dev/google-oauth-client-secret \
     --secret-string "<YOUR_GOOGLE_CLIENT_SECRET>" \
     --region ap-south-1
   ```
5. **Deploy Cognito Stack with your Google Client ID**
   ```bash
   GOOGLE_CLIENT_ID="<YOUR_GOOGLE_CLIENT_ID>" npx cdk deploy Saathi-dev-Cognito -c env=dev
   ```
6. **Verify App Client Callback URLs**
   - Confirm `http://localhost:5173/auth/callback` (local dev) and `https://dev.saathi.example.in/auth/callback` (deployed dev) are listed in the Cognito App Client callback URLs, and logout URLs match.

---

## Manual Checklist (What You Must Do Manually)

- [ ] **AWS Account & IAM**: Configure an AWS IAM user/SSO profile with permissions to bootstrap and deploy CDK stacks in `ap-south-1` and `us-east-1`.
- [ ] **Google Cloud Console**: Create the OAuth Consent Screen and Web OAuth Client ID using `https://<cognito-domain>/oauth2/idpresponse` as the authorized redirect URI.
- [ ] **AWS Secrets Manager**:
  - Store Google OAuth client secret at `saathi/{env}/google-oauth-client-secret`.
  - Store GitHub personal access token for Amplify Hosting at `saathi/github-token` (if deploying Amplify Hosting via CDK).
- [ ] **Domain & DNS (Route 53 / Registrar)**: Point your custom domain (`dev.saathi.example.in`, `staging.saathi.example.in`, `saathi.example.in`) to the CloudFront distribution / Amplify Hosting app and attach an ACM certificate in `us-east-1` when binding the custom domain.
- [ ] **Environment Variables**: Copy `.env.example` to `.env` for local runs with your deployed `COGNITO_DOMAIN`, `COGNITO_CLIENT_ID`, and `GOOGLE_CLIENT_ID`.

---

## Part 2: Data Model, Pricing Engine, Location & Booking Flow

### Design Choice: Single-Table DynamoDB (`saathi-{env}-app`)
We use a **single KMS-encrypted DynamoDB table with Point-in-Time Recovery (PITR) and TTL** for all core domain entities (`User`, `ElderProfile`, `Volunteer`, `Booking`, `PricingConfig`, `EmergencyNumbers`, `AuditLog`, and `LocationCache`), separate from the Part 1 security tables (`rate-limits` and `auth-audit`). Single-table design keeps related reads fast (1 query per screen), reduces IAM surface area, and lets us enforce state-machine + optimistic-locking conditional writes atomically.

### Access-Pattern Table

| # | Access Pattern | Table / Index | Key Condition |
|---|---|---|---|
| 1 | Get pricing config by country & zone | Primary table | `pk = CONFIG#PRICING#<CC>`, `sk = ZONE#<zone>` |
| 2 | Get emergency numbers config by country | Primary table | `pk = CONFIG#EMERGENCY#<CC>`, `sk = LIST` |
| 3 | List all elders managed by a family/client account | Primary table | `pk = USER#<userId>`, `sk begins_with ELDER#` |
| 4 | Get a specific elder owned by a user | Primary table | `pk = USER#<userId>`, `sk = ELDER#<elderId>` |
| 5 | Get a booking by ID (consistent read) | Primary table | `pk = BOOKING#<bookingId>`, `sk = META` |
| 6 | List a user's bookings (newest first) | `gsi1` | `gsi1pk = USER#<userId>`, `gsi1sk begins_with BOOKING#` |
| 7 | List bookings by status & date (admin / ops / scheduler) | `gsi2` | `gsi2pk = STATUS#<status>`, `gsi2sk begins_with <dateIso>` |
| 8 | Find nearby volunteers by geohash prefix (Part 3 dispatch) | `gsi3` | `gsi3pk = GEO#<prefix5>`, `gsi3sk begins_with VOL#` |
| 9 | List volunteers by verification status (admin review) | `gsi4` | `gsi4pk = VOL_STATUS#<status>`, `gsi4sk begins_with VOL#` |
| 10 | Append / query audit log for an entity | Primary table | `pk = AUDIT#<entityType>#<id>`, `sk begins_with <iso>` |
| 11 | Cached location autocomplete / geocoding / route lookup | Primary table (TTL) | `pk = CACHE#LOC#<hash>`, `sk = VAL` |

### Data Model Diagram

```mermaid
erDiagram
  USER ||--o{ ELDER_PROFILE : manages
  USER ||--o{ BOOKING : creates
  ELDER_PROFILE ||--o{ BOOKING : "booked for"
  VOLUNTEER ||--o{ BOOKING : "assigned to"
  PRICING_CONFIG ||--o{ BOOKING : "prices"
  BOOKING ||--o{ AUDIT_LOG : "records"

  USER {
    string userId PK
    string name
    string role
    string preferredLanguage
  }
  ELDER_PROFILE {
    string elderId PK
    string ownerUserId FK
    string displayName
    int age
    string defaultPickupGeohash
  }
  VOLUNTEER {
    string volunteerId PK
    string status "pending|verified|suspended"
    string servicesOffered
    string languages
    bool online
    string geohashPrefix5
  }
  BOOKING {
    string id PK
    string createdBy FK
    string elderId FK
    string serviceType "errand|hospital|fullday"
    string status "state machine"
    string pickupGeohash
    string destGeohash
    int priceEstimateTotalPaise
    string currency "INR"
    string paymentMethod "cash|upi"
    int version
  }
  PRICING_CONFIG {
    string countryCode PK
    string zone PK
    int errandFlatPaise
    int hospitalBasePaise
    int hospitalExtraHourPaise
    int fullDayFlatPaise
    int commissionBasisPoints
  }
  AUDIT_LOG {
    string auditId PK
    string entityType
    string entityId
    string actorId
    string action
    string timestampIso
  }
```

### Booking Status State Machine (Forward-Only)
Enforced in pure TypeScript (`@saathi/shared`) **and** via DynamoDB conditional `UpdateCommand` (`bookingStatus = :expectedStatus AND version = :expectedVersion`):

```
DRAFT -> SEARCHING -> ACCEPTED -> ON_THE_WAY -> ARRIVED -> IN_PROGRESS -> COMPLETED
```
- `CANCELLED` allowed from `DRAFT`, `SEARCHING`, `ACCEPTED`, `ON_THE_WAY`, `ARRIVED`
- `NO_VOLUNTEER_FOUND` allowed from `SEARCHING`
- Terminal states (`COMPLETED`, `CANCELLED`, `NO_VOLUNTEER_FOUND`) allow no further transitions.

### Amazon Location Service Cost Control
- All resources (`PlaceIndex`, `RouteCalculator`, `Map`) use **`RequestBasedUsage`** billing (no fixed monthly minimum in dev).
- Repeated lookups are cached in DynamoDB with TTL: autocomplete suggestions cached for **24 hours**, forward & reverse geocoding (`POST /api/location/reverse` via `SearchPlaceIndexForPosition`) for **7 days**, and routes for **24 hours**.
- Geohashes (precision 7 for points, prefix 5 for nearby volunteer queries) are computed locally in TypeScript with zero API cost.
- For offline local development, the adapter cleanly falls back to sample Patna, Bihar places.

### Dev Seed Script
To seed `saathi-dev-app` with India pricing (INR in paise), emergency numbers (`112`, `108`), 2 sample elders (`Maa`, `Papa`), and 5 fake volunteers around Patna, Bihar:
```bash
APP_TABLE_NAME=saathi-dev-app AWS_REGION=ap-south-1 npx tsx services/src/seed/seedDev.ts
```

### Optional Bedrock Hindi Request Parser
`POST /api/bookings/parse-hindi` uses Amazon Bedrock to convert a typed/dictated Hindi request into a structured draft for user confirmation. It is disabled by default (`ENABLE_BEDROCK_HINDI_PARSER=false`).

---

## Part 3: Volunteer Dashboard, Broadcast Dispatch & First-Accept-Wins

### Architecture & Justification
- **API Gateway WebSocket API** (`Saathi-{env}-RealtimeDispatch`) chosen over AppSync for lower pay-per-message cost and direct Lambda fan-out via DynamoDB TTL connection tracking.
- **AWS Step Functions** runs the widening dispatch loop (Round 1: 3 km / 45 s → Round 2: 5 km / 45 s → Round 3: 8 km / 45 s → `NO_VOLUNTEER_FOUND`), stopping immediately on acceptance.
- **SNS Fallback Alerts** notify online volunteers who have no open WebSocket connection, and alert admins on `NO_VOLUNTEER_FOUND`.
- **EventBridge Scheduler** schedule group triggers scheduled bookings at the configured lead time before the visit.
- **CloudWatch Alarm** (`saathi-{env}-dispatch-failed`) alerts when any dispatch workflow execution fails.

### Dispatch Sequence Diagram

```mermaid
sequenceDiagram
  participant Client as Client / Family Browser
  participant API as API Gateway + Lambda
  participant DDB as DynamoDB (Atomic)
  participant SFN as Step Functions
  participant WS as WebSocket / SNS
  participant V1 as Volunteer 1
  participant V2 as Volunteer 2

  Client->>API: POST /bookings/{id}/request
  API->>DDB: Conditional update DRAFT -> SEARCHING
  API->>SFN: Start dispatch (Round 1: 3km)
  SFN->>DDB: Query online VERIFIED volunteers (geohash prefix5)
  SFN->>WS: Broadcast NEW_REQUEST (no client phone)
  WS-->>V1: Incoming request card (30s countdown)
  WS-->>V2: Incoming request card (30s countdown)
  par First-accept-wins race
    V1->>API: POST /bookings/{id}/accept
    V2->>API: POST /bookings/{id}/accept
  end
  API->>DDB: Atomic conditional tx (status=SEARCHING & activeBookingId=null)
  DDB-->>API: V1 wins (200 ACCEPTED)
  DDB-->>API: V2 loses (409 Already taken)
  WS-->>V2: REQUEST_TAKEN
  WS-->>Client: BOOKING_ACCEPTED (name, verified badge, rating, ETA)
```

### Demo Script (Local Multi-Browser Test)
1. Start the local dev API (`auth + booking + location + volunteer + dispatch`):
   ```bash
   npx tsx services/src/devServer.ts
   ```
2. Start the frontend:
   ```bash
   pnpm --filter @saathi/web dev
   ```
3. Open **Browser 1** (`http://localhost:5173/book`) as client/family and submit a booking.
4. Open **Browsers 2 & 3** (`http://localhost:5173/volunteer/dashboard`), toggle **Online**, and watch the request card appear with the 30-second countdown.
5. Click **Accept** in Browser 2 — Browser 3 immediately shows **"Already taken by another helper."** and Browser 1 transitions to the accepted helper card with the **"Share status with family"** button.
6. To verify a pending volunteer in AWS dev before Part 5 Admin UI:
   ```bash
   VOLUNTEER_ID=<id> APP_TABLE_NAME=saathi-dev-app npx tsx services/src/seed/verifyVolunteer.ts
   ```

### Load Test (200 Concurrent Bookings)
```bash
BASE_URL=https://dev.saathi.example.in/api k6 run scripts/load-test-dispatch.js
```

---

## Part 4: Visit Lifecycle, Door OTP Handover, Bills, Payment, Receipt & Summary

### Visit & Payment Sequence Diagram

```mermaid
sequenceDiagram
  participant Elder as Elder / Family
  participant Vol as Assigned Volunteer
  participant API as Visit & Payment API
  participant S3 as KMS S3 Bucket
  participant RZP as Razorpay (Test Mode)
  participant BR as Bedrock + Guardrail

  Vol->>API: POST /bookings/{id}/visit-status (ON_THE_WAY -> ARRIVED)
  API-->>Elder: WebSocket STATUS_CHANGED (ARRIVED)
  Elder->>API: POST /bookings/{id}/door-confirm ("Yes, this is them")
  API-->>Elder: 4-digit OTP (salted HMAC hash stored only)
  Vol->>API: POST /bookings/{id}/door-verify-otp (4-digit code)
  API->>API: Rate-limit + constant-time HMAC check -> IN_PROGRESS
  Vol->>API: POST /bills/presign -> PUT receipt photo -> POST /bills
  Vol->>API: POST /visit-status (COMPLETED) -> Final Amount calculated
  Elder->>API: POST /pay/upi-order (server computes amount)
  API-->>Elder: Razorpay Test Order ID
  RZP->>API: POST /payments/razorpay/webhook (HMAC verified + idempotent)
  API->>S3: Upload generated PDF receipt
  API->>BR: Generate factual Hindi/English recap (Guardrail enforced)
  API-->>Elder: Receipt PDF download + SES email + Visit recap
```

### Part 4 Demo Script
1. Start local API (`npx tsx services/src/devServer.ts`) and web app (`pnpm --filter @saathi/web dev`).
2. Accept a booking on `/volunteer/dashboard`, then click **Open active visit** (`/volunteer/visit/:id`).
3. Click **Mark On the way** -> **Mark Arrived at door**.
4. In the Client/Family browser (`/bookings/:id`), tap **"Yes, this is them"** to generate the 4-digit door OTP.
5. Enter that 4-digit code on the volunteer screen to move the visit to `IN_PROGRESS`.
6. Tick checklist items, add a medicine bill with receipt photo, and click **Complete visit**.
7. Confirm Cash or create a Razorpay Test Mode UPI order; once paid, download the **PDF Receipt**, read the **Visit recap**, and submit a 1–5 star rating.

### CloudWatch Alarms Added in Part 4
- `saathi-{env}-payment-errors`: alerts on payment processing errors (`Saathi/Payments` namespace).
- `saathi-{env}-webhook-failures`: alerts on invalid signatures or webhook processing failures.

---

## Part 5: Verification, Admin Panel, Privacy (DPDP/GDPR), Observability & Launch Readiness

### High-Level AWS Architecture

```mermaid
flowchart LR
  User["Elder / Family / Volunteer Browser (PWA)"] --> CF["CloudFront + Edge WAFv2 (us-east-1)"]
  CF --> S3Web["Amplify / S3 Web Assets"]
  CF --> APIGW["API Gateway REST + Request Validation"]
  User <--> WS["API Gateway WebSocket API"]
  APIGW --> AuthL["Auth & OTP Lambda"]
  APIGW --> BookL["Booking / Dispatch / Visit / Admin Lambdas"]
  AuthL --> Cognito["Cognito (Google PKCE + MFA)"]
  BookL --> DDB["DynamoDB Single Table + TTL Tables (KMS + PITR)"]
  BookL --> SFN["Step Functions Widening Dispatch"]
  BookL --> Loc["Amazon Location Service"]
  BookL --> Rek["Amazon Rekognition + Textract"]
  BookL --> Bed["Amazon Bedrock + Guardrails"]
  BookL --> S3Rec["S3 Receipts & KYC Buckets (KMS Private)"]
  BookL --> SNS["SNS / SES Notifications"]
  APIGW --> CW["CloudWatch Dashboard, Alarms, X-Ray, CloudTrail & Budgets"]
```

### Privacy & Personal Data Inventory (DPDP Act 2023 & GDPR)

| Personal Data | Purpose (Why) | Storage Location | Retention Period |
|---|---|---|---|
| Name, email, phone number | Account login, booking coordination, support | Cognito User Pool + `saathi-{env}-app` (KMS) | Until account deletion |
| Elder profile (name, age, notes, pickup address) | Family bookings for elders | `saathi-{env}-app` (KMS + PITR) | Until deleted by owner or account deletion |
| Optional Health & Needs (mobility, allergies, regular meds) | Visit-relevant safety context shared ONLY after acceptance | `saathi-{env}-app` (KMS, explicit consent) | Deleted immediately on withdrawal or delete request |
| Volunteer KYC (Gov ID photo, selfie, local reference) | Human admin identity verification | Private S3 `saathi-{env}-kyc-*` (KMS) + Rekognition score only | Reviewed on signup; purged on account deletion |
| Door OTP hashes & auth/OTP audit logs | Door confirmation security & lockout enforcement | `saathi-{env}-auth-audit` (KMS + TTL) | 90 days TTL |
| Bills, receipt photos, payment & tax records | Actual-bill reimbursement & statutory accounting | Private S3 `saathi-{env}-receipts-*` (KMS) + `saathi-{env}-app` | 8 years (statutory Indian tax/accounting exception on deletion) |
| Location & WebSocket connections | Nearby dispatch & live updates | `saathi-{env}-ws-connections` / cache (TTL) | 2 hours – 24 hours TTL |

### Configurable Data Residency
- Default AWS region: **`ap-south-1` (Mumbai)** (`infra/lib/config.ts` -> `AWS_REGION`).
- To add another region (e.g. `eu-west-1` or `us-east-1`): add an entry in `infra/lib/config.ts` with the target `region`, `cognitoDomainPrefix`, and country `PricingConfig` / `EmergencyHelpline` config, then deploy a regional stack set (`CDK_DEFAULT_REGION=<region> npx cdk deploy --all -c env=<env>`).

### WCAG 2.1 AA Manual Accessibility Checklist & Compact Header
- **Compact Sticky Header (`60px`):** Single-line header with Saathi logo + round Emergency phone button (`48×48px`) + Menu button (`48×48px`) — never wraps at `320px` even with Hindi + Extra large text.
- **Accessible Menu:** Slide-in sheet on mobile / dropdown on desktop with focus trap, `Esc` close returning focus to Menu button, Language (`हिंदी / English`), Text size (`Normal / Large / Extra large`), High contrast (`On / Off`), Emergency numbers (`112`, `108`, local hospital), navigation links, and Logout controls (when signed in). Preferences persist per device and per account.
- **Contrast:** Body `#14272E` on `#FFFBF5` (> 14:1, exceeds AAA 7:1); Deep Teal `#0F4C5C` with `#FFFFFF` (> 9:1); Burnt Orange `#A64B00` with `#FFFFFF` (> 5.6:1, passes AA); optional High Contrast mode.
- **Focus & Keyboard:** `3px #0F4C5C` focus outline with `2px` offset, Skip-to-main link, full keyboard navigation across forms, Menu, OTP boxes, and bottom sheets.
- **Labels & Motion:** Every icon paired with visible text; `aria-label` / `aria-pressed` / `role="alert"` used consistently; `prefers-reduced-motion` honored; base `18px` font scales cleanly with the **Larger text** toggle and browser 200% zoom.

### Testing, Load & Docs Index
- **Playwright E2E + Axe Accessibility:** `apps/web/e2e/saathi.spec.ts`
- **500-Booking / 200-Volunteer Load Test:** `k6 run scripts/load-test-500-bookings.js`
- **API Spec:** [docs/openapi.yaml](file:///d:/Desktop/ApnaSathi/Apna_Sathi/docs/openapi.yaml)
- **Security Review:** [docs/OWASP_TOP_10_CHECKLIST.md](file:///d:/Desktop/ApnaSathi/Apna_Sathi/docs/OWASP_TOP_10_CHECKLIST.md)
- **Incident Runbook:** [docs/INCIDENT_RUNBOOK.md](file:///d:/Desktop/ApnaSathi/Apna_Sathi/docs/INCIDENT_RUNBOOK.md)
- **Bihar Launch Checklist:** [docs/LAUNCH_CHECKLIST_BIHAR.md](file:///d:/Desktop/ApnaSathi/Apna_Sathi/docs/LAUNCH_CHECKLIST_BIHAR.md)
- **5-Min Judge Demo Script:** [docs/DEMO_SCRIPT_5MIN.md](file:///d:/Desktop/ApnaSathi/Apna_Sathi/docs/DEMO_SCRIPT_5MIN.md)
- **User Research (empty template):** [docs/USER_RESEARCH.md](file:///d:/Desktop/ApnaSathi/Apna_Sathi/docs/USER_RESEARCH.md)
