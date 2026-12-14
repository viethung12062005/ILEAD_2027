# ILEAD 2027 Backend

Node service (Node 24+) on PostgreSQL 17 (`pg`). Handles server-priced registrations, form review by the organising committee (OC) before any payment, manual payment confirmation by the OC, optional payment webhooks, passwordless sign-in, and delegate check-in QR.

```bash
cd backend
npm ci
npm run db:up     # Postgres 17 in Docker on 127.0.0.1:5433 (user/password ilead, data in tmpfs)
npm test          # runs against TEST_DATABASE_URL; each app gets its own throw-away schema
npm run db:down
cp .env.example .env   # placeholders only; .env is gitignored. Put the real bank account and tokens only there
DATABASE_URL=postgres://ilead:ilead@localhost:5433/ilead_test npm run dev   # http://localhost:8787
```

Migrations live in `migrations/NNN_name.sql`. They are applied at startup, recorded in `schema_migrations`, and are safe to run twice or from two processes (`pg_advisory_lock`). Add a new numbered file for every schema change; never edit one that has shipped.

## Manual payment flow (all delegates, domestic and IDG): review first, QR by e-mail after approval

Product decision (2026-12-12): delegates do not pay on the website. The web shows no QR code, no bank account, no account name, no transfer content, no Pay2S link and no payment-proof upload, for Vietnam delegates and IDG alike. No public API response contains a bank account number or name. Registration needs no `BANK_*`, `PAY2S_*` or `PAYMENT_MODE` setting and never answers `gateway_unconfigured`.

1. The delegate submits the registration (`POST /api/orders`). The registration is created `PENDING` (`payment_method='bank'`, `provider='manual'`). No Pay2S collection is created. The response is `{ order, pollToken, next }`: the registration code, `amount`, `currency`, and a neutral `next` message (the OC reviews the form, a QR e-mail follows only if it passes, do not transfer before). `paymentMethod` in the body is ignored for registrations. Merch registrations are unchanged and still return a `payment` block.
2. The OC reviews each form. If it passes, the OC approves it (`POST /api/admin/orders/:code/approve`, sets `reviewed_at`; `unapprove` undoes a mistake while there is no proof). For a Vietnam (non-IDG) registration the approval creates a Pay2S collection and e-mails the delegate a branded payment mail with the Pay2S QR as an inline `cid` image (GIF rendered from `qrData`); a failure to create the collection or send the mail never rolls the approval back, and the OC can retry with `POST /api/admin/orders/:code/payment-mail` ("Resend payment mail", only while the registration awaits payment, never for IDG). IDG registrations stay fully manual. (Modules: `src/pay2s.js`, `src/vietqr.js`, `src/mail_template.js`.)
3. The delegate pays using only that e-mail. The Pay2S IPN (or the OC, by hand) confirms: `POST /api/admin/orders/:code/confirm`. The registration becomes `PAID` and the delegate gets an e-mail (a mail failure never rolls the confirmation back).

Early Bird and OCIP are requests, not quota-limited vouchers: anyone can pick them without a code and the OC confirms who gets that price during the review. Discount codes are removed from registration: a code sent with a registration is ignored (see "Vouchers").

Open packages are one static list, `openPackages` in `site-config.js` (ids `full`, `half`, `early`, `ocip`, `group3`, `night`, `idg`). Now: `["early", "ocip", "idg"]`. Edit it by hand to open or close packages in waves: no dates, no round timers. The web "closed in this round" label and the server refusal (409 `round_closed` on `POST /api/orders` and `POST /api/quote`) both read it. `/api/registration/config` exposes the open ids as `openPackages`.

Registrations wait `SITE.reviewHoldDays` (60) days for the OC review, then `expireStale` expires them and gives voucher slots back. `GET /api/registration/config` has `discountCodes: false` for both audiences (no code field in the form), and for IDG `idgEarlyBird` (see "IDG Early Bird"). It carries only the matching audience's payment facts (`payment.feeDeadlines`, `payment.lateFineVnd`, and for IDG also `payment.dueDaysAfterEmail`, `payment.lateFineUsdApprox`, `payment.feeVnd`). The values come from the private pricing config, never from this repository. `GET /api/orders/:code/payment` now answers `{ payment: null, order }`.

Stages are computed (the `orders.status` vocabulary is unchanged) and exposed as `stage` plus `proofSubmitted` on registrations and admin rows:

| Stage | Meaning |
|---|---|
| `in_review` | `PENDING`, the OC has not approved the form yet (`reviewed_at` null; every registration from before migration 012 starts here) |
| `awaiting_payment` | `PENDING`, approved by the OC (`reviewed_at` set), no payment proof |
| `proof_submitted` | `PENDING`, has a payment proof (whether or not it was approved) |
| `paid` | `PAID` (confirmed); the flow ends here |
| `expired` / `review` | `EXPIRED` / `REVIEW` |
| `overdue` (filter only) | `PENDING`, approved, and past its due moment (`dueAt`). Not a stage name: the row keeps its own `stage` (`awaiting_payment` or `proof_submitted`) |

How a registration was paid and when it was due (migration 013, OC output only):

- `paidMethod`: `pay2s` when the Pay2S webhook settled it, `manual` when the OC marked it paid by hand (`confirm`), `null` for registrations paid before migration 013 or settled by another gateway. IDG delegates never use Pay2S (they transfer to a bank account and send evidence), so `manual` is their normal path. `paidReference` (max 120 characters) and `paidNote` (max 500) are free text the OC may add on a manual confirm.
- `dueAt` (ISO or `null`): Vietnam, the end (23:59, Asia/Ho_Chi_Minh) of the fee deadline day of the registration's round from the private config `feeDeadlines` (the round is resolved like the cancellation suggestion: the round that offers the package on the day the registration was placed; `null` when no round or deadline matches). IDG, `reviewed_at` plus `payment.dueDaysAfterEmail` days (default 7), `null` until the OC approved the registration.
- `overdue`: `PENDING`, approved and `dueAt` passed (same rule clock as voucher validation). `latePaid`: `PAID` and `paid_at` after `dueAt`.
- None of these fields, and no amount of a finance summary, appear in any public or delegate endpoint (`/api/registration/config`, `/api/orders/*`, lookup).

## Private pricing config

Fees, deadlines, discount tiers and the per-audience fee policy (Vietnam and IDG) are not in the repository: Vietnam delegates and IDG delegates must not learn each other's amounts or policy. `site-config.js` holds only placeholders. The real values are read at startup, in this order:

1. env `PRIVATE_CONFIG_JSON` (the whole JSON as one string; on Cloud Run it comes from a secret),
2. otherwise the gitignored file `backend/private-config.json` (or the path in `PRIVATE_CONFIG_FILE`).

`backend/private-config.example.json` shows the shape with fake numbers. The content is never logged or put in an error message (an invalid file gives a generic error). With `NODE_ENV=production` and no private config the server refuses to start. `catalog.js` hands the parsed config to `site-config.js` as `window.PRIVATE`.

### IDG Early Bird (`idg.earlyBird`)

The first N IDG registrations get the Early Bird fee. There is no deadline and no code: it is applied automatically when the registration is created. The numbers live only in the private config, under `idg`:

```json
"idg": {
  "feeVnd": 1000000,
  "earlyBird": { "slots": 3, "feeVnd": 750000, "transferLabel": "DISC25" }
}
```

