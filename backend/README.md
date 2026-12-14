# Quicky backend

Backend implementation for the Quicky handmade-products marketplace. It uses Express 5, TypeScript, MongoDB/Mongoose, Zod validation, phone OTP authentication, and versioned REST APIs. The React frontend lives in [`../frontend`](../frontend) and uses these APIs for the storefront and existing staff/admin workflows.

## Requirements

- Node.js 24 Active LTS
- MongoDB Atlas or a local MongoDB **replica set**. Order placement, stock reservation, cancellation, and expiry cleanup use MongoDB transactions.
- npm

## Local setup

From the repository root, run `npm run dev` to start both the backend and frontend together. The command stops both services if either one fails and shuts them down when you press Ctrl+C. For first-time setup, install dependencies with `npm --prefix backend ci` and `npm --prefix frontend ci`, then configure `backend/.env` as described below.

1. From `backend/`, run `npm ci`.
2. Copy `.env.example` to `.env`.
3. Generate two different JWT secrets:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(64).toString('hex'))"
   ```

   Set the output separately as `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`. The example values are intentionally invalid placeholders; the server will refuse to start until they are replaced.
4. Configure `MONGODB_URI` for a replica-set MongoDB instance. For a local single-node replica set, start MongoDB with `--replSet rs0`, then run `rs.initiate()` once in `mongosh`.
5. Set `OTP_PROVIDER=development` for local development. Phone sign-in uses `FIXED_LOGIN_CODE` (default `246810` in development/test only); no SMS is sent, and the code is never returned by the API or written to logs. Fixed-code phone sign-in is disabled in public Production. For a protected Vercel Preview demonstration, configure the allowlisted test mode below.
6. Start the API with `npm run dev`.
7. Provision the first admin from a trusted terminal:

   ```powershell
   npm run admin:create -- +91XXXXXXXXXX
   ```

   The command provisions that phone number as an admin and seeds the supplied launch area (Damoh, Madhya Pradesh, PIN 470661) as disabled until the business configures fulfilment. There is no public admin-registration or role-promotion endpoint.
8. To provision a separate Super Admin account, run `npm run super-admin:create -- +91XXXXXXXXXX` from `backend/` in a trusted terminal. This assigns the `super_admin` role and writes a system audit event; it does not grant the existing `admin` role or configure store settings.
9. To provision a City Admin for the configured launch city, run `npm run city-admin:create -- +91XXXXXXXXXX` from a trusted terminal. This assigns the `city_admin` role and `Settings.city`, writes a system audit event, and does not grant store-wide admin privileges. If an active account already has an administrative or operational role, the command refuses to change it unless the operator explicitly adds `--replace-existing-role`; that reassigns the existing account (without deleting its user record or other profile data) and audits the previous role. Disabled accounts must go through the approved recovery process first. The City Admin portal currently provides city-scoped, read-only order and dashboard APIs.
10. After seller approval, provision the seller account from a trusted terminal with `npm run seller:create -- +91XXXXXXXXXX`. This assigns only the `seller` role and writes a system audit event. It can create an account for a new number or promote an active customer account; it refuses disabled accounts and accounts with another operational/admin role. Product assignment and seller onboarding workflows remain separate.
11. Configure launch settings using the protected `PUT /api/v1/admin/settings` endpoint. Enable pickup/delivery and UPI/cash only after the business has confirmed the relevant instructions, serviceable localities, PIN codes, and fees. Delivery validation matches the configured locality and PIN code; it does not verify an official municipal boundary. Select a stock reservation policy: `stockReservationHours: null` keeps stock reserved until staff/admin action; an integer from 1 to 720 enables automatic expiry of unconfirmed reservations.
12. Address search and reverse geocoding use Photon (`GEOCODER_BASE_URL`, default `https://photon.komoot.io`) from the backend. No geocoder key is required. The public Photon demo is reasonable-use only, may throttle traffic, and has no availability guarantee; use a self-hosted Photon deployment for sustained production usage. The frontend displays OpenStreetMap attribution and uses its public tile service by default; that tile service is also best-effort and prohibits bulk tile downloads. No schema migration is required: address coordinates and the additional structured fields are optional, and existing saved addresses/orders remain readable. Browser location access requires HTTPS in production (localhost works in development).

The Super Admin workspace at `/super-admin` and `/api/v1/super-admin/overview` reports database-backed platform counts. The City Admin workspace at `/city-admin` is scoped to the configured assigned city and supports seller application/FSSAI review, product classification and publication review, inventory visibility, and order operations.

## Marketplace category migration

The shared catalog master defines six stable main-category IDs and their subcategories. `src/modules/catalog/productMaster.ts` accounts for the 157 product-type rows in the supplied workbook; these are taxonomy entries, not purchasable product or inventory records. Eight ambiguous product types are marked for manual review.

Before any database changes, back up MongoDB and inspect the migration's read-only report:

```powershell
npm run catalog:migrate-categories
```

The script is dry-run by default and reports legacy products and seller applications that need review. After reviewing the output in a controlled environment, apply the targeted category/classification/FSSAI updates with:

```powershell
npm run catalog:migrate-categories -- --apply
```

The migration does not create or delete products and does not change stock, seller references, order items, or product IDs. Active food products without an approved seller application and verified 14-digit FSSAI registration are made inactive until City Admin review. Do not apply it to production without a verified backup and an operational review of the dry-run results.

## Existing optional MSG91 production setup

