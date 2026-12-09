# ILEAD 2027 Backend

Node service (Node 24+) on PostgreSQL 17 (`pg`). Handles server-priced orders, manual payment confirmation by the organising committee (transfer, proof upload, admin confirm), optional payment webhooks, passwordless sign-in, and delegate check-in QR.

```bash
cd backend
npm ci
npm run db:up     # Postgres 17 in Docker on 127.0.0.1:5433 (user/password ilead, data in tmpfs)
npm test          # runs against TEST_DATABASE_URL; each app gets its own throw-away schema
npm run db:down
DATABASE_URL=postgres://ilead:ilead@localhost:5433/ilead_test npm run dev   # http://localhost:8787
```

Migrations live in `migrations/NNN_name.sql`. They are applied at startup, recorded in `schema_migrations`, and are safe to run twice or from two processes (`pg_advisory_lock`). Add a new numbered file for every schema change; never edit one that has shipped.

## Manual payment flow (all delegates, domestic and IDG)

Set `PAYMENT_MODE=manual` (also applied in production when no payOS or SePay gateway is configured; production then starts without a gateway and never answers `gateway_unconfigured` for registrations). No gateway and no bank-email parsing.

1. The delegate submits the registration (`POST /api/orders`). The order is created `PENDING` and the response carries the VietQR (exact amount and exact transfer content) plus `pollToken`. Domestic `vietqr`/`bank` orders are stored as `payment_method='bank'`, `provider='manual'`; IDG orders behave as before (bank, VND). Card is refused. Merch is unchanged.
2. The delegate pays the conference account, then uploads the proof with `POST /api/orders/:code/files/payment_proof` (`X-Order-Token` = `pollToken`).
3. The OC F&L team reconciles the bank statement, opens the proof (`GET /api/admin/orders/:code/files`) and confirms (`POST /api/admin/orders/:code/confirm`). The order becomes `PAID` and the delegate gets an e-mail (a mail failure never rolls the confirmation back).
4. The OC registers the delegate on the AIESEC host platform and marks it (`POST /api/admin/orders/:code/host-submitted`).

Manual orders are held `SITE.idg.bankHoldDays` days (default 7). `expireStale` never expires a `PENDING` bank order that already has a payment proof: the admin decides. The customer can still cancel while it is `PENDING`.

Stages are computed (the `orders.status` vocabulary is unchanged) and exposed as `stage` plus `proofSubmitted` on orders and admin rows:

| Stage | Meaning |
|---|---|
| `awaiting_payment` | `PENDING`, no payment proof yet |
| `proof_submitted` | `PENDING`, has a payment proof |
| `paid` | `PAID` (confirmed), not yet submitted to the host |
| `submitted_to_host` | `PAID` and `host_submitted_at` set |
| `expired` / `review` | `EXPIRED` / `REVIEW` |

## Supported Payment Gateways (used when `PAYMENT_MODE` is unset)

1. **Domestic Vietnam — VietQR to the conference account (set in `site-config.js`):**
   - **payOS** (`POST /api/payments/webhook/payos`): Dynamic VietQR + checkout link, webhook verified via **HMAC-SHA256** (`PAYOS_CHECKSUM_KEY`).
   - **SePay** (`POST /api/payments/webhook/sepay`): Direct bank transfer webhook verified via `Authorization: Apikey <SEPAY_API_KEY>`, `transferType === "in"`, and destination account match (`SEPAY_ACCOUNT_NO`).