- `slots`: how many registrations get it (whole number, 1 to 100). `feeVnd`: the Early Bird fee in VND (whole number, 1 or more and below `idg.feeVnd`). `transferLabel` (optional, default `DISC25`): the tag that replaces the package label in the transfer content of an Early Bird registration (`ILEAD 2027 DISC25 <name> <nation>`).
- If the `earlyBird` key is missing or invalid, the feature is off: IDG pays `idg.feeVnd` and no response mentions Early Bird. A later tier (for example a second one with more slots) can sit next to `earlyBird` under `idg`; only `earlyBird` is read today.
- A slot is the number 1..`slots` in `orders.idg_early_slot` (migration `023_idg_early_bird.sql`, a partial unique index). It is claimed inside the registration transaction under one advisory lock, so parallel registrations cannot exceed `slots`; the lowest free number is taken.
- The slot is given back (set to NULL) when the IDG registration is cancelled by the delegate, expires, fails to start, or is cancelled by the OC through a `cancellation` adjustment (also when it was already paid, and whatever `releaseSlot` says). Voiding the cancellation does not take a slot again. A slot is never given twice.
- Response fields (IDG audience only; nothing of this reaches a Vietnam response): `GET /api/registration/config` has `idgEarlyBird: { slots, remaining, amount, baseAmount, currency, active }` (`null` when off; `active` is false when `remaining` is 0); `POST /api/quote` for an IDG package has `earlyBird` and `earlyBirdRemaining`; an IDG registration has `earlyBird` (true when it holds the price), `items[0].earlyBird` and `items[0].basePrice` (the full fee); admin registration rows carry `earlyBird` for IDG registrations.

Tests do not need the real file: `npm test` preloads `test/private-config.fixture.json` (fake round numbers) with `node --import ./test/private-env.js`. `test/private_config.test.js` checks that a Vietnam response never carries IDG amounts or policy text and the other way round, and that production fails closed.

## Audience split

Two audiences use the same API and must never see each other's prices or fee policy: `vn` (Vietnam delegates) and `intl` (IDG, international delegates). The Pages Function in front of `/api/*` strips any client-sent copies and adds `X-Region` (`vn|intl`), `X-Region-Ts` (unix seconds) and `X-Region-Sig` (lowercase hex HMAC-SHA256 of `"<region>.<ts>"` with `REGION_SECRET`). `src/region.js` `resolveRegion(req)` accepts a signature within 120 seconds and uses `crypto.timingSafeEqual`.

- Production never honours an unsigned header. With `NODE_ENV` of `development` or `test`, a plain `X-Region` header and then `DEV_REGION` are accepted when there is no valid signature. In development the CORS preflight also allows `X-Region` and `X-Dev-Region`.
- No audience: 403 `{ error: "region_required", code: "region_required" }` on `GET /api/registration/config`, `GET /api/rounds`, `POST /api/quote`, `POST /api/vouchers/validate` and `POST /api/orders`.
- `GET /api/registration/config` returns `region` and only that audience's data: `vn` gets `form`, `halves`, `group`, Vietnam packages and uploads; `intl` gets `idgForm`, the IDG package, `hold.idgDays` and IDG uploads. `/api/rounds` and the `rounds` / `openPackages` fields are filtered the same way.
- A quote, voucher check or registration for a package of the other audience: 403 `region_mismatch`.
- Exempt: `/api/health`, `/api/slots`, payment webhooks, admin endpoints (`ADMIN_TOKEN`) and routes addressed by an order (`X-Order-Token`, order code lookup).

## Supported Payment Gateways (used when `PAYMENT_MODE` is unset)

1. **Domestic Vietnam — VietQR to the conference account (`BANK_ACCOUNT_NO` and `BANK_ACCOUNT_NAME` from the environment, `BANK_CODE` optional; never in the repo):**
   - **payOS** (`POST /api/payments/webhook/payos`): Dynamic VietQR + checkout link, webhook verified via **HMAC-SHA256** (`PAYOS_CHECKSUM_KEY`).
   - **SePay** (`POST /api/payments/webhook/sepay`): Direct bank transfer webhook verified via `Authorization: Apikey <SEPAY_API_KEY>`, `transferType === "in"`, and destination account match (`SEPAY_ACCOUNT_NO`, default `BANK_ACCOUNT_NO`).
   - **Pay2S** (`POST /api/payments/webhook/pay2s`): Vietnam registrations paid with `vietqr`. The module can create a Pay2S "create collection" (HMAC-SHA256 signed; the unsigned reply is checked against our own registration) but registration does not call it: the QR is created by the OC approval step and sent by e-mail only, never shown on the web. The signed IPN (`m2signature`, same secret) is the only thing that marks the registration `PAID`; it is verified before any database access, answers 401 `{ok:false,error:"bad_signature"}` on a bad signature, and answers `{"success":true}` only after the payment is stored (a transient error answers 500 so Pay2S retries). Cancel and unknown notices are acknowledged without a change. Active when all of `PAY2S_PARTNER_CODE`, `PAY2S_ACCESS_KEY`, `PAY2S_SECRET_KEY`, `PAY2S_BANK_ID`, `PAY2S_ACCOUNT_NO` (or `BANK_ACCOUNT_NO`) and `PAY2S_IPN_URL` (https) are set; a partial set refuses to start in production. IDG delegates stay on the manual flow.
