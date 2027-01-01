# ILEAD 2027 Backend

Node service (Node 24+) on PostgreSQL 17 (`pg`). Handles server-priced registrations, form review by the organising committee (OC) before any payment, manual payment confirmation by the OC, passwordless sign-in, and delegate check-in QR.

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

## Manual payment flow (all delegates, domestic and IDG): review first, payment details by e-mail after approval

Product decision (2026-12-12): delegates do not pay on the website. The web shows no QR code, no bank account, no account name, no transfer content and no payment-proof upload, for Vietnam delegates and IDG alike. No public API response contains a bank account number or name. Registration needs no `BANK_*` setting and never answers `gateway_unconfigured`.

1. The delegate submits the registration (`POST /api/orders`). The registration is created `IN_REVIEW` (`payment_method='bank'`, `provider='manual'`). The response is `{ order, pollToken, next }`: the code, `amount`, `currency`, and a neutral `next` message (the OC reviews the form, a payment e-mail follows only if it passes, do not transfer before). Merch is a separate order type (`merch_orders`) and returns no payment block.
2. The OC approves with `POST /api/admin/orders/:code/approve` (`IN_REVIEW` to `AWAITING_PAYMENT`, no mail). For Vietnam and IDG registrations the OC then sends or resends the pass mail, which carries the payment details, with `POST /api/admin/orders/:code/result-mail` and `{ "confirm": true }`. The Vietnam mail includes the inline VietQR; the IDG mail includes bank transfer details without a QR. Each send records its time and actor. 400 `confirmation_required`; 409 `mail_not_applicable` (for example still `IN_REVIEW`).
3. The delegate pays using only that e-mail. The OC confirms by hand once the money is seen: `POST /api/admin/orders/:code/confirm` (`AWAITING_PAYMENT` to `PAID`). Confirming sends NO mail. The paid mail is a separate, explicit OC action: `POST /api/admin/orders/:code/paid-mail` with `{ "confirm": true }` (`payments.manage`; 400 `confirmation_required`, 409 `not_paid`; records sent time, actor and count).

### Status model

`registrations.status` is one of `IN_REVIEW`, `REJECTED`, `AWAITING_PAYMENT`, `PAID`, `CANCELLED`, `EXPIRED` (migration 030 backfills old rows and refuses unknown statuses). Only `transition()` in `src/service.js` writes status; every change is appended to `registration_status_log` (`from_status`, `to_status`, `by`, `note`, `at`).

| Action | Transition | Permission |
|---|---|---|
| approve | `IN_REVIEW` to `AWAITING_PAYMENT` | `orders.manage` |
| unapprove | `AWAITING_PAYMENT` to `IN_REVIEW` | `orders.manage` |
| reject (`POST /api/admin/orders/:code/reject`, optional `reason`) | `IN_REVIEW` to `REJECTED`; frees the IDG early slot | `orders.manage` |
| unreject | `REJECTED` to `IN_REVIEW` | `orders.manage` |
| confirm | `AWAITING_PAYMENT` to `PAID` | `payments.manage` |
| unconfirm ("Send back to awaiting payment") | `PAID` to `AWAITING_PAYMENT`, required `reason` | `payments.manage` |
| cancel (`POST /api/admin/orders/:code/cancel`, required `reason`) | `IN_REVIEW`, `AWAITING_PAYMENT` or `PAID` to `CANCELLED`; no money handling | `orders.manage` |
| expire (`expireStale`) | `IN_REVIEW` at `expires_at` (`reviewHoldDays`); `AWAITING_PAYMENT` only after the due date plus 7 days grace | system |

Reject, cancel, expire and paid send no mail automatically. `REJECTED` never expires. A "live" registration (holds its ID number and group capacity) is `IN_REVIEW`, `AWAITING_PAYMENT` or `PAID`, defined once in `src/registration-live.js`. Wrong-state calls answer 409 `wrong_state`. The delegate lookup shows rejected and cancelled as states, never a reason.

Early Bird and OCIP are requests, not quota-limited: anyone can pick them without a code and the OC confirms who gets that price during the review. There are no discount codes.