The existing optional phone OTP integration can be configured with `OTP_PROVIDER=msg91`, `MSG91_AUTH_KEY`, and `MSG91_OTP_TEMPLATE_ID`. It is not required for local development or the protected Preview fixed-code flow. Public Production must not use a shared fixed code; if no secure phone-auth method is configured, phone sign-in fails closed.

## Protected Vercel Preview OTP testing

To test the deployed sign-in flow without an SMS provider, use a Vercel Preview deployment with Vercel Deployment Protection enabled, not the public Production deployment. Enable Vercel's system environment variables so the backend receives `VERCEL_ENV=preview`, then set these variables for the **Preview** environment only:

```env
OTP_PROVIDER=development
FIXED_LOGIN_CODE=246810
OTP_TEST_MODE=true
OTP_TEST_PHONE_ALLOWLIST=+91<your-test-phone-number>
CLIENT_ORIGINS=https://your-protected-preview-domain.vercel.app
```

Replace the phone placeholder with the exact Indian E.164 test number (for example, `+919876543210`) and use the exact HTTPS frontend origin for the protected Preview. Multiple test numbers may be comma-separated. The fixed code is accepted only for those numbers and only when Vercel identifies the deployment as Preview. Never copy these Preview variables into Production. Remove the allowlist or disable `OTP_TEST_MODE` when testing is complete. `OTP_FIXED_CODE_MODE` is no longer supported and cannot enable fixed-code sign-in in Production.

References provided for the integration:

- [MSG91 OTP API](https://docs.msg91.com/otp/sendotp)
- [MSG91 India DLT registration guide](https://msg91.com/help/dlt-registration-in-india/step-by-step-guide-to-implement-dlt-in-sms)

OTP codes are never included in API responses or application logs. The development provider is selected explicitly and is rejected in production.

## Commands

```powershell
npm run dev
npm run typecheck
npm test
npm run build
npm start
npm audit --audit-level=high
```

The API listens on `PORT` (default `5000`). `GET /health` is process liveness; `GET /ready` returns 503 until MongoDB is connected. Set `TRUST_PROXY_HOPS` to the exact trusted proxy hop count used by the deployment. Do not enable broad proxy trust.

### Test local phone sign-in

With `OTP_PROVIDER=development` and `FIXED_LOGIN_CODE=246810` in `backend/.env`, run `npm run dev`, enter a valid Indian mobile number in Quicky, and select **Continue**. Enter `246810` on the next screen. The first successful verification creates a customer account; later logins reuse the existing user and role. No SMS request is made.

## Security and deployment notes

- Access tokens last 12 hours and are returned in the JSON response. The frontend keeps them per browser tab and sends them as `Authorization: Bearer ...`.
- Refresh tokens last seven days, are stored hashed in MongoDB, rotated on refresh, and sent only as an HttpOnly cookie with `SameSite=Lax` and `Secure` in production. The Vercel rewrite serves frontend and API on the same origin; if deploying them separately, use same-site HTTPS hosts and configure the required cookie/CORS settings.
- Same-origin frontend/API requests are allowed automatically. For a separately hosted frontend and API, configure `CLIENT_ORIGINS` as a comma-separated list of exact frontend origins, for example `http://localhost:5173` locally and `https://your-frontend.example.com` in Production. Use the frontend's origin only (scheme, hostname, and optional port), not the API URL or a page path. A trailing slash is accepted. Wildcards and unconfigured cross-origin `vercel.app` domains are not allowed. Production origins must use HTTPS.
- Configure MongoDB as a least-privilege application user and use HTTPS and deployment-managed secrets in production.
- Stock reservation and order creation are transactional; a standalone MongoDB server is not sufficient.
- Admin product images can be uploaded as JPEG, PNG, or WebP files up to 5 MB each. The backend stores them in `backend/uploads/product-images/`; this directory is ignored by Git. Configure persistent storage for this directory in deployments, or uploaded images will be lost when an ephemeral instance is replaced. Payment-proof uploads are not implemented; payment is reconciled manually by an authorized admin.
- Delivery orders move through `preparing → out_for_delivery → delivered`; assign a delivery partner before marking an order out for delivery. Pickup orders move through `preparing → ready_for_pickup → completed`.
- Optional Firebase Cloud Messaging notifications are queued for order status changes. To enable server delivery, set `FIREBASE_SERVICE_ACCOUNT_JSON` to the Firebase service-account JSON in the deployment secret store. If unset, push delivery remains disabled. Configure the frontend's public Firebase web-app values and Web Push VAPID key separately; never put service-account credentials in frontend configuration.
- A paid order cannot be cancelled through the current workflow until the business approves a refund policy. Payment gateways, refunds, proof-upload, Socket.IO, and analytics integrations are not implemented.
- `express-mongo-sanitize` from the generic instruction sheet is not included. The backend validates requests with strict Zod schemas and builds MongoDB filters from validated fields rather than forwarding user-supplied query objects. If adding a sanitizer later, verify Express 5 compatibility and ensure it does not silently mutate accepted input.
- The in-memory rate-limit store is suitable for one process. Use a shared store before running multiple API instances.

## API reference

See [`docs/API.md`](./docs/API.md) for routes, request fields, roles, status transitions, response shape, and Postman setup.

## Backend review against the PRD and `instruction.md`

See [`docs/PRD-INSTRUCTION-REVIEW.md`](./docs/PRD-INSTRUCTION-REVIEW.md) for the best-practice assessment, deliberate deviations from the generic blueprint, and launch blockers that still require business/provider confirmation.
