# ILEAD 2027 Backend

Node service (Node 24+) on PostgreSQL 17 (`pg`). Handles server-priced orders, automatic payment confirmation via real webhooks (no receipt/evidence upload needed), passwordless sign-in, and delegate check-in QR.

```bash
cd backend
npm ci
npm run db:up     # Postgres 17 in Docker on 127.0.0.1:5433 (user/password ilead, data in tmpfs)
npm test          # runs against TEST_DATABASE_URL; each app gets its own throw-away schema
npm run db:down
DATABASE_URL=postgres://ilead:ilead@localhost:5433/ilead_test npm run dev   # http://localhost:8787
```

Migrations live in `migrations/NNN_name.sql`. They are applied at startup, recorded in `schema_migrations`, and are safe to run twice or from two processes (`pg_advisory_lock`). Add a new numbered file for every schema change; never edit one that has shipped.

## Supported Payment Gateways

1. **Domestic Vietnam — VietQR (Techcombank `TCB 19133180497081`):**
   - **payOS** (`POST /api/payments/webhook/payos`): Dynamic VietQR + checkout link, webhook verified via **HMAC-SHA256** (`PAYOS_CHECKSUM_KEY`).
   - **SePay** (`POST /api/payments/webhook/sepay`): Direct bank transfer webhook verified via `Authorization: Apikey <SEPAY_API_KEY>`, `transferType === "in"`, and destination account match (`SEPAY_ACCOUNT_NO`).
2. **International Delegates (IDG), VND by bank transfer:** orders use `paymentMethod: "bank"`, stay PENDING until the finance team confirms the transfer (`/admin/` page or `POST /api/admin/orders/:code/confirm`, needs `ADMIN_TOKEN`), and are held 7 days. See `docs/api-register-contract.md` section 8. Stripe Checkout code (`POST /api/payments/webhook/stripe`, `STRIPE_*` variables) is kept but switched off for IDG (`SITE.idg.methods.card` is false); it still charges Vietnam packages by card in USD.
3. **Local Dev Simulator (`NODE_ENV !== "production"` only):**
   - `POST /api/dev/simulate-payment` and `POST /api/payments/webhook/mock` are completely disabled in production.

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | Health check |
| GET | `/api/slots` | Remaining promo slots |
| POST | `/api/orders` | `{kind:"merch"\|"registration", paymentMethod:"vietqr"\|"card", customer, items\|registration}` |
| GET | `/api/orders/:code?email=` | Guest lookup + live polling status + check-in QR once `PAID` |
| POST | `/api/orders/:code/files/:kind` | Upload `id_photo` or `payment_proof`. Raw body, `Content-Type` = the file's type, `X-Order-Token` = the order's poll token. 5 MB max, jpeg/png/webp (PDF too for `payment_proof`), checked by magic bytes |
| GET | `/api/admin/orders/:code/files` | Admin only (`ADMIN_TOKEN`): file list with 5-minute signed links |
| POST | `/api/auth/request`, `/api/auth/verify` | Passwordless sign-in |
| GET | `/api/me` | `Authorization: Bearer <session>` |
| POST | `/api/payments/webhook/payos` | payOS HMAC-SHA256 webhook |
| POST | `/api/payments/webhook/sepay` | SePay Apikey webhook |
| POST | `/api/payments/webhook/stripe` | Stripe `Stripe-Signature` HMAC-SHA256 webhook |
| POST | `/api/dev/simulate-payment` | Non-production only |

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
| `PAYMENT_PROVIDER` | auto | Optional override: `payos`, `sepay`, or `mock` |
| `PAYOS_CLIENT_ID`, `PAYOS_API_KEY`, `PAYOS_CHECKSUM_KEY` | — | Required for live payOS dynamic VietQR & webhook |
| `SEPAY_API_KEY`, `SEPAY_ACCOUNT_NO` | `19133180497081` | Required for live SePay webhook |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | — | Required for live international Card + Stripe Link |
| `STRIPE_CURRENCY` | `usd` | `usd` or `vnd` |
| `USD_VND_RATE` | `25000` | VND-to-USD conversion rate when `STRIPE_CURRENCY=usd` |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | — | Cloudflare R2 storage for uploads; all four or none. With none set, non-production uses an in-memory fake (files lost on restart) and production answers 503 on upload routes. The bucket stays private: only admins get signed links (max 15 min) |
| `UPLOAD_RATE_LIMIT` | `30` | Uploads per IP per 10 minutes |