2. **International Delegates (IDG), VND by bank transfer:** registrations use `paymentMethod: "bank"`, stay PENDING until the finance team confirms the transfer (see the manual flow above, needs `ADMIN_TOKEN`), and are held for the number of days in the private pricing config. See `docs/api-register-contract.md` section 8. Stripe Checkout code (`POST /api/payments/webhook/stripe`, `STRIPE_*` variables) is kept but switched off for IDG (`SITE.idg.methods.card` is false); it still charges Vietnam packages by card in USD.
3. **Local Dev Simulator (`NODE_ENV !== "production"` only):**
   - `POST /api/dev/simulate-payment` and `POST /api/payments/webhook/mock` are completely disabled in production.

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | Health check |
| GET | `/api/slots` | Remaining promo slots |
| POST | `/api/orders` | `{kind:"merch"\|"registration", paymentMethod (merch only), customer, items\|registration}`. Registration returns `{ order, pollToken, next }` with no `payment` block; merch returns `order`, `payment`, `pollToken` |
| GET | `/api/orders/:code?email=` | Guest lookup + live polling status + check-in QR once `PAID`. Also on `GET /api/orders/:code/status` (`X-Order-Token`): `review: { state, reviewedAt }`, `state` = `in_review`, `approved` (reviewed, not paid) or `paid` (`PAID` and `submitted_to_host`), `reviewedAt` ISO or null |
| POST | `/api/orders/lookup` | Two bodies. `{ orders:[{ code, token }] }` (max 20, else 400 `too_many_orders`) is the device order list, no login: each pair is checked with the poll token (constant time); a pair that does not match is dropped silently. Needs the audience (`X-Region`, else 403 `region_required`); rows of the other audience and merch orders are dropped. Same per-IP limit as voucher validation, `no-store`. Answer `{ ok, orders:[{ code, state (the stage), createdAt, reviewedAt (ISO or null), packageName, people, names:[1 to 3 full names], email }] }` and nothing else. `{ code, email }` is the older single guest lookup (`{ ok, order }`) |
| POST | `/api/orders/:code/files/:kind` | Upload `id_photo` or `payment_proof`. Raw body, `Content-Type` = the file's type, `X-Order-Token` = the order's poll token. 5 MB max, jpeg/png/webp (PDF too for `payment_proof`), checked by magic bytes |
| POST | `/api/orders/:code/documents/access` | "Add documents" for a registration whose browser tab is gone. Body `{ email }` (the registration e-mail). Answers `{ ok, code, ticket, expiresAt }`: a one-hour upload ticket, only its hash is stored, separate from the poll token. A wrong e-mail, an unknown code and a non-registration registration all get the same 404. Strict per-IP limit (`DOCS_ACCESS_RATE_LIMIT`) |
| GET | `/api/orders/:code/documents` | Checklist of the ID files and the portrait per person with `have` true/false and `complete`. `X-Order-Token` = poll token or the ticket above. Files are then sent with `POST /api/orders/:code/files/:kind`, which accepts either token |
| GET | `/api/admin/orders?stage=` | Admin only (`ADMIN_TOKEN`): `in_review`, `awaiting_payment`, `proof_submitted` (default), `paid`, `expired`, `overdue`, `cancel_requested`. Rows: `code`, `stage`, `proofSubmitted`, `transferContent`, `amount`, `packageId`, `voucherCode`, `name`, `email`, `createdAt`, `paidAt`, `reviewedAt`, `reviewedBy`, `cancelledAt`, `adjustments:{ total, active, cancellations }`, `confirmedBy`, `dueAt`, `overdue`, `latePaid`, `paidMethod`, `paidReference`, `paidNote`. The older `?status=awaiting_confirmation` still lists every unpaid bank registration |
| POST | `/api/admin/orders/:code/approve` | Admin only. Registrations only. Optional JSON `{by}` (max 80 characters, stored as `reviewed_by`). Sets `reviewed_at`: stage `in_review` becomes `awaiting_payment`. 404 unknown code; 409 `already_reviewed` on repeat, `already_paid`, `not_pending` (expired or under review), `not_registration` (merch). No e-mail yet |
| POST | `/api/admin/orders/:code/unapprove` | Admin only. Clears `reviewed_at` / `reviewed_by` while the registration is `PENDING` with no payment proof. 409 `not_reviewed`, `has_proof`, `not_pending`, `not_registration` |
| POST | `/api/admin/orders/:code/confirm` | Admin only. Optional JSON `{by, reference, note, override}`: `by` max 80 characters (stored as `confirmed_by`), `reference` max 120, `note` max 500 (both stored with `paid_method = 'manual'`), `override` boolean; any other field is 400. Marks `PAID` and e-mails the delegate. 409 `already_paid` on repeat; 409 `not_approved` for a registration the OC never approved (still `in_review`) unless `override: true`. The Pay2S webhook is not blocked for such a registration: it settles it and stores `paid_method = 'pay2s'`. The answer is the admin registration output (adds `paidMethod`, `paidReference`, `paidNote`, `dueAt`, `overdue`, `latePaid`) |
| GET | `/api/admin/finance-summary` | Admin only, same rate limit, `Cache-Control: no-store`. Counts only, no personal data: `orders: { total, byStage, paid: { pay2s, manual, unknown }, overdue, latePaid, cancelled }` and `adjustments: { byKind: { <kind>: { <status>: n } }, lateFinesCollectedVnd, refundedVnd }` (VND sums of `late_fine` cases with status `collected` and of all cases with status `refunded`) |
| GET | `/api/admin/orders/:code/adjustments` | Admin only: `{ ok, adjustments:[...], cancelledAt, suggestions:{ lateFine:{ amount, baseAmount, merchAmount, withMerchAmount?, delegateType }\|null, cancellation:{ tier, feePercent, refundAmount, paidAmount, freeUntil, cutoff, round, note, slotRelease:{ willRelease, note } }\|null } }`. Suggestions use the server clock, the order's delegate type, package, round and paid amount |
| POST | `/api/admin/orders/:code/adjustments` | Admin only. `{ kind: late_fine\|cancellation\|other, amount (whole VND, 0 or more), reason (1 to 500), releaseSlot?, by? }` (unknown fields are refused). 201 `{ ok, adjustment, slotReleased }`. A cancellation sets `orders.cancelled_at` / `cancelled_by` and nothing else (status, files and data stay); 409 `already_cancelled` while an active (not voided) cancellation exists. A late fine can be recorded any number of times. `releaseSlot` is only for a cancellation, default true (see "Late fines and cancellations") |
| GET | `/api/admin/adjustments?kind=&status=&notified=false` | Admin only: every case across registrations (newest first, 1000 max) with `orderCode`, `name`, `email`, `packageId`, `packageName` |
| PATCH | `/api/admin/adjustments/:id` | Admin only. `{ status? (recorded, collected, refunded, waived), amount?, reason?, by? }`; `suggestedAmount` is never changed; 409 `adjustment_voided` on a voided case |
| POST | `/api/admin/adjustments/:id/void` | Admin only. `{ reason, by? }`: status `voided`, `void_reason` stored, amount unchanged, row kept. Voiding a cancellation clears `orders.cancelled_at` so a new one can be recorded |
| POST | `/api/admin/adjustments/:id/notified` | Admin only. `{ by? }` sets `notified_at`. A manual flag: no e-mail is sent |
| POST | `/api/orders/:code/cancel-request` | Delegate (`X-Order-Token`): ask the OC to cancel. See Cancellation requests |
| POST | `/api/admin/orders/:code/cancel-request/decide` | Admin: approve or decline a request (does not cancel) |
| GET | `/api/admin/counts` | Admin: badge numbers |
| POST | `/api/admin/login` | Personal admin sign-in. See Admin accounts |
| GET | `/api/admin/me`, `/api/admin/users`; POST `/api/admin/users`; PATCH `/api/admin/users/:id` | Admin accounts (the user routes are owner only) |
| GET | `/api/admin/orders/:code/edit` | Admin only. What the registration window may change: `packages` (same delegate type, no group), `halves`, `packageLocked` (group and international registrations), `editableFields`, `memberFields`. For an international (IDG) registration, and only then, also `earlyBird: { eligible, active, remaining, amount, baseAmount }` (`eligible`: the registration is live and can have Early Bird applied or removed; `active`: it holds a slot; `remaining`: free slots; amounts in VND). Absent for Vietnam registrations and when `idg.earlyBird` is not configured. |
| PATCH | `/api/admin/orders/:code` | Admin only, JSON. `{ fields?, members?, package?, half?, voucherCode?, earlyBird?, note? }`. `earlyBird: true|false` (IDG registrations only, sent on its own, not with a package change) applies or removes the IDG Early Bird price on an existing registration: `true` claims a slot under the same advisory lock as registration creation and reprices to the Early Bird fee (amount, `items[0].basePrice`, `DISC25` transfer label); `false` frees the slot and reprices to the full fee. 409 `early_bird_full`, `already_early_bird`, `not_early_bird`, `early_bird_not_supported` (Vietnam registration), `early_bird_unavailable` (feature off). If the registration is paid or has a payment proof, the difference becomes a `package_refund` (applied) or `package_topup` (removed) adjustment for the OC to settle by hand; the change is logged in `order_edits` (kind `package`, with `earlyBird`). Edits a PENDING or PAID registration; unknown or blocked keys are refused (400), empty change 400, expired or cancelled 409 `not_editable`, duplicate ID number 409. A package change recomputes amount, items and transfer content. When the registration is paid or has a proof, the difference is recorded as an adjustment of kind `package_topup` (delegate pays more) or `package_refund` (delegate gets money back), settled by hand. Every change is written to `order_edits` (sensitive values are logged by key name only). Returns `{ order, registration, warnings, adjustmentId }`. |
| POST | `/api/admin/orders/:code/files/:kind` | Admin only, raw bytes (same limits and kinds as delegate uploads, no order token needed). Adds a file to a PENDING or PAID registration and logs it in `order_edits`. |
| POST | `/api/track` | Public visit counter. Body: `kind` (`view`, `click`, `order`), `path`, `link`, `ref`, `utm`. Counted per day and hour; no IP address, user agent or cookie is stored. Country comes from the Pages Function header `X-Visitor-Country`, trusted only with a signed audience. Bots are ignored. Limited by `TRACK_RATE_LIMIT`. |
| GET | `/api/admin/analytics` | Views, visitors (per day), clicks and registrations split Vietnam / abroad, series by day or hour, top pages, links, referrers, countries, UTM campaigns with the saved link, and the funnel. Query: `from`, `to`, `group=day|hour`. |
| GET, POST | `/api/admin/utm-links` | Saved UTM links: name, base address, source, medium, campaign, content, Google Drive content link, post image link, note. Both links must be `https://`. A duplicate source/medium/campaign/content answers 409. |
| PATCH | `/api/admin/utm-links/:id` | Edit a saved link or archive it. |
| GET | `/api/admin/orders/:code/files` | Admin only (`ADMIN_TOKEN`): file list with 5-minute signed links |
| POST | `/api/quote` | Public price check, same rate limit as voucher validation. `{ registration:{ package, form?, entity?, half? } }`. A `voucher_code` or `voucherCode` is ignored. Prices with the same code as registration creation (`priceRegistration`), so the answer equals the registration amount. Takes no slot and stores nothing. For an IDG package with Early Bird on, the answer adds `earlyBird` (true while a slot is free) and `earlyBirdRemaining`, and `amount` is the Early Bird fee when a slot is free (the registration takes the slot at creation, so it can still end at the full fee if someone else was first). A v2 registration on the group package is priced as 3 people. Answer: `{ ok, package, name, currency, minorUnit, people, group, basePerPerson, perPerson, discountPerPerson, amount, amountMinor, voucher:{code,label,type}\|null, lines }`. Errors as for registrations: 400 `half_required`, unknown package; 409 `round_closed` |
| POST | `/api/vouchers/validate` | `{code, package, region?, delegateType?, entity?}`. A valid answer carries the price recomputed on the server (see "Voucher types and pricing"): `basePrice`, `discount`, `price` in VND with `currency` and `minorUnit`, plus the same as `basePriceMinor`, `discountMinor`, `priceMinor`, and `type`, `percent` or `amountOff`. `entity` is the delegate's LC (the form's `entity` field); a voucher with an `entities` list answers `voucher_wrong_entity` when it is missing or not listed. `slotsLeft` is the voucher's remaining slots (null = unlimited) |
| GET | `/api/admin/vouchers` | Admin only (`ADMIN_TOKEN`, same rate limit, `Cache-Control: no-store`): `{ ok, vouchers:[{ code, label, type, percent, amountOff, price, appliesTo, delegateTypes, regions, entities, quota, used, left, validFrom, validUntil, active, updatedAt (ISO), updatedBy }] }` |
| POST | `/api/admin/vouchers` | Admin only. Body = one voucher (camelCase, optional `by`). 201 `{ ok, voucher }`; 409 `voucher_exists`; 400 `<field>: message` |
| PATCH | `/api/admin/vouchers/:code` | Admin only. Partial update of any field except `code` and `used`. 409 `quota_below_used`, 404 unknown. Deactivate with `{ "active": false }` (there is no delete) |
| POST | `/api/admin/vouchers/bulk` | Admin only. `{ vouchers:[...] }`, max 200, all or nothing in one transaction. 201 `{ ok, created }` |
| GET | `/api/admin/voucher-options` | Admin only: `{ ok, packages:[{ id, name, delegateType, needsVoucher }], entities:[...], types:["unlock","percent","price","amount"] }` to build the admin form |
| POST | `/api/auth/request`, `/api/auth/verify` | Passwordless sign-in |
| GET | `/api/me` | `Authorization: Bearer <session>` |
| POST | `/api/payments/webhook/payos` | payOS HMAC-SHA256 webhook |
| POST | `/api/payments/webhook/sepay` | SePay Apikey webhook |
| POST | `/api/payments/webhook/pay2s` | Pay2S IPN, `m2signature` HMAC-SHA256 over the documented field order; own per-IP rate limit (`PAY2S_IPN_RATE_LIMIT`, default 120 per 10 minutes) |
| POST | `/api/payments/webhook/stripe` | Stripe `Stripe-Signature` HMAC-SHA256 webhook |
| POST | `/api/dev/simulate-payment` | Non-production only |