Open packages: which packages are on sale is decided by one rule, described in [Registration rounds](#registration-rounds-migration-041): every package, IDG included, is on sale while a round that lists it is open (`openPackages` in `site-config.js`, the always-on-sale list, is empty). Round dates and package lists are defaults in `site-config.js` that an admin can override in the Rounds screen, with no deploy. The register form's Introduction step asks for the package once (`full`, `group3`, `ocip`); the Package step only shows it with the server price and the T-shirt sizes.

Upload names: every upload (Vietnam single, Combo 3 members, IDG; public and admin) is stored with a server-made name, `[full name] - [LC/OE or nation] - Front | Back | Portrait | HR Approval | Passport 1 | Passport 2` plus the detected extension (`src/filename.js`). Registrants are never asked to rename a file; the IDG passport takes at most two files. The web "closed in this round" label and the server refusal (409 `round_closed` on `POST /api/orders` and `POST /api/quote`) both read the same rule. `/api/registration/config` exposes the open ids as `openPackages`.

Registrations wait `SITE.reviewHoldDays` (60) days for the OC review, then `expireStale` expires them and gives any promo slot back. `GET /api/registration/config` carries no discount-code field and nothing about IDG Early Bird. It carries only the matching audience's payment facts (`payment.feeDeadlines`, `payment.lateFineVnd`, for Vietnam the optional `payment.lateFineMerchVnd`, which is `PRIVATE.vn.lateFine.merchVnd` and is left out when that value is not a positive whole number, and for IDG also `payment.dueDaysAfterEmail`, `payment.lateFineUsdApprox`, `payment.feeVnd`). The values come from the private pricing config, never from this repository. `GET /api/orders/:code/payment` now answers `{ payment: null, order }`.

### Transfer content and the QR memo

The transfer content follows the OC convention (`SITE.transfer` in `site-config.js`, prefix `ILEAD 2027`, built by `src/transfer.js`). Every mail (text and QR memo) shows the transfer content rebuilt from the current registration data, also for orders created earlier; the stored string (which may carry a region word) is used only when the rebuilt one would show a `[...]` placeholder, and the stored value and matching keys are not changed. The QR memo (EMV tag 62/08) is that content as ASCII (no accents, `d` for the d-bar), at most 50 characters (`SITE.transfer.qrMaxLength`). When it is longer, the head is kept and the rest cut, so the memo retains the start of the transfer content; the default mails never print the order code, in the text or in the memo. A stored content may still end with ` <order code>` (added only to tell two equal contents apart); admin shows it. When VAT is requested, `VAT` is appended and retained in the QR memo. Combo 3 uses each member’s VAT answer when present, otherwise the registration answer. The registration code stays the first matching key.

| Kind | Memo (example, name `Nguyen Van A`, LC `Hanoi`, function `OCP`, nation `Laos`) |
|---|---|
| Early Bird / Combo 3 / OCIP | `ILEAD 2027 Early Bird Nguyen Van A Hanoi OCP`, `ILEAD 2027 Combo 3 ...`, `ILEAD 2027 OCIP ...` |
| Full / Half Delegate | `ILEAD 2027 Full Delegate Nguyen Van A Hanoi OCP`, `ILEAD 2027 Half Delegate Nguyen Van A Hanoi OCP` (no region word) |
| VAT requested | `ILEAD 2027 Full Delegate Nguyen Van A Hanoi OCP VAT` |
| IDG standard | `ILEAD 2027 Standard IDG Nguyen Van A Laos` |
| IDG Early Bird | `ILEAD 2027 DISC25 Nguyen Van A Laos` (`DISC15` is a label only) |
| Late (VN) | `ILEAD 2027 Late Full Delegate Nguyen Van A Hanoi OCP` |
| Refund (VN) | `ILEAD 2027 Full Delegate Refund Nguyen Van A Hanoi OCP` |
| Refund (IDG) | `ILEAD 2027 Standard IDG Refund Nguyen Van A Laos Hanoi` |

Merch formats (`ILEAD 2027 Merch [Type] ...`) are not built: merch orders keep their own flow.

Stages are exposed as `stage` on registrations and admin rows (the lowercase status):

| Stage | Meaning |
|---|---|
| `in_review` | `IN_REVIEW` |
| `awaiting_payment` | `AWAITING_PAYMENT` (approved) |
| `paid` | `PAID` |
| `rejected` (alias `not_passed`) | `REJECTED` |
| `cancelled` / `expired` | `CANCELLED` / `EXPIRED` |
| `overdue` (filter only) | `AWAITING_PAYMENT` past its due moment (`dueAt`); the row keeps stage `awaiting_payment`. Overdue is a flag, not a state: it expires only after 7 more days |

How a registration was paid and when it was due (migration 013, OC output only):

- `paidMethod`: `manual` when the OC marked it paid by hand (`confirm`), `null` for registrations paid before migration 013 or by a historical payment integration. (Older registrations settled through the removed Pay2S webhook carry `pay2s`; the finance summary keeps that count as `paid.pay2s`.) `paidReference` (max 120 characters) and `paidNote` (max 500) are free text the OC may add on a manual confirm.
- `dueAt` (ISO or `null`): Vietnam, the end (23:59, Asia/Ho_Chi_Minh) of the fee deadline day of the registration's round from the private config `feeDeadlines` (the round is resolved like the cancellation suggestion: the round that offers the package on the day the registration was placed; `null` when no round or deadline matches). IDG, `reviewed_at` plus `payment.dueDaysAfterEmail` days (default 7), `null` until the OC approved the registration.
- `overdue`: `AWAITING_PAYMENT` and `dueAt` passed (a flag; the registration expires only 7 days later). `latePaid`: `PAID` and `paid_at` after `dueAt`.
- None of these fields, and no amount of a finance summary, appear in any public or delegate endpoint (`/api/registration/config`, `/api/orders/*`, lookup).

## Registration rounds (migration 041)

Round 2 (25 to 29 December 2026), Round 3 (1 to 5 January 2027) and the Extra Round (9 to 10 January 2027) are opened, closed, moved and given a package list by an admin in **Admin > Rounds**, without a deploy. Prices are not part of this: there is one price per package, whatever the round.

**Rule** (one function, `SITE.packageOnSale` in `site-config.js`, used by quote, create, group, `/api/registration/config` and the tests). A package base id is on sale at time `now` when `registrationOpen` is on and either it is in `openPackages` (empty today), or some round R satisfies all of: R is `open`, or R is `auto` and `now` is inside R's effective window (first day 00:00 to last day 23:59:59, Vietnam time); R is not `closed`; and the package is in R's effective package list. A `closed` round sells nothing, even inside its dates, and does not close another round that lists the same package. Effective = the row in `registration_rounds` if there is one, else the defaults in `site-config.js`.

**Defaults seeded in code** (no rows are inserted): Round 2 sells Full Delegate, OCIP and Half Delegate. Round 3 sells Full Delegate, OCIP, Half Delegate and Award Night. The Extra Round sells the same without OCIP; the register form and the Fee Policy page show OCIP only while a round that lists it is open. A package list saved in the Rounds screen wins over these defaults. Combo 3 is closed everywhere after Round 1 unless an admin adds it to a round. Early Bird and Round 1 keep the lists from `packageDefs` (their dates are in the past). The IDG round (12 December 2026 to 13 January 2027) sells only the IDG package: an admin can move its dates, open it or close it like any other round, but not change its package list. Outside the round the IDG form shows that registration is closed and the server refuses new IDG registrations.

**Tables** (`041_round_settings.sql`, additive, every statement `IF NOT EXISTS`):
- `registration_rounds(round_id PK, mode auto|open|closed, date_from, date_to, packages, updated_at, updated_by)`. `date_*` are `YYYY-MM-DD` Vietnam days or null (null = the default); `packages` is a JSON array of base ids or null (null = the default). A row whose values all equal the defaults is deleted, so "Default" means no row.
- `registration_round_log(id, round_id, at, by_user, action update|reset, old_value, new_value, note)`: append only, one row per change, with the admin's name and the old and new effective settings.
- `registrations.round_id` (nullable): the round the registration was made in (IDG registrations get the IDG round). The Delegate Tracking round tabs, late-fine due dates and cancellation tiers use it when present and fall back to the date-window rule for older rows. Existing registrations are never rewritten.

The old backend ignores the new tables and column, and the new backend works with the table empty (it then behaves exactly like the defaults), so the migration can run before or after the code.

**Fail safe and cache.** Settings are cached in memory for 5 seconds per backend instance and the cache is cleared on every admin write in that instance; with several instances a change can take up to 5 seconds to reach all of them. If the settings read fails (database error, table missing) the code defaults are used for 1 second and the failure is logged as `[round_settings_read_failed]`. A failed read never opens everything.

**Admin API** (same permissions as the registration switch: read = `orders.view` (OC Promo, OC Dele, OC F&L, Admin); write = `orders.manage` (OC Dele, Admin)):
- `GET /api/admin/rounds`: per round the effective mode, dates, label, packages, `state` (`upcoming|open|closed`), `onSale`, `source` (`default|override`), `updatedBy`, `updatedAt`, the defaults, and counts of live registrations by round and package.
- `PUT /api/admin/rounds/:id` with `{ mode, from?, to?, packages?, note? }`. Unknown fields, unknown package ids, bad dates and `from` after `to` answer 400 `validation_failed` with `fields`; an unknown round is 404; the IDG round accepts no other package list than `["idg"]`.
- `POST /api/admin/rounds/:id/reset`: back to the defaults.
- `GET /api/admin/rounds/log?limit=N`: the change log, newest first.
Every write is audited with the admin's identity.

**Public config.** `GET /api/registration/config` and `GET /api/rounds` keep `id`, `name`, `from`, `to`, `label`, `open`, `packages` and `openPackages`. `label`, `from`, `to` and `packages` are now the effective values; `state` (`upcoming|open|closed`) and `onSale` (package ids on sale now) are new, so an older web page keeps working and a newer one tolerates their absence.

**Runbook: reopen a round.** Admin > Rounds > the round > Follow dates (new "To" date) or Open now > Save > read the confirmation > Confirm. To go back, Reset to default. Refused sign-ups answer `round_closed` until then.

**Runbook: open Half Delegate in the Extra Round.** Half Delegate is already in the Extra Round's default list. If it was unticked, tick Half Delegate in the Extra Round card and Save. To open the round early, choose Open now. To sell Combo 3 in a round, tick it there (it is off by default).

**Fee deadlines.** They live in the private config (`vn.feeDeadlines.rounds`), one entry per round id. A deadline earlier than the last day of its round is left over from an older calendar and is ignored for that round. A round without a usable deadline shows no date on the Fee Policy page and its registrations are never flagged overdue, so add the entry before the round opens.

**Known limit.** Cancellation tiers and late-fine due dates use the stored round but the round's code-default dates, not an admin's moved dates.


## Private pricing config

Fees, deadlines, discount tiers and the per-audience fee policy (Vietnam and IDG) are not in the repository: Vietnam delegates and IDG delegates must not learn each other's amounts or policy. `site-config.js` holds only placeholders. The real values are read at startup, in this registration:

1. env `PRIVATE_CONFIG_JSON` (the whole JSON as one string; in production it comes from the private repository `ilead-infra` through OCI Vault; to change it follow `infra/oci/PRIVATE_CONFIG_RUNBOOK.md`),
2. otherwise the gitignored file `backend/private-config.json` (or the path in `PRIVATE_CONFIG_FILE`).

`backend/private-config.example.json` shows the shape with fake numbers. The content is never logged or put in an error message (an invalid file gives a generic error). With `NODE_ENV=production` and no private config the server refuses to start. `catalog.js` hands the parsed config to `site-config.js` as `window.PRIVATE`.

### IDG Early Bird (`idg.earlyBird`)

Early Bird is not offered to the public: every public IDG registration and quote pays the normal fee, and registering takes no slot. The OC grants the Early Bird fee by hand to an existing IDG registration (`PATCH /api/admin/orders/:code` with `earlyBird: true`), at most `slots` at a time. The numbers live only in the private config, under `idg`:

```json
"idg": {
  "feeVnd": 1000000,
  "earlyBird": { "slots": 3, "feeVnd": 750000, "transferLabel": "DISC25" }
}
```

- `slots`: how many registrations get it (whole number, 1 to 100). `feeVnd`: the Early Bird fee in VND (whole number, 1 or more and below `idg.feeVnd`). `transferLabel` (optional, default `DISC25`): the tag that replaces the package label in the transfer content of an Early Bird registration (`ILEAD 2027 DISC25 <name> <nation>`).
- If the `earlyBird` key is missing or invalid, the feature is off: IDG pays `idg.feeVnd` and no response mentions Early Bird. A later tier (for example a second one with more slots) can sit next to `earlyBird` under `idg`; only `earlyBird` is read today.
- A slot is the number 1..`slots` in `registrations.idg_early_slot` (migration `023_idg_early_bird.sql`, a partial unique index). It is taken only by the admin grant, under one advisory lock, so parallel grants cannot exceed `slots`; the lowest free number is taken.
- The slot is given back (set to NULL) when the IDG registration expires, fails to start, or is rejected or cancelled by the OC (`POST /api/admin/orders/:code/reject` and `/cancel`, also when it was already paid). A repeated cancel is refused (`wrong_state`) and gives nothing back. A slot is never given twice.
- Response fields: no public response (config, quote, registration creation) carries Early Bird data except the registration's own `earlyBird` flag, which is false until the OC grants it; after a grant the registration has `earlyBird: true`, `items[0].earlyBird` and `items[0].basePrice` (the full fee); admin registration rows carry `earlyBird` for IDG registrations.

Tests do not need the real file: `npm test` preloads `test/private-config.fixture.json` (fake round numbers) with `node --import ./test/private-env.js`. `test/private_config.test.js` checks that a Vietnam response never carries IDG amounts or policy text and the other way round, and that production fails closed.

## Audience split

Two audiences use the same API and must never see each other's prices or fee policy: `vn` (Vietnam delegates) and `intl` (IDG, international delegates). The Pages Function in front of `/api/*` strips any client-sent copies and adds `X-Region` (`vn|intl`), `X-Region-Ts` (unix seconds) and `X-Region-Sig` (lowercase hex HMAC-SHA256 of `"<region>.<ts>"` with `REGION_SECRET`). `src/region.js` `resolveRegion(req)` accepts a signature within 120 seconds and uses `crypto.timingSafeEqual`.

- Production never honours an unsigned header. With `NODE_ENV` of `development` or `test`, a plain `X-Region` header and then `DEV_REGION` are accepted when there is no valid signature. In development the CORS preflight also allows `X-Region` and `X-Dev-Region`.
- No audience: 403 `{ error: "region_required", code: "region_required" }` on `GET /api/registration/config`, `GET /api/rounds`, `POST /api/quote` and `POST /api/orders`.
- `GET /api/registration/config` returns `region` and only that audience's data: `vn` gets `form`, `halves`, `group`, Vietnam packages and uploads; `intl` gets `idgForm`, the IDG package, `hold.idgDays` and IDG uploads. `/api/rounds` and the `rounds` / `openPackages` fields are filtered the same way.
- A quote or registration for a package of the other audience: 403 `region_mismatch`.
- Exempt: `/api/health`, `/api/slots`, admin endpoints (`ADMIN_TOKEN`) and routes addressed by a registration (`X-Order-Token`, registration code lookup).

## Bank transfer

Registrations are paid by bank transfer after the OC emails the VietQR. The OC confirms receipt manually. Merch orders use a separate bank-transfer flow. Creation returns VietQR instructions and sends no email; the OC confirms receipt manually.

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | Health check |
| GET | `/api/slots` | Remaining promo slots |
| POST | `/api/orders` | Registration only: `{kind:"registration", customer, registration}`. Merch requests receive 400 directing clients to `/api/merch/orders`. |
| POST | `/api/merch/orders` | `{customer, items, paymentMethod?}`; server-priced. Returns `{ok, order, pollToken, paymentInstructions, next}`. Instructions contain `bankId`, `accountNo`, `accountName`, `memo`, `vietQrPayload` (null if the bank configuration is incomplete). No creation email. |
| GET | `/api/merch/campaigns` | Public: the voucher round that is on, the next one, and the server time. With a signed-in customer also `myVoucher` with the terms of its round. |
| POST | `/api/merch/campaigns/:id/claim` | Signed-in customer. One voucher per person and round; repeating it returns the same voucher. 409 `not_started`, `ended`, `stopped` or `sold_out`. |
| GET, POST, PATCH | `/api/admin/merch-campaigns...` | `orders.manage`; list, create, edit a draft, open, stop, add vouchers or time. |
| GET, POST, PATCH | `/api/admin/merch-combos`, `.../:id`, `.../:id/on` or `/off` | `orders.manage`; a combo is several products at one price, with optional slots. A new one is a draft. `GET /api/merch/catalog` lists only combos that are on, so the shop shows no Combo section until one is. Vouchers do not apply to a combo. |
| GET | `/api/merch/orders/:code/status` | `X-Order-Token` required; returns `{ok, order}` with status and payment amounts, without customer details. |
| GET | `/api/admin/merch-orders` | `orders.manage`; returns `{ok, orders}`. |
| POST | `/api/admin/merch-orders/:code/confirm` | `payments.manage`; JSON `{reference?, note?}`. Confirms a pending bank transfer and returns `{ok, order}`. Orders no longer expire: an unpaid order stays `PENDING` until an admin cancels it. Order views carry `stage` (`awaiting`, `proof`, `paid`, `completed`, `cancelled`), `hasProof`, `proofAt` and `completedAt`. Not confirmable after a cancellation, not with a promotion deal (409 `not_pending`), and not when its voucher was used elsewhere since (409 `voucher_used`). |
| POST | `/api/merch/orders/:code/proof` | Public, header `X-Order-Token`, raw image or PDF body (JPEG, PNG, WebP, PDF, up to 5 MB, type checked by magic bytes). Stores the buyer's transfer receipt while the order is `PENDING` and returns the order status. 503 without file storage, 413 too large, 415 unsupported type, 409 once paid. |
| GET | `/api/admin/merch-orders/:code/proof` | `payments.manage`; `{ok, url, contentType, expiresInSeconds}`, a signed link valid for 300 seconds. |
| POST | `/api/admin/merch-orders/:code/complete` | `payments.manage`; closes a `PAID` order (409 `not_paid` otherwise). |
| POST | `/api/admin/merch-orders/:code/cancel` | `orders.manage`; JSON `{}`. Cancels a pending order and releases any promotion slot. |
| GET | `/api/orders/:code?email=` | Guest lookup + live polling status + check-in QR once `PAID`. Also on `GET /api/orders/:code/status` (`X-Order-Token`): `review: { state, reviewedAt }`, `state` = `in_review`, `approved` (reviewed, not paid) or `paid` (`PAID` and `submitted_to_host`), `reviewedAt` ISO or null |
| POST | `/api/orders/lookup` | Two bodies. `{ orders:[{ code, token }] }` (max 20, else 400 `too_many_orders`) is the device order list, no login: each pair is checked with the poll token (constant time); a pair that does not match is dropped silently. Needs the audience (`X-Region`, else 403 `region_required`); rows of the other audience and merch orders are dropped. Per-IP limit, `no-store`. Answer `{ ok, orders:[{ code, state (the stage), createdAt, reviewedAt (ISO or null), packageName, people, names:[1 to 3 full names], email }] }` and nothing else. `{ code, email }` is the older single guest lookup (`{ ok, order }`) |
| POST | `/api/registrations/check` | Pre-check of the Personal Information step. Body: `customer` and `registration` as for order creation. Answers `{ ok, fields: { field: message } }` (members: `members.<n>.<field>`). An ID number that another registration holds is not an error. Creates nothing and returns no stored data; order creation repeats every check. Limited by `CHECK_RATE_LIMIT` |
| POST | `/api/orders/:code/files/:kind` | Upload `id_photo` (or another ID/portrait kind). Raw body, `Content-Type` = the file's type, `X-Order-Token` = the registration's poll token. 5 MB max, jpeg/png/webp, checked by magic bytes |
| POST | `/api/orders/:code/documents/access` | "Add documents" for a registration whose browser tab is gone. Body `{ email }` (the registration e-mail). Answers `{ ok, code, ticket, expiresAt }`: a one-hour upload ticket, only its hash is stored, separate from the poll token. A wrong e-mail, an unknown code and a non-registration record all get the same 404. Strict per-IP limit (`DOCS_ACCESS_RATE_LIMIT`) |
| GET | `/api/orders/:code/documents` | Checklist of the ID files and the portrait per person with `have` true/false and `complete`. `X-Order-Token` = poll token or the ticket above. Files are then sent with `POST /api/orders/:code/files/:kind`, which accepts either token |
| GET | `/api/admin/orders?stage=` | Admin only: `in_review` (default), `awaiting_payment`, `paid`, `rejected` (alias `not_passed`), `cancelled`, `expired`, `overdue`, `all` (every stage, used by the admin list to filter and count its tabs; rows of a Vietnam registration carry `entities`, the LC / OE answers of its delegates). Rows: `code`, `stage`, `status`, `transferContent`, `amount`, `packageId`, `name`, `email`, `createdAt`, `paidAt`, `reviewedAt`, `reviewedBy`, `rejectedAt`, `rejectedBy`, `rejectReason`, `adjustments:{ total, active }`, `confirmedBy`, `dueAt`, `overdue`, `latePaid`, `paidMethod`, `paidReference`, `paidNote`, `paidMailAt`, `paidMailBy`, `paidMailCount` |
| POST | `/api/admin/orders/:code/unconfirm` | `payments.manage`. Undo a payment confirmation: JSON `{ reason }` (required, 1 to 500 characters; `by` optional). `PAID` to `AWAITING_PAYMENT`, logged with actor and reason; clears `paid_at`, `confirmed_by`, `paid_method`, `paid_reference`, `paid_note`, `note`, the check-in code and `paid_mail_at`/`by` (`paidMailCount` stays). Sends no mail; a payment confirmed mail already sent cannot be recalled. 409 `wrong_state`, `confirm_per_member` (Combo 3), `adjustments_open` (a `refund` or `package_diff` adjustment that is pending or done: void or waive it first), `vat_attached` (remove the VAT invoice first). The system records no check-in, so nothing is checked for it. Late fine and other adjustments stay as they are. |
| POST | `/api/admin/orders/:code/approve` | `orders.manage`. `IN_REVIEW` to `AWAITING_PAYMENT`, no mail. Optional JSON `{by}`. 409 `already_paid`, `already_reviewed`, `wrong_state` |
| POST | `/api/admin/orders/:code/reject` | `orders.manage`. Optional `{ reason, by }`. `IN_REVIEW` to `REJECTED`, frees the IDG early slot, sends no mail |
| POST | `/api/admin/orders/:code/unreject` | `orders.manage`. `REJECTED` to `IN_REVIEW` |
| POST | `/api/admin/orders/:code/cancel` | `orders.manage`. Required `{ reason }`; optional `refundAmount` (PAID only, default the suggested tier refund, at most the amount paid), `feeAmount` (unpaid: records a pending `cancellation_fee` row). `IN_REVIEW`, `AWAITING_PAYMENT` or `PAID` to `CANCELLED`. A PAID cancel also needs `payments.manage` and creates one pending `refund` ledger row; no money moves and no mail is sent |
| POST | `/api/admin/orders/:code/paid-mail` | `payments.manage`. `{ "confirm": true }` required (400 `confirmation_required`); 409 `not_paid` unless `PAID` (a Combo 3 needs one paid member: it mails every paid member not mailed yet). This is the only way the mail is sent; 409 `already_sent` on repeat. Sends the payment confirmed mail, records sent time, actor and count. Returns `{ ok, sent, count, to, sentAt }` |
| POST | `/api/admin/orders/:code/unapprove` | `orders.manage`. `AWAITING_PAYMENT` to `IN_REVIEW`. 409 `wrong_state` |
| POST | `/api/admin/orders/:code/confirm` | `payments.manage`. Optional JSON `{by, reference, note, override}`: `by` max 80 characters (stored as `confirmed_by`), `reference` max 120, `note` max 500 (stored with `paid_method = 'manual'`), `override` boolean; any other field is 400. `AWAITING_PAYMENT` to `PAID`; sends no mail (see `paid-mail`); the answer also carries `mail: { sent: false, error }` for older admin pages. 409 `already_paid` on repeat; 409 `not_approved` for an `IN_REVIEW` registration unless `override: true`. The answer is the admin registration output |
| GET | `/api/admin/finance-summary` | Admin only, same rate limit, `Cache-Control: no-store`. Counts only, no personal data: `orders: { total, byStage, paid: { pay2s, manual, unknown }, overdue, latePaid, cancelled }` and `adjustments: { byKind: { <kind>: { <status>: n } }, lateFinesCollectedVnd, refundedVnd }` (VND sums of `late_fine` cases with status `collected` and of all cases with status `refunded`) |
| GET | `/api/admin/orders/:code/adjustments` | Admin only: `{ ok, adjustments:[...], suggestions:{ lateFine:{ amount, baseAmount, merchAmount, withMerchAmount?, delegateType }\|null } }`. Suggestions use the server clock, the delegate type and package |
| GET, PUT | `/api/admin/grading` | Who grades what and the grading deadlines (section "Grading PIC and OD group"). GET answers `{ config, entities, feeDeadlines, policy }`. PUT saves `config`: `{ graders: [{ name, entities }], idgOrder, gradeHours, mailHours }`; an LC may have only one grader. |
| POST | `/api/admin/orders/:code/pic` | `{ pic: name \| null }`. Gives one registration to another grader; `null` goes back to the automatic PIC. |
| POST | `/api/admin/orders/:code/od-group` | `{ joined: boolean, member? }`. Ticks a delegate as in the OD group. `member` is the position in a Combo 3 (default 1). |
| POST | `/api/admin/orders/:code/adjustments` | Admin only. `{ kind: late_fine\|other, amount (whole VND, 0 or more), reason (1 to 500), by? }` (unknown fields are refused). 201 `{ ok, adjustment }`. Cancelling a registration is the separate `cancel` endpoint, not an adjustment kind |
| GET | `/api/admin/adjustments?kind=&status=&notified=false` | Admin only: every case across registrations (newest first, 1000 max) with `orderCode`, `name`, `email`, `packageId`, `packageName` |
| PATCH | `/api/admin/adjustments/:id` | Admin only. `{ status? (recorded, collected, refunded, waived), amount?, reason?, by? }`; `suggestedAmount` is never changed; 409 `adjustment_voided` on a voided case |
| POST | `/api/admin/adjustments/:id/void` | Admin only. `{ reason, by? }`: status `voided`, `void_reason` stored, amount unchanged, row kept. |
| POST | `/api/admin/adjustments/:id/notified` | Admin only. `{ by? }` sets `notified_at`. A manual flag: no e-mail is sent |
| GET | `/api/admin/order-options` | Admin (`orders.manage`): choices for the registration editor `{ packages: [{ id, name, delegateType }], entities, types }` |
| GET | `/api/admin/counts` | Admin: badge numbers |
| POST | `/api/admin/login` | Personal admin sign-in. See Admin accounts |
| GET | `/api/admin/me`, `/api/admin/users`; POST `/api/admin/users`; PATCH `/api/admin/users/:id` | Admin accounts (the user routes are owner only) |
| GET | `/api/admin/orders/:code/edit` | Admin only. Returns `packages`, `halves`, `packageLocked`, `editableFields`, `memberFields`, and IDG `earlyBird` when configured. Groups have `packageLocked: true` and `lockReason: "group"`; IDG pricing is edited with `earlyBird`. |
| PATCH | `/api/admin/orders/:code` | Admin only, JSON. `{ fields?, members?, package?, half?, earlyBird?, note? }`. Edits an `IN_REVIEW`, `AWAITING_PAYMENT` or `PAID` registration; unknown or blocked keys are refused (400), empty change 400, expired or cancelled 409 `not_editable`. A package change recomputes amount, items and transfer content. For an unpaid registration, package and Early Bird changes create a neutral `package_change` adjustment log with status `waived`, requiring no action. When the registration is paid, the difference is recorded as an adjustment of kind `package_topup` (delegate pays more) or `package_refund` (delegate gets money back), settled by hand. Every change is written to `registration_edits` (sensitive values are logged by key name only). Returns `{ order, registration, warnings, adjustmentId }`. |
| POST | `/api/admin/orders/:code/files/:kind` | Admin only, raw bytes (same limits and kinds as delegate uploads, no registration token needed). Adds a file to an unpaid or `PAID` registration and logs it in `registration_edits`. |
| POST | `/api/track` | Public visit counter. Body: `kind` (`view`, `click`, `order`, `step`), `path`, `link`, `ref`, `utm`. Counted per day and hour; no IP address, user agent or cookie is stored. Country comes from the Pages Function header `X-Visitor-Country`, trusted only with a signed audience. Bots are ignored. Limited by `TRACK_RATE_LIMIT`. |
| GET | `/api/admin/analytics` | Views, visitors (per day), clicks and registrations split Vietnam / abroad, series by day or hour (every bucket of the range, zero when empty; hours stop at the current Vietnam hour), top pages, links, referrers, countries, UTM campaigns with the saved link, and the funnel. Query: `from`, `to`, `group=day|hour`. |
| GET, POST | `/api/admin/utm-links` | Saved UTM links: name, base address, source, medium, campaign, content, Google Drive content link, post image link, note. Both links must be `https://`. A duplicate source/medium/campaign/content answers 409. `GET` takes optional `from`, `to` to count views, clicks and registrations for that period only. |
| PATCH | `/api/admin/utm-links/:id` | Edit a saved link or archive it. |
| GET | `/api/admin/orders/:code/files` | Admin only (`ADMIN_TOKEN`): file list with 5-minute signed links |
| POST | `/api/quote` | Public price check, per-IP rate limit, `{ registration:{ package, form?, entity?, half? } }`. Prices with the same code as registration creation (`priceRegistration`), so the answer equals the registration amount. Takes no slot and stores nothing. The IDG Early Bird fee is never quoted. A v2 registration on the group package is priced as 3 people. Answer: `{ ok, package, name, currency, minorUnit, people, group, basePerPerson, perPerson, discountPerPerson, amount, amountMinor, lines }`. Errors as for registrations: 400 `half_required`, unknown package; 409 `round_closed` |
| POST | `/api/auth/request`, `/api/auth/verify` | Passwordless sign-in |
| GET | `/api/me` | `Authorization: Bearer <session>` |

A pending package or Early Bird change produces one `package_change` adjustment, including when the price difference is zero. Its `changeDetails` is `{ package: { from, to }, amount: { from, to }, difference, note, earlyBird? : { applied } }`; amounts and signed difference are in VND, and `note` may be null. The adjustment has `createdBy`, `status: "waived"`, and an absolute difference in `amount`. It appears in the full adjustment list and total history count, but not the active count or `notified=false` queue. Updates and notification actions return 409 `adjustment_log_only`. The OC can still void a log entry. Paid price differences keep their existing refund or top-up behavior.

## Late fines and other adjustments (manual, by the OC)

User decision 2026-12-09: the system never charges a late fine and never refunds money. The OC (F&L) decides each case in the admin page and handles the money outside the system. `notified_at` is only a manual flag set by `POST /api/admin/adjustments/:id/notified`; nothing is mailed.

Every case is stored permanently in `registration_adjustments`. Nothing is deleted: a mistake is voided (`status='voided'`, `void_reason`, amount unchanged). Ledger rows (migration 031) have a `direction` (`in` or `out`), a `reference` and `done_at`/`done_by`. Kinds: `late_fine`, `cancellation_fee`, `package_diff`, `refund`, `other`, `package_change` (log only). Statuses: `pending`, `done`, `waived`, `voided`. Cancelling a registration is the `cancel` endpoint; a PAID cancel writes a pending `refund` row (suggested: free until the end of 23 Dec 2026 UTC+7, then the later tiers; the OC can edit it). A refund of a registration with a VAT document cannot be set `done` without a `vat_adjustment_record` attachment. Attachments (032): `POST/GET /api/admin/orders/:code/attachments`, `POST .../attachments/:kind` (raw file), `DELETE /api/admin/attachments/:id`; list filters `overdue=1` and `vat=requested_missing|attached|none`.

Suggestions only (the OC can type any amount): the late fine amount per audience comes from the private pricing config (`adjustments`, `idg.lateFineVnd` in `site-config.js`).

VAT invoices can be attached as files or links to registrations at any payment stage. The `attached` filter and export reflect the attachment regardless of payment status; `requested_missing` includes paid registrations that requested an invoice and do not have one.

## Admin accounts

Roles are stored as `owner` (label **Admin**), `promo` (OC Promo), `dele` (OC Dele), and `fl` (OC F&L). Migration `022` converts the old `oc` role to `dele`. The legacy `ADMIN_TOKEN` has owner permissions.

| Permission | owner (Admin) | promo | dele | fl |
|---|---|---|---|---|
| `dashboard.view` | Yes | Yes | Yes | Yes |
| `dashboard.money` | Yes | Yes | — | Yes |
| `orders.view` | Yes | Yes | Yes | Yes |
| `orders.export` | Yes | — | Yes | Yes |
| `orders.manage` | Yes | — | Yes | — |
| `payments.manage` | Yes | — | — | Yes |
| `adjustments.view` | Yes | Yes | Yes | Yes |
| `analytics.view` | Yes | Yes | — | — |
| `analytics.manage` | Yes | Yes | — | — |
| `mail.manage` | Yes | — | Yes | — |
| `settings.manage` | Yes | — | — | — |
| `users.manage` | Yes | — | — | — |
| `sync.manage` | Yes | — | — | — |

`promo` sees the full Dashboard, Finance block included (not `GET /api/admin/finance-summary`, which no page uses), and has read-only access to Registrations and Adjustments: the list, registration details (all answers, including ID number, date of birth, emergency contact and medical notes), uploaded files, finance documents and adjustment cases. Every change, mail and the CSV export answer 403. Permissions come from the role in code, so existing accounts need no database change.

Every signed-in admin can access `GET /api/admin/me` and `GET /api/admin/counts`. The `user` in `/me` includes `roleLabel` and `permissions`. `GET /api/admin/dashboard` is available to all four roles; its `money` field (the Finance block) is included only for roles with `dashboard.money`. It takes `?audience=vn|intl` and `?round=<id>` (the work list `todo`, money, discount slots and slots left always cover everything) and answers aggregates only. `PUT /api/admin/dashboard-target` with `{"target":{"people":200,"by":"2027-01-31"}}`, or `{"target":null}` to remove it, sets the delegate target of the progress chart (`settings.manage`, logged in `app_settings_log`). Unlisted admin routes are denied by default.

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
| `NODE_ENV` | `development` | Production security settings apply |
| `PORT` | `8787` | |
| `ALLOWED_ORIGINS` | `http://localhost:5170,http://127.0.0.1:5170` | CORS allow-list (comma-separated) |
| `SITE_URL` | `http://localhost:5170` | Used in e-mails |
| `DATABASE_URL` | — (required) | Postgres connection string, e.g. `postgres://user:pass@host:5432/ilead` |
| `TEST_DATABASE_URL` | `postgres://ilead:ilead@localhost:5433/ilead_test` | Used by `npm test` only |
| `MERCH_ORDER_TTL_MIN` | `2880` | How long an unpaid merch order waits for its transfer. Orders with a promotion deal wait 30 minutes at most, because they hold a slot |
| `MAIL_OUTBOX_FILE` | — | Optional: append every e-mail as a JSON line (dev/test) |
| `BANK_ACCOUNT_NO`, `BANK_ACCOUNT_NAME` | — | The conference bank account. `BANK_ACCOUNT_NO` is required to e-mail a VietQR code (the payment e-mail is refused with 409 `bank_unconfigured` without it); `BANK_ACCOUNT_NAME` is optional and shown in the mail. Never in a public response. Development and test fall back to an obviously fake account |
| `BANK_ID` | `BANK_CODE`, then `TCB` | Bank of the VietQR code: a bank code (`TCB`, `VCB`, `ACB`, `MB`, `BIDV`, `CTG`, `TPB`, `OCB`, `STB`, ...) or the 6-digit BIN itself. `BANK_CODE` is the older name and still read when `BANK_ID` is empty |
| `IDG_BANK_BENEFICIARY`, `IDG_BANK_NAME`, `IDG_BANK_ACCOUNT_NO`, `IDG_BANK_SWIFT`, `IDG_BANK_ADDRESS` | — | The account international delegates pay (VND), used by their pass mail. `IDG_BANK_NAME` is a bank code such as `TCB`; while it is empty the mail shows no bank name. `IDG_BANK_ADDRESS` (the payee address) and `IDG_BANK_SWIFT` are shown when set. A 16-digit number starting with 4 is labelled "VISA Card Number". While the account number is empty that e-mail is refused with 409 `idg_bank_off`; the domestic account is never used instead |
| `MAIL_DISABLED` | `false` | `true`: send no e-mail, log only the subject; production then needs no mail provider |
| `MAIL_FROM`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN` | — | Sending through the Gmail API of the shared OC mailbox (OAuth refresh token, scope `gmail.send`). Production with mail on needs `MAIL_FROM` and either these three or `RESEND_API_KEY`. The three come from Secret Manager, never from the repo |
| `MAIL_TRANSPORT` | `resend` | `resend` (the default, Resend API) or `smtp` (Gmail SMTP, see below). With `smtp`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM` must be set or the server refuses to start |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | `smtp.gmail.com` / `465` / — / — | Used only when `MAIL_TRANSPORT=smtp`. Port 465 uses implicit TLS, other ports use STARTTLS. `SMTP_USER` is the Gmail address; `SMTP_PASS` is a Google App Password (secret, never logged). Connect and socket timeouts are 10 s |
| `CHECK_RATE_LIMIT` | `60` | Personal Information pre-checks (`POST /api/registrations/check`) per IP per 10 minutes |
| `DOCS_ACCESS_RATE_LIMIT` | `10` | "Add documents" ticket requests per IP per 10 minutes |
| `ADMIN_TOKEN`, `ADMIN_RATE_LIMIT` | — / `600` | Shared admin token (break-glass owner credential) and admin requests per IP per 10 minutes. With neither `ADMIN_TOKEN` nor `ADMIN_SESSION_SECRET` the admin API answers 404 |
| `ADMIN_SESSION_SECRET` | derived from `ADMIN_TOKEN` | Optional. Key that signs admin session tokens. Leave it unset and a key is derived from `ADMIN_TOKEN` (rotating `ADMIN_TOKEN` then ends every session). Set it to decouple sessions from the shared token |
| `ADMIN_SESSION_HOURS` | `12` | Lifetime of an admin session token |
| `ADMIN_LOGIN_RATE_LIMIT`, `ADMIN_LOGIN_EMAIL_RATE_LIMIT` | `10` / `10` | Login attempts per IP and per e-mail address per 10 minutes |
| `REGION_SECRET` | required in production | HMAC key (at least 32 characters) shared with the Cloudflare Pages Function that signs `X-Region`. Production refuses to start without it. Terraform generates it (`terraform output -raw region_secret`). |
| `DEV_REGION` | unset | `vn` or `intl`. Development and test only: the audience used when a request carries no valid signature and no plain `X-Region`. Ignored in production. |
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

### Grading PIC and OD group

The PIC is the person who grades a registration. It is computed, not stored: a Vietnam registration goes to the grader of its LC (a Combo 3: the LC of the person who registered), and international registrations go round the graders in `idgOrder`, oldest form first. A registration whose LC has no grader shows "No PIC".

The split starts empty. An admin fills it in under "SOP and grading"; it is kept in `app_settings` (`grading_config`) and never in this repository. A PIC chosen by hand for one registration is in `registration_pics` and wins over the automatic one.

`gradeHours` and `mailHours` count from the time the form was submitted.

The OD group tick is made in the admin (`registration_od_group`, one row per person). The tracking sheet only mirrors it: a tick typed in the sheet is overwritten at the next sync.

### Delegate Tracking Tool (worker-managed tabs, same Sheet and service account)

On every sync, after the two registration tabs, the worker creates (if missing) and rewrites these tabs. Counts are people: a Combo 3 registration is three people. No setup beyond the steps above.

| Tab | Content |
| --- | --- |
| `0. Live Update` | Title with days to the conference (site `startsAt`) and the last update in Vietnam time. Table by LC (site `entities`), an `IDG` row and a `Total`: Goal, SU (registered, every status) total and per round, QSU (passed by the OC: awaiting payment or paid) total and per round, Official (passed AND paid) total and per round, GvA % (SU / goal and Official / goal, `-` when the goal is empty), revenue confirmed (VND) total and per round. Second table by round. Two charts: SU / QSU / Official by LC and by round. |
| `Goals` | `LC` and `Goal`. Created once with the LC names and empty goals; **never written again**. Type the goals here. A new LC added to the site is not appended: add the row by hand. |
| `Early Bird`, `Round 1`, `Round 2`, `Round 3`, `Extra Round`, `IDG Orders` | One tab per round in `SITE.rounds`, named after the round (the IDG round is `IDG Orders`). One row per person of that round; columns are the questions of our form in form order (header = the question as the form words it), then one `File: ...` column per upload kind holding the stable admin link `<SITE_URL>/api/admin/orders/<code>/files` (a signed file link lives five minutes, so it is never written). |
| `Form Grading`, `Form Grading IDG` | No, round, status (In review / Pass / Fail / Cancelled / Expired), reason, decided by, decided at, code, name, LC or nation, package, e-mail, phone, date of birth, Facebook (IDG: social) link, emergency contact, T-shirt size, then the answers graders read. One row per registration; for a Combo 3 the name and contact cells list the three members on numbered lines. Grading happens in the admin app; the sheet only shows it. The last two columns are the PIC and the time to grade by. |
| `Group Pass` | Combo 3: group code, registration code, members, LCs, result, paid X of 3. |
| `<package name>` | One tab per package in `SITE.packages` (north and south together), plus one per package id found in registrations that is no longer configured. One row per registration, any status: registration code, name, LC or nation, round, result, paid (Yes / No). A group package (Combo 3) has the group code first, all member names, and paid as `n of N`. A package with no registrations has the header only. A name already used by another tab of the worker, ignoring case, gets ` (package)` (`Early Bird (package)`, next to the `Early Bird` round tab). The names are cut to 100 characters and `[ ] * ? : / \` are removed. Added after the other tabs. Renaming a package makes a new tab; delete the old one by hand. |
| `Official Delegates` | Everyone passed and paid. A paid Combo 3 member counts alone, before the other two have paid. The last columns say who joined the OD group and who ticked it. |
| `Fee Submission` | One row per paying person: code, member, name, LC, amount (VND), transfer content, VAT requested, status (Paid / Unpaid / Overdue / Cancelled), confirmed at, confirmed by. |
| `Special Meals` | Passed and official delegates with a food preference or medical condition other than none / N/A. |
| `Merch Tracking` | Merch pre-orders in four blocks: revenue by payment state (paid, proof to check, no proof yet), pieces to prepare per product and size (sold alone, in combos, total, paid, not paid yet), sets sold per combo, then every order, oldest first. Cancelled and expired orders are listed but not counted. A new or changed order or combo starts a sync (migration 048). |
| `Merch No Proof` | Open merch orders without an uploaded payment proof, oldest first, with the contact details of the buyer. An order leaves the tab when its proof arrives, or when an admin confirms or cancels it. |

Rules the worker follows:

- A registration stores no round. It belongs to the round of its package whose window holds the day it was made (Vietnam time); outside every window it goes to the latest started round of the package, else the first one. IDG registrations are the IDG round.
- Amounts are the stored ones (the registration amount, or the member's share for Combo 3). Nothing is priced in the worker.
- Unknown tabs (for example `Notes`) are never read, written or deleted. A tab the OC deleted is created again on the next sync (the `Goals` goals are lost with it). Columns to the right of the written area are left alone, as on the registration tabs.
- Styling is applied on every sync and does not stack: night `#081F33` header with ivory `#F8E8D2` bold text, ocean `#123F65` section bands, gold `#F2B544` totals and goals, teal `#1686A3` SU headers, coral `#EF8294` for attention (Overdue, Unpaid, Fail, Cancelled, Expired). Frozen header and name (or code) columns, wrapped text, `#,##0` for VND. Colours are written as ordinary cell formats; the worker never adds or removes conditional-format rules. It updates only its own six charts (ids 727200001-727200006, keeping where you put them) and reformats only the columns it writes, so your own charts, rules, notes and formatting to the right of those columns are kept. `Goals` is formatted only when it is created.
- Quota: a full rewrite is about ten calls, whatever the number of tabs (one metadata read, one tab-creation batch, one goals read, two for each registration tab, one clear and one write for all tracking tabs, one format batch).
- A tab whose builder fails is skipped and logged by name only; a Sheets error follows the normal back-off and keeps the changes pending. No cell value is logged.

Runbook: to refresh everything now, `POST /api/admin/sync/resync`. If a tab looks stale, check `GET /api/admin/sync/status` (`lastError`). If styling or charts look wrong, resync once; colours are rewritten, chart data is updated and a deleted chart is added again. To change a goal, edit the `Goal` cell in `Goals`.

## Registration form (v2)

The website sends `registration.form = "v2"` with `POST /api/orders` (`kind: "registration"`). Without `form` the older minimal payload is still accepted.

- `GET /api/registration/config` (public): option lists (functions, roles, expected roles, genders, rooms, T-shirt sizes, LCs/OEs, south LCs), packages, halves, hold days, upload limits and round status. Prices here are for display only; every registration is priced again on the server.
- Required-ness (same on the web form, here and in `design/REGISTRATION.md`):

| Field | UI | Backend | Note |
|---|---|---|---|
| `customer.name` (full name), `customer.email` | required | required | e-mail is checked for format; only the members of one group must differ |
| `phone` | required | required | `customer.phone` or `registration.phone` |
| `date_of_birth`, `gender` (+ `gender_other` for "Other"), `id_number`, `social_link`, `function`, `role`, `expected_role` | required | required | IDG: `id_number` is the passport number. `social_link` must be a Facebook profile link (facebook.com, www/m/web.facebook.com, fb.com, www.fb.com, fb.me); the IDG `social_platform` is stored as "Facebook" |
| `entity` (Vietnam) / `nation` (IDG) | required | required | |
| `tshirt_size` | required for Vietnam | required when the package has a T-shirt | not asked for IDG |
| `why_attend`, `contribution`, `agenda_expectation`, `tribe_expectation` | required | required | |
| `food_preference`, `medical` ("N/A" if none), `room_arrangement`, `emergency_contact`, `night_expectation` | required | required | |
| `consent`, `ack_english` | required | required | `true` |
| ID photos (front and back, or passport photo page and one more page for IDG) | required, per person | not enforced at registration time | uploaded after the registration exists (`id_front`, `id_back`, `id_front_2` ...) |
| `organizing_expectation`, `night_suggestion`, `message`, `logistics_needs`, `arrival_departure` | optional | optional | `logistics_needs` and `arrival_departure` are on the Vietnam and IDG forms |
| `half_transport` | required for Half Delegate | required when the package has a half choice, max 2000; dropped for other packages | Deploy backend before web; added as the last Sheet column |
| `id_issue_date` | required for Vietnam, per person | required, valid date not in the future | National ID issue date |
| `vat_invoice`, `vat_information` | required once per Vietnam registration | `Yes` / `No`; details required for `Yes` | Individual invoice: name, address, e-mail; no tax code |
| `half` | required for the Half package | same | |

  Text answers are trimmed to 2000 characters. The server stamps `consent_at`.
- Group of 3 (Vietnam only): one `POST /api/orders` for the whole group. `registration.package` is `group3` (`group3-south` for the south price), `registration.form = "v2"`. The registering person is member 1 (`customer` plus the top-level answers). `registration.members` holds exactly two more people with the same fields (`full_name`, `email`, `phone` and every member answer; `package`, `consent` and `ack_english` are taken from the lead). Fewer or more than two: 400 `group_invalid`. Field errors are keyed `members.N.<field>` (N = 1 for member 2, N = 2 for member 3). The three people must differ in e-mail and ID number (400 inside the group; other registrations are not checked). The server generates `group_code` (`GRP` + 6 characters) and ignores one sent by the client. One registration and one review (`per person x 3`), but each member pays and is mailed separately (see "Combo 3 member payments"). Combo 3 has no quota. Member data lives in the registration answers (`members[]`) and in `registration_members(registration_code, position, email, id_key)`. The older per-person `group_code` flow (non-v2) is unchanged.
- Errors: 400 `validation_failed` with `fields: { field: message }`; An e-mail or ID number that another registration already holds is accepted: one person may register others, and an applicant who failed an earlier round registers again with the same ID number. Registration creation is rate limited per IP.
- Region: the package id must match the LC (`full` for north, `full-south` for Danang, HCMC, FHCMC, HCME, HCMS, Cantho), otherwise `fields.package`.
- `GET /api/orders/:code/payment` and `GET /api/orders/:code/registration` (header `X-Order-Token`): the payment block of an unpaid bank registration and the owner's own answers.
- `GET /api/admin/orders/:code/registration` (admin): the answers, read-only. Answers are never logged.
- `GET /api/admin/orders/export.csv?stage=all|<stage>[&full=1]` (`orders.export`): CSV (UTF-8 with BOM), cells that start with `= + - @` are prefixed with `'`. ID number, ID issue date, date of birth, emergency contact and medical notes only with `full=1`. The columns `paidMethod`, `dueAt`, `overdue`, `latePaid` are appended after all older columns; `stage=overdue` is accepted.
- Files `POST /api/orders/:code/files/:kind`: `id_front` and `id_back` (JPG, PNG, PDF; 10 MB each; 5 files per kind); for a group also `id_front_2`, `id_back_2`, `id_front_3`, `id_back_3` for members 2 and 3 (same limits), `payment_proof` and `id_photo` (5 MB, 3 files). Vietnam delegates also upload a portrait for the namecard, one per person: `portrait` for the registrant and `portrait_2`, `portrait_3` for members 2 and 3 (JPG or PNG only, 10 MB, migration `017_vn_portrait.sql`); the form requires it before the registration is submitted. Public and admin uploads of `id_front`/`id_back` are stored with a system-generated name regardless of the uploaded filename; a safe extension matching the detected file type is retained (or supplied when absent or unsafe). Admin downloads are named `<full name> - <LC/OE or nation> - Front|Back` (members use their own name and LC/OE). The CSV export has `group_code` and `member_no` columns; a group has one row per person, the amount only on the lead row.
- IDG form (kind = international, package `idg`): a different field set, validated by `idgErrors` (design/REGISTRATION.md, "IDG form"). Option lists, event facts, intro text and links are in `GET /api/registration/config` under `idgForm`. The booklet and fee policy links are **TODO placeholders** (`https://example.com/...` in `site-config.js`): set the real ones with the env vars `IDG_BOOKLET_URL` and `IDG_FEE_POLICY_URL`. Arrival and departure (`arrive_date`/`arrive_time`, `leave_date`/`leave_time`) are Vietnam time, GMT+7, stored as entered (`arrive_at`, `leave_at` are local strings, no conversion). IDG has no ID number, so duplicates are checked by e-mail only. Files: `id_front` (identity card), `passport`, `portrait`, `newbie_letter` (migration `009_idg_files.sql`); `passport` and `newbie_letter` are refused for Vietnam registrations (and `portrait_2`, `portrait_3` for IDG registrations, which may still send a PDF portrait), and `id_back` and member kinds for IDG registrations (400 `kind_not_allowed`). The CSV adds IDG columns; visa answers and the itinerary only with `full=1`.
- **IDG discount application** (optional step on the IDG form): `discount_apply` (`Yes` or `No`; absent from older pages and registrations) and, only with `Yes`, all of `discount_reason`, `discount_support`, `discount_learning`, `discount_contribution` and `discount_regular_fee` (`Yes`, `Not sure yet`, `No`). The server drops the details with `No` and drops all six on non-IDG registrations. Applying changes no price: the OC grants a discount by hand. The admin detail view shows a "Discount application" block, list rows carry `discountApplied`, the answers are columns of the CSV export and the IDG Sheet tab, and they cannot be edited by an admin.
- Migration `007_id_card_files.sql` widens the `order_files.kind` check. Migration `008_group_members.sql` adds `order_members` and the member file kinds. No new environment variables.

## Combo 3 member payments (migration 036)

A Combo 3 is still one registration with one review, but `registration_member_payments` holds one row per member (1 = the person who registered): an equal share of the amount (the remainder of the division, and so any group discount, goes to member 1), an own transfer content, and the confirmation and mail state. Existing Combo 3 rows are backfilled; a confirmed one gets all three members paid. Singles, IDG and the older per-person `group_code` rows have no rows there and behave as before.

- `POST /api/admin/orders/:code/members/:position/confirm` (`payments.manage`, JSON `{ reference?, note? }`, position 1-3) confirms one member and sends no mail. Returns `{ order, members, mail }`, where `mail` is always `{ sent: false, error }` (kept for older admin pages). The third confirmation makes the registration `PAID`. There is no undo (a whole registration has none either). 409 `not_approved`, `already_paid`, `wrong_state`, `not_group`.
- `POST /api/admin/orders/:code/members/:position/unconfirm` (`payments.manage`, JSON `{ reason }`) sends one paid member back to awaiting payment: only that member's row is cleared (including `paid_mail_at`), a `PAID` registration goes back to `AWAITING_PAYMENT` (a partly paid one stays there; the history still gets an entry), and the check-in code stops working. No mail. Same refusals as the whole-registration `unconfirm`, plus 409 `not_group` and `not_paid`. Returns `{ order, members }`.
- `POST /api/admin/orders/:code/members/:position/result-mail` (`orders.manage`, JSON `{ "confirm": true }`) sends or resends one member's pass mail with their own share and transfer content, to that member only, and is recorded in `registration_edits`. Only while the group awaits payment and that member is unpaid, at most once a minute per member. 400 `confirmation_required`; 409 `mail_not_applicable`, `already_paid`, `just_sent`, `not_group`.
- `POST /api/admin/orders/:code/members/:position/paid-mail` (`payments.manage`, JSON `{ "confirm": true }`) sends the payment confirmed mail to one paid member, also while others are unpaid, once. 400 `confirmation_required`; 409 `not_paid`, `already_sent`, `mail_not_applicable`, `not_group`.
- `.../confirm` is refused for a Combo 3 (409 `confirm_per_member`). `.../unapprove` is refused once a member has paid (409 `members_paid`). Cancelling a partly paid Combo 3 needs `payments.manage` and refunds at most what was paid.
- Mails (`result-mail`, `paid-mail`) go to each member's own e-mail with their name, one share and their transfer content, never the group total. The pass or fail mail is sent once per member (again after `unapprove`, `unreject` or a corrected e-mail); a paid member gets no pass mail. Nothing left to send: 409 `already_sent`. A failed send is retried for the remaining members only.
- The payment confirmed mail (single, Combo 3 and IDG) only confirms that the fee was received; it carries no check-in code. The official delegate mail is not part of it. `paid-mail` for a Combo 3 only sends to paid members who have not received the mail yet. A saved template that still has `{checkin_code}` renders without that paragraph.
- Revenue: a confirmed share counts at once in the dashboard and finance totals (and leaves "expected"). In the CSV export and the Sheets copy each member row has its own `amount_vnd`, `paid_at` and the new last column `paid_amount_vnd`, so sums count nothing twice.
- `POST /api/orders/lookup` (and `GET /api/orders/:code?email=`) accepts each member's e-mail with the code and returns that member's name, share and `member: { position, paid }` only. The admin list adds `members` and `paidAmount` to a Combo 3.

## HR Approval letter, registration page mode, admin Add a file (migration 031)
- **HR Approval letter** (upload kinds `hr_approval`, plus `hr_approval_2` and `hr_approval_3` for members 2 and 3 of a Vietnam group): needed only from the **newbie** profile, on both forms. The international (IDG) form uploads it and requires it. The Vietnam forms do not upload it and nothing reports it as missing: the pass mail (`result_pass`) and the payment request (`payment_request`) of a Vietnam newbie (for Combo 3, only the newbie member's own mail) get a paragraph added at send time, also on templates saved by the OC, asking them to reply with the letter; the upload kinds stay accepted for pages cached from before and for files the admin adds. The rule lives in one file, `src/hr-approval.js`, keyed on the role option values: Vietnam `Newbie (less than 3 months)`, IDG `Newbie`. Every other role is never asked, and a public upload of the letter from a non-newbie is refused (400 `kind_not_allowed`); an admin may still add it. The config carries the rule (`form.hrApproval` and `idgForm.hrApproval`: `roles`, `templateUrl`; `uploads.hrApproval`), so the website has no copy of it. Word `.docx` or PDF, 10 MB, up to 3 files per registration, random storage key. `.docx` is checked server-side: ZIP signature `PK\x03\x04` plus `[Content_Types].xml` and `word/` entries, and the Content-Type must match. The documents checklist lists it as required for an international newbie and as optional for a Vietnam newbie. It is separate from the IDG `newbie_letter` (confirmation from the VP or probation result), which is unchanged.
- **Registration page mode**: `app_settings.registration_ui_mode` is `preview` or `open`; with no row it is `open`, and migration 031 inserts `preview`. `GET /api/registration/config` returns `uiMode` for the Vietnam audience. In `preview` the server refuses new public Vietnam registrations with 409 `registration_preview` (admin-created and edited registrations are unaffected; IDG is not gated; `round_closed` is unchanged). Admin: `GET /api/admin/registration-mode` (`orders.view`) and `PUT /api/admin/registration-mode` with `{ "uiMode": "preview" | "open" }` (`orders.manage`). Every change is written to `app_settings_log` (key, old value, new value, who, when). The test fixture sets the mode to `open`.
- **Admin Add a file**: `GET /api/admin/registrations/:code/files` also returns `uploadKinds` (`kind`, `label`) from the single list in `src/uploads.js`, and each listed file has a `label`; the admin form offers every kind a registration can hold, with the same validation and audit entry (`registration_edits`) as before.

## Visit analytics (migration 020)

Tables `track_daily` (counts per day, hour, path, link, country, UTM words), `track_visitors` (one HMAC hash per visitor per day, salt `ANALYTICS_SALT`, falling back to `REGION_SECRET`) and `utm_links`. The anonymous counters hold nothing that identifies a person, and there is no cookie or visitor ID. Visitors are unique per day only.

### How registrants found us (migration 037)

- **On the device** (`web/src/track.ts`): a journey log in `localStorage` (30 days from the first visit; at most 10 arrivals: time, utm source/medium/campaign/content, referring host, and the platform named by the presence of `igsh`, `ttclid`, `gclid` or `fbclid`, never their values), the number of visits, and the highest form step already counted. Do Not Track turns it off. Without a utm source or referrer, anonymous events report the platform as the referrer.
- **With a registration**: only when the optional "Help us make ILEAD better" box is ticked, the web sends `attribution: { consent: true, firstSeen, visits, touches }` beside `registration`. The server (`src/attribution.js`) ignores it without `consent: true`, sanitises and caps it, never rejects a registration because of it, and stores it in `registrations.attribution`. A Combo 3 has one registration row, so one record, from the person who registers.
- **Output**: `GET /api/admin/registrations/:code/registration` adds `attribution` (first and last source, days from first visit to submit, visits). Last source is the newest arrival with a known source. It is not in public reads, lists, CSV or Google Sheets.
- **Analytics**: `GET /api/admin/analytics` adds `attribution` (registrations, passed, paid and paid-of-passed by first and by last source, for registrations placed in the period; `paidRate` is `null` under 10 passed; `without` counts registrations that shared nothing) and `steps` (per form, how many browsers reached each step; the last entry is "submitted"). Steps are `kind: 'step'` rows of `track_daily`, `link` = `vn_0` to `vn_6` or `idg_0` to `idg_8`, with no page, referrer or campaign word.
- **Deploy order**: backend first. An older backend drops the unknown `attribution` key and answers 400 to `step` events, which the web ignores.

## Payment mail templates (migration 021)

The mail is a fixed branded frame in code plus an OC-editable subject and body (stored in `mail_templates`, every save kept in a history table). Placeholders: `{name}` `{code}` `{amount}` `{memo}` `{bank}` `{account}` `{holder}` `{qr}`. The result pass default also uses `{fee_lines}`, `{bank_extra}` and `{transfer_example}`, which change for international delegates. Set optional `BANK_ACCOUNT_NAME` to show the account holder. The `{qr}` card includes the transfer details even if a QR cannot be built. Saved templates are unchanged, except `result_pass` and `payment_confirmed`: migration 043 removes their saved copies on this deploy, so both return to the shipped defaults (like the admin Reset). Earlier OC edits of these two remain only in the history table (the migration copies an unsaved one there first); other templates keep their saved text, and can be reset or edited in the admin Mail tab.

When `SITE_URL` uses HTTPS, mail links the banner (`PAVE THE WAY.jpg`) and partner strip (`Our National Partners.gif`) at `/mail/pave-the-way.jpg` and `/mail/our-national-partners.gif` on that origin. **Deploy the web before the backend** so both URLs are live before mail goes out. **Never rename or delete either file in `web/public/mail/`** because previously sent messages depend on those URLs.

Without an HTTPS `SITE_URL`, both images fall back to inline `cid:` attachments. The payment QR (`Payment QR.gif`) and signature logo (`AIESEC.png`) stay inline whenever included.

Admin routes (all behind the admin session and `limitAdmin`):

| Method | Path | Notes |
|---|---|---|
| GET | `/api/admin/mail-templates/:key` | Current template (or the built-in default) |
| PUT | `/api/admin/mail-templates/:key` | Save subject, body and inline images; body limit 2 MB (`maxBody` per route, other routes keep the default) |
| GET | `/api/admin/mail-templates/:key/history` | Previous saves |
| POST | `/api/admin/mail-templates/:key/reset` | Back to the built-in template |
| POST | `/api/admin/mail-templates/:key/preview` | Rendered HTML with sample data, 2 MB limit |
| POST | `/api/admin/mail-templates/:key/test` | Sends a test mail to the signed-in admin, 2 MB limit |

### Result and payment confirmed mail defaults (follow the OC's reference mails)

The built-in `result_pass`, `result_fail` and `payment_confirmed` bodies follow the OC's reference mails section by section. Every order-specific fact is filled from the registration and the (private) config, never typed per round or person. A round name only appears through `{round_name}` (the subject uses it), so Round 2, Round 3, Extra and later rounds use the same defaults. Extra placeholders, all shown in the admin editor help:

| Placeholder | Source |
|---|---|
| `{package_name}`, `{lc}`, `{round_name}` | the registration's package, LC/OE answer and the round it was placed in (`SITE.rounds`) |
| `{included_lines}`, `{not_included_lines}`, `{per_person}` | the package definition, in the words of the Domestic Delegation Fee Policy: Full, Early Bird, OCIP and Combo 3 share one list (T-shirt and Welcome Kit, meals and accommodation for 5 days 4 nights, transport, "New friends and unforgettable memories"); a Half Delegate gets the lines of the half chosen on the order (`half_choice`, `SITE.halves[].included` and `notIncluded` in `site-config.js`, a neutral two-day list when the half is unknown); Award Night entry without a delegate pass; Combo 3 "(per person)". International delegates keep their own list. The same wording is in `web/src/inclusions.ts` for the Fee page and the registration form |
| `{due_line}`, `{late_fine_notice}` | the registration's due date and the late fine; both lines are dropped when the round has no deadline or no fine, and the MC bank sentence is dropped for international delegates |
| `{newbie_notice}` | newbies only. The deadline is the mail send date plus 2 calendar days in Vietnam time (`DD/MM/YYYY`); the folder link comes from `vn.hrLetterFolderUrl`, otherwise the line asks to reply with the letter attached |
| `{transfer_format}` | the delegate's own transfer content built from `SITE.transfer` without Vietnamese diacritics (for example `ILEAD 2027 Half Delegate Tran Viet Hung Hanoi oGV`, or `ILEAD 2027 Standard IDG ...` for IDG), falling back to the bracketed pattern when required data is missing; `{transfer_example}` renders the same filled string for older saved templates |
| `{oc_representative}` | `vn.ocRepresentative` (private config). The built-in mails do not use it any more (the pass mail greets from the OC Delegation team); it still works in a mail text saved in the admin, where the whole paragraph is dropped when the value is empty |
| `{proof_bullet}` | the last bullet of the "To be officially recognized..." list in the Vietnam (domestic) `result_pass` mail: upload the payment proof to the designated folder and name the file using the delegate's filled `{transfer_format}` string (falling back to the literal `"ILEAD 2027 [Package] [Full Name] [LC] [Function]"` pattern when data is missing). The folder link comes from `vn.paymentProofFolderUrl` (private config, never commit the real URL; `https://` only, same as `vn.hrLetterFolderUrl`). The whole bullet is left out when the link is unset or invalid, and it is never added to the international (IDG) mail |
| `{group_url}` | The Official Delegates Group link. One shared mail, one key per audience in the private config: `vn.delegateGroupUrl` for Vietnam orders and `idg.delegateGroupUrl` for IDG orders (example shape: `https://www.facebook.com/share/g/EXAMPLE/`). If `idg.delegateGroupUrl` is unset, IDG orders use `vn.delegateGroupUrl`, so a single value works for both. Only `https://` links are used. When no link resolves, the whole button block is left out of the mail (never a button without a link), and the admin mail preview returns a `warnings` entry naming the missing key. The URL is never logged |
| `{register_url}` | `SITE_URL` + `/register` |
| `{stay_days}` | `3` for a Half Delegate package (first or second half, North or South), `5` for every other package. The built-in `payment_confirmed` says "these upcoming {stay_days} days". A template saved in the database is not changed by code: an OC-edited `payment_confirmed` keeps its literal "5 days" until someone edits it or uses Reset in the admin Mail tab. A saved template that does not use `{stay_days}` renders exactly as before |

Phone numbers, e-mail addresses, bank details and fees are never in the defaults: they come from the private config, the bank env variables or text the OC edits. Default wording changes never touch a saved template (a saved row always wins); a template without `{newbie_notice}` keeps the older generic HR letter block. The package lines are placeholders (`{included_lines}`, `{not_included_lines}`), so a saved `result_pass` that still uses them prints the new policy lines with no Reset. Only a saved template whose package lines were typed by hand keeps the old wording. **To get a new default on production, open Settings, Mail, pick the template and press Reset** (`POST /api/admin/mail-templates/:key/reset`); a key with no saved row already uses the new default. Reset removes the OC's own edits of that template, so copy them first (the history table keeps earlier saves).

### Mark a mail as sent manually (migration 042)

`POST /api/admin/orders/:code/mail-sent` with `{ "kind": "result_pass" | "result_fail" | "payment_confirmed", "confirm": true, "note"?: string (max 500), "member"?: 1 | 2 | 3 }`. It records who and when in `registration_mail_marks` (`via = manual`), writes a `mail_marked` line in `registration_edits`, and **sends nothing**. Permission is the one of sending that mail: `orders.manage` for the result mails, `payments.manage` for the payment confirmed mail (403 `forbidden` otherwise; the route has no other access rule). `confirm` must be `true` (400 `confirmation_required`). The status must fit the mail (409 `mail_not_applicable`): pass needs a passed or paid registration, fail needs a failed one, payment confirmed needs a paid one. A Combo 3 is marked per member (all members the mail applies to when `member` is omitted). A second mark adds a log line and `marks + 1` but does not count as a second sent mail. The mark never touches `payment_mail_count`, `paid_mail_at` or `result_mail_sent_at`, so a real send later is never blocked. Admin rows carry `mailMarks: [{ kind, position, via, marks, firstAt, firstBy, lastAt, lastBy, note }]` and `resultMailAt`; the admin web counts a mark as "sent" in the Pass mail chip and the "Confirmed mail not sent" chip and shows "Marked as sent manually by <admin>, date" next to "Sent by system".

Runbook, "the mail was already sent by hand": open the registration, press **Mark as sent manually** next to the send button, add an optional note (where it was sent from) and confirm. Nothing is mailed. If the delegate needs another copy later, the normal send button still works and its dialog says when the mail was already sent. The admin list has no bulk selection, so marks are per registration.

The payment request and payment reminder mails were removed (templates, buttons and endpoints): the pass mail carries the payment details. Their old rows in `mail_templates` and `registration_mail_marks` are kept as history and no longer used.

Migration 026 backfills payment mail counts from previous send timestamps. The admin registration detail includes `paymentMail`, and list rows include `paymentMailCount` and `paymentMailAt`. Each successful send increments the count.

Migration `027_merch_orders.sql` copies legacy merch records and their poll token hashes into `merch_orders` without deleting or modifying `orders`. Existing codes are preserved; newly created merch codes use `ILM`. Registration views exclude the legacy rows.