2. **International Delegates (IDG), VND by bank transfer:** orders use `paymentMethod: "bank"`, stay PENDING until the finance team confirms the transfer (see the manual flow above, needs `ADMIN_TOKEN`), and are held 7 days. See `docs/api-register-contract.md` section 8. Stripe Checkout code (`POST /api/payments/webhook/stripe`, `STRIPE_*` variables) is kept but switched off for IDG (`SITE.idg.methods.card` is false); it still charges Vietnam packages by card in USD.
3. **Local Dev Simulator (`NODE_ENV !== "production"` only):**
   - `POST /api/dev/simulate-payment` and `POST /api/payments/webhook/mock` are completely disabled in production.

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | Health check |
| GET | `/api/slots` | Remaining promo slots |
| POST | `/api/orders` | `{kind:"merch"\|"registration", paymentMethod:"vietqr"\|"bank"\|"card", customer, items\|registration}`. Returns `order` (with `stage`, `proofSubmitted`), `payment` and `pollToken` |
| GET | `/api/orders/:code?email=` | Guest lookup + live polling status + check-in QR once `PAID` |
| POST | `/api/orders/:code/files/:kind` | Upload `id_photo` or `payment_proof`. Raw body, `Content-Type` = the file's type, `X-Order-Token` = the order's poll token. 5 MB max, jpeg/png/webp (PDF too for `payment_proof`), checked by magic bytes |
| GET | `/api/admin/orders?stage=` | Admin only (`ADMIN_TOKEN`): `awaiting_payment`, `proof_submitted` (default), `paid`, `submitted_to_host`, `expired`. Rows: `code`, `stage`, `proofSubmitted`, `transferContent`, `amount`, `packageId`, `voucherCode`, `name`, `email`, `createdAt`, `paidAt`, `hostSubmittedAt`. The older `?status=awaiting_confirmation` still lists every unpaid bank order |
| POST | `/api/admin/orders/:code/confirm` | Admin only. Optional JSON `{by}` (max 80 characters, stored as `confirmed_by`). Marks `PAID` and e-mails the delegate. 409 `already_paid` on repeat |
| POST | `/api/admin/orders/:code/host-submitted` | Admin only. Paid registrations only: 409 `not_paid` before confirm, 409 `already_host_submitted` on repeat |
| GET | `/api/admin/orders/:code/files` | Admin only (`ADMIN_TOKEN`): file list with 5-minute signed links |
| POST | `/api/vouchers/validate` | `{code, package, region?, delegateType?, entity?}`. `entity` is the delegate's LC (the form's `entity` field); a voucher with an `entities` list answers `voucher_wrong_entity` when it is missing or not listed. `slotsLeft` is the voucher's remaining slots (null = unlimited) |
| GET | `/api/admin/vouchers` | Admin only (`ADMIN_TOKEN`, same rate limit): per configured voucher `code`, `label`, `entities` (null = any), `quota`, `used`, `left` (null = unlimited). Use it to follow the OCIP slots per LC |
| POST | `/api/auth/request`, `/api/auth/verify` | Passwordless sign-in |
| GET | `/api/me` | `Authorization: Bearer <session>` |
| POST | `/api/payments/webhook/payos` | payOS HMAC-SHA256 webhook |
| POST | `/api/payments/webhook/sepay` | SePay Apikey webhook |
| POST | `/api/payments/webhook/stripe` | Stripe `Stripe-Signature` HMAC-SHA256 webhook |
| POST | `/api/dev/simulate-payment` | Non-production only |

## OCIP slots per LC

OCIP is not a role. Each local committee (LC) gets a fixed number of OCIP slots by giving it its own voucher in `site-config.js` (`vouchers`): one voucher per LC with its own `code` and `quota`, `appliesTo: ["ocip"]` and `entities: ["<LC name exactly as in the form's entity field>"]`. The owner fills in the real codes and numbers; the repo sets none (a commented example is next to the vouchers list). A voucher with `entities` is refused (409 `voucher_wrong_entity`) for any other LC, so one LC cannot use another's code. Entity matching ignores case and extra spaces. The slot is claimed atomically with the order and given back when the order is cancelled, expires or fails gateway start; a paid order keeps it. The generic `OCIP` voucher is unchanged. Quotas and codes are re-synced at every start.

## Configuration (Environment Variables)

| Variable | Default | Notes |
|---|---|---|
| `NODE_ENV` | `development` | In `production`, requires at least one real webhook secret and disables mock endpoints |
| `PORT` | `8787` | |
| `ALLOWED_ORIGINS` | `http://localhost:5170,http://127.0.0.1:5170` | CORS allow-list (comma-separated) |
| `SITE_URL` | `http://localhost:5170` | Used in checkout return URLs and e-mails |
| `DATABASE_URL` | — (required) | Postgres connection string, e.g. `postgres://user:pass@host:5432/ilead` |
| `TEST_DATABASE_URL` | `postgres://ilead:ilead@localhost:5433/ilead_test` | Used by `npm test` only |
| `MAIL_OUTBOX_FILE` | — | Optional: append every e-mail as a JSON line (dev/test) |
| `PAYMENT_MODE` | — | `manual`: manual transfer, proof and admin confirmation for everyone (see above). No gateway needed, also in production |
| `PAYMENT_PROVIDER` | auto | Optional override: `payos`, `sepay`, or `mock` |
| `PAYOS_CLIENT_ID`, `PAYOS_API_KEY`, `PAYOS_CHECKSUM_KEY` | — | Required for live payOS dynamic VietQR & webhook |
| `SEPAY_API_KEY`, `SEPAY_ACCOUNT_NO` | the account in `site-config.js` | Required for live SePay webhook |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | — | Required for live international Card + Stripe Link |
| `STRIPE_CURRENCY` | `usd` | `usd` or `vnd` |
| `USD_VND_RATE` | `25000` | VND-to-USD conversion rate when `STRIPE_CURRENCY=usd` |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | — | Cloudflare R2 storage for uploads; all four or none. With none set, non-production uses an in-memory fake (files lost on restart) and production answers 503 on upload routes. The bucket stays private: only admins get signed links (max 15 min) |
| `UPLOAD_RATE_LIMIT` | `30` | Uploads per IP per 10 minutes |