## Vouchers (database, managed by the admin API)

**Discount codes are no longer used by registration.** Neither Vietnam nor IDG registration reads a code any more: a `voucher_code` or `voucherCode` sent with a quote or a registration is ignored (no error, no price change, no quota used, `voucherCode` is null in the registration). The IDG discount is now the automatic Early Bird above. The `vouchers` table, the admin voucher API, `POST /api/vouchers/validate`, `GET /api/slots` and the admin edit of a registration's `voucherCode` stay as they were, and a slot held by a registration placed before the removal is still given back on cancel, expiry and cancellation. The rest of this section describes those unchanged parts; where it says a registration claims or refuses a code, that no longer happens at registration.

The `vouchers` table is the source of truth. `SITE.vouchers` in `site-config.js` is only a seed: at start, codes that do not exist yet are inserted; a row that exists is never overwritten (admin edits win, `used` is kept). Edit vouchers through the admin API above.

Fields: `code` (3 to 40 of A-Z 0-9 `_` `-`, upper-cased), `label`, `type` (`unlock` lets the buyer take a package that needs a voucher at the package price; `percent` takes 1 to 100 percent off; `price` sets a fixed price `{north,south}` or `{all}` in VND; `amount` takes `amountOff` VND off, a whole number from 1 up to one below the lowest price of the packages in `appliesTo`), `appliesTo` (package base ids, VN and IDG alike, from `voucher-options`), `delegateTypes` (`vn` and/or `idg`), `regions` (null or north/south), `entities` (optional on every kind: null = any LC; otherwise only those local committees, names from the registration form's list, else 409 `voucher_wrong_entity`), `quota` (null = unlimited), `validFrom` / `validUntil` (inclusive dates, Vietnam time), `active`.

Kinds in practice: Early Bird (`unlock`, `appliesTo: ["early"]`, global), OCIP (`unlock`, `appliesTo: ["ocip"]`, usually one voucher per LC with its own quota and `entities: ["<that LC>"]`; OCIP is extra support for each LC's delegation leader, nothing more), and plain discounts for Vietnam delegates (`delegateTypes: ["vn"]`) or IDG (`["idg"]`) with `percent` or `price`. Percent, amount and price work on every Vietnam package, Group of 3 included. On a v2 group registration the voucher applies to each of the three people: the discount is worked out once on the per-person price of the group package (for the lead's region) and the registration amount is that per-person price times 3. The voucher uses one slot per registration, not three. Matching ignores case. Matching ignores case and extra spaces for codes and LC names.

### Voucher types and pricing

| type | field | final price |
|---|---|---|
| `unlock` | none | package price (opens a package that needs a voucher) |
| `percent` | `percent` 1 to 100 | `round(base * (100 - percent) / 100)` |
| `amount` | `amountOff` whole VND, 1 or more | `base - amountOff` |
| `price` | `price` `{north,south}` or `{all}` | that price instead of the package price |

Rounding rule: every package, IDG included, is priced in whole VND (no USD conversion). A percent discount is rounded once, to a whole dong, halves up; the discount shown is `base - final`, so the numbers always add up. The final price must stay above 0: a voucher that would make it 0 or negative (for example `percent` 100) answers `voucher_misconfigured` and cannot be used; the admin API refuses an `amountOff` that is not below the lowest package price it applies to. The price is recomputed on the server at validation and again at registration creation, and that one figure is the registration amount, the VietQR amount (`payment.amount`, `payment.chargeAmount`, QR `amount=`) and the amount the bank transfer must match. The transfer content follows the fee policy formats (`transfer` in `site-config.js`); a voucher code appears in it only where the policy gives the voucher its own label (IDG `DISC25` / `DISC15`), otherwise it carries the package label as usual.

Validate response (200): `{ ok, valid:true, code, label, type, percent?, amountOff?, package, currency:"VND", minorUnit:1, basePrice, discount, price, basePriceMinor, discountMinor, priceMinor, slotsLeft }`. Refused: `{ ok, valid:false, reason, message, package }` with `voucher_unknown`, `voucher_not_applicable`, `voucher_wrong_delegate`, `voucher_wrong_region`, `voucher_wrong_entity`, `voucher_not_started`, `voucher_expired`, `voucher_exhausted`, `voucher_misconfigured`.

(No longer used by registration.) Stacking: vouchers never stack. A registration carries at most one voucher (one campaign per registration). Sending a second, different code (top-level `voucherCode` next to `registration.voucher_code`, or several codes in one field) is refused with 400 `voucher_single`, never summed.

(No longer used by registration; kept for registrations placed before the removal.) Quota: a slot is claimed atomically with the registration and given back when the registration is cancelled, expires or fails gateway start; a paid registration keeps it. When the quota is used up, the registration with that code is refused (409 `voucher_exhausted`) and nothing is charged; the buyer can register again without the code at the regular price of the open round (a package that needs a voucher, such as Early Bird or OCIP, cannot be bought without one). The server does not switch to the regular price by itself. An inactive voucher answers like a code that does not exist.

## Late fines and cancellations (manual, by the OC)

User decision 2026-12-09: the system never charges a late fine and never refunds a cancellation. The OC (F&L) decides each case in the admin page (Orders, order details, "Adjustments"; the "Adjustments" tab lists every case with filters) and handles the money outside the system. Notifying the delegate by e-mail is a later step: today `notified_at` is only a manual flag set by `POST /api/admin/adjustments/:id/notified`, and nothing is mailed.

Every case is stored permanently in `order_adjustments` (migration `006_order_adjustments.sql`). Nothing is ever deleted: a mistake is voided (`status='voided'`, `void_reason`, amount unchanged). Columns: `id`, `order_code`, `kind` (`late_fine`, `cancellation`, `other`), `amount` (VND; refund for a cancellation, extra amount to collect for a late fine), `suggested_amount` (what the rules suggested, kept even when the OC overrides `amount`), `reason`, `status` (`recorded`, `collected`, `refunded`, `waived`, `voided`), `release_slot` (what the admin asked for), `slot_released` and `slot_release_note` (what really happened), `created_at/by`, `updated_at/by`, `notified_at`, `void_reason`. `orders` gets `cancelled_at`, `cancelled_by` (mirror the active cancellation) and `slots_released_at` (guards against releasing twice). A cancellation never changes `orders.status` and keeps all files.

Suggestions only (the OC can type any amount). Values are in `site-config.js` (`adjustments`, `idg.lateFineVnd`):
- Late fine: the amount per audience (Vietnam with and without late merchandise, IDG) comes from the private pricing config; the suggestion shows the total.
- Cancellation tiers, from the paid amount and the registration round the registration was placed in (the round that offers the package on the registration's date): `free` until the end of the day after the round's last registration day (round `to` + 1 day; the config holds dates only, so end of day Vietnam time), refund = paid amount; `half` after that, with the fee percentage from the private pricing config, refund rounded to whole VND, until the per-audience cutoff (also in the private pricing config); `full_fee` after the cutoff, refund 0. If the registration is not paid or its round cannot be found, `tier` is null with a `note` and no amount is guessed.
- IDG Early Bird slot on a cancellation: always given back (see "IDG Early Bird"), whatever `releaseSlot` says; voiding the cancellation never takes it again.
- Voucher slot on a cancellation (registrations placed before discount codes were removed): given back automatically only while the voucher still has effect (active and today <= `validUntil`, same clock and override as voucher validation). An expired or inactive voucher keeps its slot used, and the outcome is stored on the case (`released: voucher slot`, `voucher expired`, `voucher inactive`, `no voucher`, `already released` for a registration that already expired, `release skipped by the admin`). `releaseSlot: false` in the body skips the release. Promo deal slots follow the same rule while the promotion window is open (`promo ended` otherwise). The release uses the same atomic code as cancel and expiry and happens at most once per registration.

## Cancellation requests (the delegate asks, the OC decides)

A delegate cannot cancel a registration alone. They send a request; the OC sees it in the admin page (badge from `GET /api/admin/counts`, filter `stage=cancel_requested`) and decides. Migration `014_cancel_request.sql` adds the `cancel_request_*` columns to `orders`. Mail is off for this launch, so the notification is only the `notifyOc(event, order)` hook in `src/mail.js`, which logs one line (event and registration code, nothing else) and sends nothing; a later step fills it in.

- `POST /api/orders/:code/cancel-request` (delegate; `X-Order-Token` and the audience header like the other order routes): `{ reason }` (1 to 500 characters, other fields refused). 201 `{ ok, cancelRequestedAt }`. 409 `already_requested` (one is pending), `already_cancelled`, `not_registration`; 403 `region_mismatch` for the other audience. Allowed at any stage, paid or not. A declined request may be sent again and replaces the old decision. The answer never contains prices, fees or fines.
- `POST /api/admin/orders/:code/cancel-request/decide`: `{ decision: "approved" | "declined", by?, note? }`. 409 `no_request`, 409 `already_decided`. **Approving only records the decision; it does not cancel the registration.** After approving, the OC records the cancellation case through the existing adjustments endpoint (`POST /api/admin/orders/:code/adjustments` with `kind: "cancellation"`, see the section below), which sets `orders.cancelled_at`, keeps the money side manual and can release the slot. Declining stores the note (internal).
- Delegate views (`GET /api/orders/:code/status`, `GET /api/orders/:code`, the device lookup) carry `cancel: { state: none | requested | approved | declined | cancelled, requestedAt, decidedAt }`; `cancelled` means the OC recorded the cancellation case. The reason, the OC note and who decided are never shown to the delegate.
- Admin registration rows carry `cancelRequestedAt`, `cancelRequestReason`, `cancelRequestStatus` (`pending`, `approved`, `declined` or null) and the decision fields. `GET /api/admin/orders?stage=cancel_requested` lists pending requests, oldest first (also valid for the CSV export). `GET /api/admin/finance-summary` adds `orders.cancelRequests` totals.
- `GET /api/admin/counts` (admin only, numbers only): `{ ok, counts: { inReview, awaitingPayment, proofSubmitted, overdue, cancelRequested } }`.

## Admin accounts

Roles are stored as `owner` (label **Admin**), `promo` (OC Promo), `dele` (OC Dele), and `fl` (OC F&L). Migration `022` converts the old `oc` role to `dele`. The legacy `ADMIN_TOKEN` has owner permissions.

| Permission | owner (Admin) | promo | dele | fl |
|---|---|---|---|---|
| `dashboard.view` | Yes | Yes | Yes | Yes |
| `orders.view` | Yes | — | Yes | Yes |
| `orders.manage` | Yes | — | Yes | — |
| `payments.manage` | Yes | — | — | Yes |
| `adjustments.view` | Yes | — | Yes | Yes |
| `vouchers.view` | Yes | Yes | Yes | Yes |
| `vouchers.manage` | Yes | Yes | — | — |
| `analytics.view` | Yes | Yes | — | — |
| `analytics.manage` | Yes | Yes | — | — |
| `mail.manage` | Yes | — | Yes | — |
| `settings.manage` | Yes | — | — | — |
| `users.manage` | Yes | — | — | — |
| `sync.manage` | Yes | — | — | — |

Every signed-in admin can access `GET /api/admin/me` and `GET /api/admin/counts`. The `user` in `/me` includes `roleLabel` and `permissions`. `GET /api/admin/dashboard` is available to all four roles; its `money` field is included only for roles with `payments.manage`. Unlisted admin routes are denied by default.

The admin page signs in with `ADMIN_TOKEN` (shared, kept as a break-glass owner credential) or with a personal account (migration `015_admin_users.sql`). Passwords are hashed with Node `crypto.scrypt` (N=2^15, r=8, p=1, random 16-byte salt, stored as `scrypt$N$r$p$salt$hash`) and compared in constant time; there is no new dependency. A password has 12 to 200 characters.

- `POST /api/admin/login` `{ email, password }`: 200 `{ ok, token, expiresAt, user }`. Unknown e-mail, wrong password and deactivated account give the same 401 `invalid_credentials`. Rate limited per IP and per e-mail. The token (`ils1.<payload>.<signature>`, HMAC-signed, 12 hours) goes in `Authorization: Bearer ...` like the shared token.
- The user is read from the database on every request: deactivating an account, changing its password or changing its role takes effect on the next request.
- `GET /api/admin/me`: the signed-in user (`legacyToken: true` for the shared token, role `owner`, name `token`).
- Owner only (403 `forbidden` for role `oc`): `GET /api/admin/users`, `POST /api/admin/users` `{ email, name, role: owner | oc, password }`, `PATCH /api/admin/users/:id` `{ name?, role?, active?, password? }`. Hashes are never returned. The last active owner cannot be deactivated or demoted (409 `last_owner`); the shared token does not count as an owner account.
- `by` fields (confirm, approve, adjustments, decide) default to the signed-in person's name when the request omits `by`. The shared token is not a person: on the older routes it adds nothing (behaviour unchanged) and the decide route records `token`.
- First account: run `DATABASE_URL=<database url> node scripts/create-owner.mjs <user> "<name>"` from `backend/`. It asks for the password twice at a hidden prompt (never an argument, never printed), creates an active owner, or resets the password of an existing account with that user. A user is a short name (3 to 40 letters, digits, `.`, `_`, `-`, e.g. `admin`) or an e-mail address; the API field is still called `email`. Then sign in on `/admin` with that user and create the other accounts in the Team tab. The admin web page has no shared-token sign-in; `ADMIN_TOKEN` stays valid server-side for scripts and emergencies only.
- `ADMIN_SESSION_SECRET` is optional (see the table below).

`POST /api/admin/users` accepts roles `owner` (Admin), `promo` (OC Promo), `dele` (OC Dele), and `fl` (OC F&L). Only the owner can manage accounts; other roles receive 403 Forbidden.

The `user` in the `POST /api/admin/login` reply includes `roleLabel` and `permissions`, matching `GET /api/admin/me`.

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
| `BANK_ACCOUNT_NO`, `BANK_ACCOUNT_NAME` | — | The conference bank account, used by merch bank/VietQR and the Pay2S/SePay webhooks. Not required for registration, never in a public response. Development and test fall back to an obviously fake account. `BANK_CODE` (default `TCB`) is optional |
| `IDG_BANK_BENEFICIARY`, `IDG_BANK_NAME`, `IDG_BANK_ACCOUNT_NO`, `IDG_BANK_REFERENCE` | — | Optional IDG transfer block. While the account number is empty, IDG delegates are told the details arrive by e-mail |
| `SEPAY_API_KEY`, `SEPAY_ACCOUNT_NO` | `BANK_ACCOUNT_NO` | Required for live SePay webhook |
| `PAY2S_PARTNER_CODE`, `PAY2S_ACCESS_KEY`, `PAY2S_SECRET_KEY` | — | Pay2S credentials (secrets: env only, never logged) |
| `PAY2S_BANK_ID`, `PAY2S_ACCOUNT_NO` | — / `BANK_ACCOUNT_NO` | Receiving bank code (for example `TCB`) and account registered at Pay2S |
| `PAY2S_IPN_URL` | — | Public https URL of `/api/payments/webhook/pay2s` that Pay2S calls |
| `PAY2S_REDIRECT_URL` | `SITE_URL/#/register` | Where the Pay2S page sends the browser back (never trusted for payment) |
| `PAY2S_API_URL` | `https://payment.pay2s.vn` | Must be an https `pay2s.vn` host (a local http stub is allowed outside production) |
| `MAIL_DISABLED` | `false` | `true`: send no e-mail, log only the subject; production then needs no mail provider |
| `MAIL_FROM`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | — | Sending through the Gmail API of the shared OC mailbox (OAuth refresh token, scope `gmail.send`). Production with mail on needs `MAIL_FROM` and either these three or `RESEND_API_KEY`. The three come from Secret Manager, never from the repo |
| `MAIL_TRANSPORT` | `resend` | `resend` (the default, Resend API) or `smtp` (Gmail SMTP, see below). With `smtp`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` must be set or the server refuses to start |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | `smtp.gmail.com` / `465` / — / — | Used only when `MAIL_TRANSPORT=smtp`. Port 465 uses implicit TLS, other ports use STARTTLS. `SMTP_USER` is the Gmail address; `SMTP_PASS` is a Google App Password (secret, never logged). Connect and socket timeouts are 10 s |
| `DOCS_ACCESS_RATE_LIMIT` | `10` | "Add documents" ticket requests per IP per 10 minutes |
| `ADMIN_TOKEN`, `ADMIN_RATE_LIMIT` | — / `600` | Shared admin token (break-glass owner credential) and admin requests per IP per 10 minutes. With neither `ADMIN_TOKEN` nor `ADMIN_SESSION_SECRET` the admin API answers 404 |
| `ADMIN_SESSION_SECRET` | derived from `ADMIN_TOKEN` | Optional. Key that signs admin session tokens. Leave it unset and a key is derived from `ADMIN_TOKEN` (rotating `ADMIN_TOKEN` then ends every session). Set it to decouple sessions from the shared token |
| `ADMIN_SESSION_HOURS` | `12` | Lifetime of an admin session token |
| `ADMIN_LOGIN_RATE_LIMIT`, `ADMIN_LOGIN_EMAIL_RATE_LIMIT` | `10` / `10` | Login attempts per IP and per e-mail address per 10 minutes |
| `CANCEL_REQUEST_RATE_LIMIT` | `10` | Delegate cancellation requests per IP per 10 minutes |
| `REGION_SECRET` | required in production | HMAC key (at least 32 characters) shared with the Cloudflare Pages Function that signs `X-Region`. Production refuses to start without it. Terraform generates it (`terraform output -raw region_secret`). |
| `DEV_REGION` | unset | `vn` or `intl`. Development and test only: the audience used when a request carries no valid signature and no plain `X-Region`. Ignored in production. |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | — | Required for live international Card + Stripe Link |
| `STRIPE_CURRENCY` | `usd` | `usd` or `vnd` |
| `USD_VND_RATE` | `25000` | VND-to-USD conversion rate when `STRIPE_CURRENCY=usd` |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | — | Cloudflare R2 storage for uploads; all four or none. With none set, non-production uses an in-memory fake (files lost on restart) and production answers 503 on upload routes. The bucket stays private: only admins get signed links (max 15 min) |
| `UPLOAD_RATE_LIMIT` | `30` | Uploads per IP per 10 minutes |

## Gmail SMTP (alternative mail transport)

Use it when the project has no domain to verify on Resend. Set `MAIL_TRANSPORT=smtp` and the `SMTP_*` variables above; nothing else changes (same mail functions, HTML body and inline QR image as `cid:` attachments).

Set up, once:

1. Turn on 2-step verification on the Gmail account (the OC mailbox).
2. Create an App Password at https://myaccount.google.com/apppasswords and store it in Secret Manager, never in the repo.
3. Set `SMTP_USER` to that Gmail address, `MAIL_FROM` to the same address (for example `ILEAD 2027 <ocilead2027@gmail.com>`) and `SMTP_PASS` to the App Password. Gmail rewrites any other From address, so the server refuses to start when they differ.

Limits and caveats: a Gmail account sends about 500 messages a day; mail can land in spam because there is no SPF or DKIM for an own domain; a failed send shows the same `Mailer provider failed (smtp <code>)` error as a Resend failure, and only the SMTP error code is logged, never the password or the message body.

## Google Sheets copy (one way, off by default)

Registrations are copied from the database to a Google Sheet so the OC can filter and share them. The Sheet is a read-only copy: edits in it are never read back.

How it works: database triggers add a row to `sync_dirty` whenever a registration row changes. Every 10 seconds the worker checks that log. If it has rows, it rewrites the tabs `Vietnam Registration` and `IDG Registration` (the full organiser export for that form, one row per delegate, followed by the long free-text answers), then clears the log rows it covered. The first run after a start always rewrites both tabs, even when nothing changed. A failed push never blocks a registration, payment or admin action: it backs off (30 s, 2 min, 10 min, then hourly), keeps the changes pending, and shows only a short error code. Cells are written as plain text (`RAW`), and a cell that starts with `= + - @` gets a leading apostrophe.

Set up, once:

1. Enable the API: `gcloud services enable sheets.googleapis.com --project <project>`.
2. Share the Sheet (Editor) with the Cloud Run runtime service account. On Cloud Run there is no key file: the token comes from the metadata server.
3. Set `SHEETS_SYNC=on` and `SHEETS_SPREADSHEET_ID=<id from the Sheet URL>` on the service. The id is not a secret. Optional: `SHEETS_SYNC_INTERVAL_MS` (default 10000).

Admin (ADMIN_TOKEN or admin login): `GET /api/admin/sync/status` shows `lastOkAt`, `lastError`, `failures`, `pendingChanges` and row counts; `POST /api/admin/sync/resync` rewrites every tab now, even during a backoff. Error codes: `sheet_unavailable` (the Sheet was deleted or the access was removed), `sheets_http_<status>`, `sheets_unreachable`, `sheets_token_*`.

The Sheet holds the ID number, date of birth, medical and emergency contact of every delegate. Keep the Editor list to the service account and view access to named OC members only. Copying ID photos to Drive and the Early Bird mail are separate, later changes.

## Registration form (v2)

The website sends `registration.form = "v2"` with `POST /api/orders` (`kind: "registration"`). Without `form` the older minimal payload is still accepted.

- `GET /api/registration/config` (public): option lists (functions, roles, expected roles, genders, rooms, T-shirt sizes, LCs/OEs, south LCs), packages, halves, hold days, upload limits and round status. Prices here are for display only; every registration is priced again on the server.
- Required-ness (same on the web form, here and in `design/REGISTRATION.md`):

| Field | UI | Backend | Note |
|---|---|---|---|
| `customer.name` (full name), `customer.email` | required | required | e-mail is checked for format and duplicates |
| `phone` | required | required | `customer.phone` or `registration.phone` |
| `date_of_birth`, `gender` (+ `gender_other` for "Other"), `id_number`, `social_link`, `function`, `role`, `expected_role` | required | required | IDG: `id_number` is the passport number |
| `entity` (Vietnam) / `nation` (IDG) | required | required | |
| `tshirt_size` | required for Vietnam | required when the package has a T-shirt | not asked for IDG |
| `why_attend`, `contribution`, `agenda_expectation`, `tribe_expectation` | required | required | |
| `food_preference`, `medical` ("N/A" if none), `room_arrangement`, `emergency_contact`, `night_expectation` | required | required | |
| `consent`, `ack_english` | required | required | `true` |
| ID photos (front and back, or passport photo page and one more page for IDG) | required, per person | not enforced at registration time | uploaded after the registration exists (`id_front`, `id_back`, `id_front_2` ...) |
| `organizing_expectation`, `night_suggestion`, `message` | optional | optional | |
| `vat_invoice`, `vat_information`, `voucher_code`, `half` | optional (`half` required for the Half package) | same | |

  Text answers are trimmed to 2000 characters. The server stamps `consent_at`.
- Group of 3 (Vietnam only): one `POST /api/orders` for the whole group. `registration.package` is `group3` (`group3-south` for the south price), `registration.form = "v2"`. The registering person is member 1 (`customer` plus the top-level answers). `registration.members` holds exactly two more people with the same fields (`full_name`, `email`, `phone` and every member answer; `package`, `consent` and `ack_english` are taken from the lead). Fewer or more than two: 400 `group_invalid`. Field errors are keyed `members.N.<field>` (N = 1 for member 2, N = 2 for member 3). The three people must differ in e-mail and ID number (400 inside the group, 409 `duplicate_email` / `duplicate_id_number` against other live registrations, including their members; the checks run under one set of advisory locks, so two groups that share a person cannot both succeed). The server generates `group_code` (`GRP` + 6 characters) and ignores one sent by the client. One registration, one amount (`per person x 3`, voucher per person, see "Vouchers"), one QR amount, one payment. Member data lives in the registration answers (`members[]`) and in `order_members(order_code, position, email, id_key)` for duplicate checks. A cancelled or expired registration frees all three. The older per-person `group_code` flow (non-v2) is unchanged.
- Errors: 400 `validation_failed` with `fields: { field: message }`; 409 `duplicate_id_number` (case-insensitive, ignoring spaces, dots and dashes in the ID; cancelled or expired registrations free it). The e-mail is not unique: one e-mail may register more than one person; a non-empty `website` field (honeypot) is refused with 400. Registration creation is rate limited per IP.
- Region: the package id must match the LC (`full` for north, `full-south` for Danang, HCMC, FHCMC, HCME, HCMS, Cantho), otherwise `fields.package`.
- `GET /api/orders/:code/payment` and `GET /api/orders/:code/registration` (header `X-Order-Token`): the payment block of an unpaid bank order and the owner's own answers.
- `GET /api/admin/orders/:code/registration` (admin): the answers, read-only. Answers are never logged.
- `GET /api/admin/orders/export.csv?stage=all|<stage>[&full=1]` (admin): CSV (UTF-8 with BOM), cells that start with `= + - @` are prefixed with `'`. ID number, date of birth, emergency contact and medical notes only with `full=1`. The columns `paidMethod`, `dueAt`, `overdue`, `latePaid` are appended after all older columns; `stage=overdue` is accepted.
- Files `POST /api/orders/:code/files/:kind`: `id_front` and `id_back` (JPG, PNG, PDF; 10 MB each; 5 files per kind); for a group also `id_front_2`, `id_back_2`, `id_front_3`, `id_back_3` for members 2 and 3 (same limits), `payment_proof` and `id_photo` (5 MB, 3 files). Vietnam delegates also upload a portrait for the namecard, one per person: `portrait` for the registrant and `portrait_2`, `portrait_3` for members 2 and 3 (JPG or PNG only, 10 MB, migration `017_vn_portrait.sql`); the form requires it before the registration is submitted. Admin downloads of `id_front`/`id_back` are named `<full name> - <LC/OE or nation> - Front|Back` (members use their own name and LC/OE). The CSV export has `group_code` and `member_no` columns; a group has one row per person, the amount only on the lead row.
- IDG form (kind = international, package `idg`): a different field set, validated by `idgErrors` (design/REGISTRATION.md, "IDG form"). Option lists, event facts, intro text and links are in `GET /api/registration/config` under `idgForm`. The booklet and fee policy links are **TODO placeholders** (`https://example.com/...` in `site-config.js`): set the real ones with the env vars `IDG_BOOKLET_URL` and `IDG_FEE_POLICY_URL`. Arrival and departure (`arrive_date`/`arrive_time`, `leave_date`/`leave_time`) are Vietnam time, GMT+7, stored as entered (`arrive_at`, `leave_at` are local strings, no conversion). IDG has no ID number, so duplicates are checked by e-mail only. Files: `id_front` (identity card), `passport`, `portrait`, `newbie_letter` (migration `009_idg_files.sql`); `passport` and `newbie_letter` are refused for Vietnam registrations (and `portrait_2`, `portrait_3` for IDG registrations, which may still send a PDF portrait), and `id_back` and member kinds for IDG registrations (400 `kind_not_allowed`). The CSV adds IDG columns; visa answers and the itinerary only with `full=1`.
- Migration `007_id_card_files.sql` widens the `order_files.kind` check. Migration `008_group_members.sql` adds `order_members` and the member file kinds. No new environment variables.

## Testing Pay2S locally

1. Put the Pay2S demo (sandbox) keys from your Pay2S merchant page into `backend/.env` as `PAY2S_*` (placeholders are in `.env.example`; never commit real values). `NODE_ENV=development`, `PAYMENT_MODE` unset or `manual` (Pay2S wins for Vietnam `vietqr` orders when it is configured).
2. Pay2S must reach your machine to send the IPN: expose the backend with a tunnel (for example `cloudflared tunnel --url http://127.0.0.1:8787`) and set `PAY2S_IPN_URL=https://<tunnel-host>/api/payments/webhook/pay2s`.
3. Place a Vietnam registration with `paymentMethod: "vietqr"`; the response has `payment.provider = "pay2s"`, the QR and the transfer content.
4. Without Pay2S, simulate the notice locally (signs with your env keys, refuses production and non-localhost targets unless `--allow-remote`):
   `node scripts/pay2s-simulate-ipn.mjs <ORDER_CODE> <AMOUNT_VND> --memo <TRANSFER_CONTENT>`
5. `npm test` covers the signature, create-collection checks, replay, wrong amount and tampering with a stub (no network).

### Diagnosing a rejected Pay2S create (`pay2s_rejected`)

When Pay2S answers HTTP 200 but `resultCode` is not `0`, the create is rejected. The server then:

- throws an error whose message starts with `pay2s_rejected_<code>` and adds Pay2S's `message` (sanitised: control characters and key or signature looking text removed, secret values replaced, cut to 200 characters). If `resultCode` is missing, `<code>` is the HTTP status (for example `pay2s_rejected_200`);
- logs one line per rejection, `[pay2s_rejected] {"code":…,"message":…,"keys":[…]}`. `keys` lists the top-level key NAMES of the reply only. Values, the request body, `accessKey`, `secretKey` and signatures are never logged;
- answers the admin `POST /api/admin/orders/:code/payment-mail` with HTTP 502, `code: "pay2s_rejected"` and an `error` such as `Pay2S rejected the payment request (code 9999). Pay2S said: …`.

A non-JSON reply is `pay2s_bad_response` and logs nothing. Approval still succeeds when Pay2S rejects; the resend route retries the collection.

## Visit analytics (migration 020)

Tables `track_daily` (counts per day, hour, path, link, country, UTM words), `track_visitors` (one HMAC hash per visitor per day, salt `ANALYTICS_SALT`, falling back to `REGION_SECRET`) and `utm_links`. Nothing that identifies a person is stored. Payment is not attributed to a campaign: the funnel ends at a registration being placed. Visitors are unique per day only.

## Payment mail templates (migration 021)

The mail is a fixed branded frame in code plus an OC-editable subject and body (stored in `mail_templates`, every save kept in a history table). Placeholders: `{name}` `{code}` `{amount}` `{memo}` `{qr}`. Admin routes (all behind the admin session and `limitAdmin`):

| Method | Path | Notes |
|---|---|---|
| GET | `/api/admin/mail-templates/:key` | Current template (or the built-in default) |
| PUT | `/api/admin/mail-templates/:key` | Save subject, body and inline images; body limit 2 MB (`maxBody` per route, other routes keep the default) |
| GET | `/api/admin/mail-templates/:key/history` | Previous saves |
| POST | `/api/admin/mail-templates/:key/reset` | Back to the built-in template |
| POST | `/api/admin/mail-templates/:key/preview` | Rendered HTML with sample data, 2 MB limit |
| POST | `/api/admin/mail-templates/:key/test` | Sends a test mail to the signed-in admin, 2 MB limit |
| POST | `/api/admin/orders/:code/payment-mail` | Re-sends the payment mail for one registration |

Run migrations `019`-`021` at backend deploy.
