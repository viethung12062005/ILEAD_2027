# Registration lifecycle plan

Status: research and design only. Nothing here is built. Based on `origin/main` at 16d0d6a (the uncommitted `backend/` edits and `infra/*.tfplan` in the working tree belong to an older, superseded attempt and were ignored).
Evidence format: `file:line` on `origin/main`. Anything not read is marked UNVERIFIED.

Decisions already taken by the user (inputs, not open): OC-only internal system, small production data, rebuild allowed; statuses IN_REVIEW, REJECTED, AWAITING_PAYMENT, PAID, CANCELLED, EXPIRED (REVIEW and PROOF_SUBMITTED dropped); new `registration_status_log`; no delegate payment-proof flow (the OC reconciles externally and marks PAID); no delegate self-cancel and no in-system cancel request; the money ledger extends `registration_adjustments`; merch is kept but separated; Award Night becomes a plain package unless research shows a reason; moving to REJECTED sends no mail, mail only on an explicit OC press with `{confirm:true}`.

---------------------------------------------------------------------------------------------------

## (a) Findings per question

### Q1 Merch

- Storage today: two copies. `001_init.sql` table `orders` has `kind CHECK IN ('merch','registration')` and `status CHECK IN ('PENDING','PAID','EXPIRED','REVIEW')` (constraint `orders_status_check`, the only place the status CHECK is defined; no later migration touches it). `027_merch_orders.sql` already creates `merch_orders` and COPIES `WHERE kind='merch'` rows; it does not delete them. `028_rename_registrations.sql` renames `orders` to `registrations` but keeps the old constraint names `orders_status_check` and `orders_kind_check`.
- Code is already split: `merch.js` (94 lines) uses only `merch_orders`; `routes-public.js:22` refuses `kind==="merch"` on `POST /api/orders`; `service.js:151` throws unless `kind==="registration"`. So `registrations` can only hold legacy merch rows.
- Routes: public `POST /api/merch/orders`, `GET /api/merch/orders/:code/status`; admin `GET /api/admin/merch-orders` (orders.manage), `POST .../:code/confirm` (payments.manage), `POST .../:code/cancel` (orders.manage) (`routes-admin.js:9-11`, `rbac.js:34-36`). Merch confirm sends no mail. Merch cancel sets EXPIRED plus `cancelled_at` (`merch.js`).
- `kind` residue (all become dead once the column goes): filters `kind='registration'` at `service.js` 68, 102, 113, 130, 143-152, 213, 215, 234, 244, 256, 283-300, 305, 409, 417, 429, 433, 448, 458, 516, 520, 541, 552, 583, 586, 611, 615, 618, 634, 644, 666-668, 674, 681-683, 715, 728, 744-746, 900; insert at 285; also `adjustments.js:82,105,127`, `paid.js:21`, `registration-export.js:9`, `registration-dashboard.js:8`, `syncWorker.js:48`, `uploads.js:57`, and `db.js` `REGISTRATION_COLS`.
- Tests: `backend/test/merch.test.js` (7 tests, cover price, isolation, promo deal slots, admin confirm); `registration_review.test.js:71` asserts `409 not_registration for merch`; `admin_edit.test.js:153` ("a merch or expired order has none") and `documents.test.js:54` (merch gets same 404) touch the kind guard.
- Web merch pages and admin merch tab: UNVERIFIED (file list shows no merch file under `web/src/admin`; the web `pages` tree was not read).
- Mail/export/Sheets: merch sends no mail; `exportRows`, dashboard and `syncWorker.js:48` read only `kind='registration'`.

Target split design:

- Table `merch_orders` (exists, 027). Keep its columns. Status vocabulary: `PENDING`, `PAID`, `CANCELLED`, `EXPIRED` (drop the unused `REVIEW`; the current cancel path writes EXPIRED + `cancelled_at`, so migrate `cancelled_at IS NOT NULL` rows to CANCELLED). `PENDING` stays as the merch name for "awaiting payment" because merch has no review step (VietQR later). Provider columns (`provider*`, `poll_token_hash`, `match_keys`) are gateway leftovers: keep until the VietQR decision, do not drop now.
- Lossless migration: (1) assert every `registrations.kind='merch'` code exists in `merch_orders` (abort the migration if any is missing, then `INSERT ... ON CONFLICT DO NOTHING` the missing ones); (2) delete the merch rows from `registrations` (their `registration_adjustments`/files, if any, must be checked first, see Q10 SQL); (3) drop `registrations.kind` and its CHECK; (4) drop the `kind` filters in code.
- Routes and queries moving: none move (already in `merch.js`). Only the `kind` filters disappear. Rename admin routes `merch-orders` is optional; do not rename now.

### Q2 Award Night (`package_id 'night'`)

Special cases found:

1. Duplicate-ID / duplicate-email block skipped: `service.js:226` `if (fullForm && !pkg.standalone)`.
2. Live-ID query excludes night: `o.kind='registration' AND o.package_id <> 'night' AND o.status IN ('PENDING','PAID','REVIEW')` at `service.js` 234, 244, 256 and 707 (`idTaken`).
3. ID check on admin edit skipped: `service.js:835`; `adminEditRegistration` deletes `tshirt_size/half/group_code/group_members` for standalone targets (`service.js:789`); `registration-pricing.js:54-56` deletes the same keys when `pkg.standalone`.
4. `me()` ordering `CASE WHEN package_id='night' THEN 1 ELSE 0 END` before the status order (`service.js` 539-559): night rows are listed last.
5. Price, ID photo and group: no special code beyond `standalone` (no t-shirt, no half, no group). Price comes from the package catalog like any package (`priceMinorOf`). ID photo upload rules for night: UNVERIFIED (`uploads.js` has no night branch that I read; the checklist per package was not traced).
6. `registration-validation.js` `formErrors` has no `standalone` branch (it requires id_number, entity etc. for every non-IDG package) so a night registration today carries the full form. The `pkg.standalone` flag source (`private-config`/catalog) is UNVERIFIED (`catalog.js` has no match for night or standalone in my copy; it loads the private config).

Which can go: all of 1, 2, 4 and the `package_id <> 'night'` filters, if night-only attendees are people who also hold a main registration. Real reason to keep one: the duplicate-ID exemption exists precisely so that a person with a main registration can also buy the Award Night (same ID number twice). If Award Night remains a separate purchase by the same person, item 1 and 2 must stay in some form. This is the only real reason and it is a business question (open question Q-A). Recommended default: keep one narrow rule, "a night registration does not count against, and is not blocked by, the one-live-registration-per-ID rule", expressed as one helper `liveIdFilter()` used in all four places instead of four copies, and drop items 3/4 (UI ordering). If night attendees are always distinct people, delete the exemption entirely.

### Q3 Readers and writers of `registrations.status` and the computed stage

Status values written: `PENDING` (create, service.js ~283), `PAID` (`confirmManual` 603-635, also `adjustments`? no), `EXPIRED` (`expireStale` 63-74; `cancelRegistration` 467-476), `REVIEW` never written by current code (legacy). Only constraint: `orders_status_check` in `001_init.sql`.

Readers/writers:

- `stageOf` `registration-helpers.js:23-26`: PENDING + bank gives proof_submitted (has_proof), else awaiting_payment (reviewed_at set), else in_review; otherwise lowercase status. Used by `exportRows`, `pollRegistrationStatus` 478-498, `lookupRegistrations` 505-536, `publicRegistration` 100-133, admin rows.
- `ADMIN_STAGES` `service.js` 563-575: in_review, awaiting_payment, proof_submitted, paid, expired, overdue, cancel_requested, awaiting_confirmation (legacy); SQL pre-filter plus JS `STAGE_FILTER`. `listAdminRegistrations` 580-599 defaults to `proof_submitted`, always `payment_method='bank'`, N+1 reads of `registration_forms`. Web default is `in_review` (`List.tsx:11`) so the backend default is inconsistent.
- `adminCounts` 952-965: inReview, awaitingPayment, proofSubmitted, overdue, cancelRequested.
- `expireStale` 63-74 then `releaseHolds` 53-61 (decrements `deal_slots.sold`).
- `cancelRegistration` 467-476 (EXPIRED, note "Cancelled by the customer.", frees `idg_early_slot`, `releaseHolds`).
- `confirmManual` 603-635: needs bank, PENDING, `reviewed_at` unless `override:true`; writes PAID, `paid_at`, `checkin_token`, `confirmed_by`, `paid_method='manual'`, reference, note; sends a plain-text "Payment confirmed" mail directly (not a template, not behind `confirm:true`). This is a mail that is NOT manual-confirm-gated; flagged for the mail rules.
- `sendPaymentMail` 638-660: needs PENDING, `cancelled_at` null, `reviewed_at` set; template `payment_request`; route requires `confirm:true` (`routes-admin.js:93-97`).
- `approveRegistration` 661-675 (sets only `reviewed_at/by`); `unapproveRegistration` 677-690 (blocked when `has_proof`).
- `adminEditChoices`/`adminEditRegistration` 714-901: package change allowed for PENDING/PAID non-cancelled.
- Live-ID checks at 234, 244, 256, 707 use `status IN ('PENDING','PAID','REVIEW')`. A cancelled PENDING row (cancelled_at set, status unchanged) still counts as live; this is the bug the new CANCELLED status removes. Group capacity `registration-pricing.js:42` uses `status <> 'EXPIRED'` (would wrongly count REJECTED/CANCELLED; must become `IN ('IN_REVIEW','AWAITING_PAYMENT','PAID')`).
- `financeSummary` 968-996: reads all rows, byStage, paid by method, overdue, latePaid, cancelled via `cancelled_at`, cancelRequests; adjustments by kind/status; `refundedVnd` sums `amount` of ANY adjustment with status 'refunded' (a conflation).
- `dashboard` `registration-dashboard.js`: stage counts, approved, paid, cancelled via `cancelled_at`, cancelPending, `paidVnd` (sum of PAID `amount`), funnel.
- `exportRows` (`registration-export.js`): includes `stageOf` column, paidMethod, dueAt, overdue, latePaid; no VAT, no refunds.
- `paid.js:21,35-39`: `dueAtFor` (VN: end of the fee-deadline day of the round containing `created_at`; IDG: `reviewed_at` + `SITE.idg.bankHoldDays` 7 days); `overdue` = PENDING and reviewed and now > due; `latePaid` = PAID and `paid_at` > due.
- `syncWorker.js:48`/`sheets.js`: Sheet rows come from `exportRows({stage:"all", full:true})`, so the Sheet shows the stage text; labels in `sheetHeaders.js` ("Stage", "Overdue", "Paid late"). Migration `016_sheets_sync.sql` puts a dirty trigger on the old `orders` and `registrations` tables (names after 028 renaming follow the table, trigger names `orders_sync_dirty`/`registrations_sync_dirty` stay). A new `registration_status_log` or adjustments change does not mark the sheet dirty unless a trigger is added (low priority; Sheet shows stage).
- `routes-public.js`, `mail.js`/`mail_template.js` (only template key `payment_request`, `TEMPLATE_KEYS` at `mail_template.js:4`; `notifyOc(event, registration)` at `mail.js:106`).
- Web (admin): `constants.ts` `STAGES` (in_review, awaiting_payment, proof_submitted, ..., cancel_requested), `COUNT_KEY` (line 16), act labels incl. `cancel-approved/declined` (65-77), `KIND_LABEL` (90), `TIER_LABEL` (94); `types.ts` `proofSubmitted` (7), cancel fields (25-27), `Act` (68), adjustment `kind` union (79), cancel suggestion types (99-112), dashboard totals `cancelRequestsPending` (141); `List.tsx` default stage (11), "Proof" chip (229), "Cancel request" chip (232), cancelled chip (233); `Details.tsx` cancel request block (61-67), cancelled-by-OC note (71-74); `Actions.tsx` cancel-request decision (29, 55, 79-85, 110-113), proof-submitted in the confirm condition (69); `Adjustments.tsx` cancellation kind and `releaseSlot` (177, 194, 215, 231, 244, 248, 290-292, 310-340, 387); `ui.tsx` `StageChip`/`MailChip` (UNVERIFIED content). Delegate pages: UNVERIFIED (web `pages` tree not read).
- Status CHECK migrations: only `001_init.sql` (see Q1). Replacing it needs `ALTER TABLE registrations DROP CONSTRAINT orders_status_check` then ADD the new CHECK.

What `expires_at` means today: `NOT NULL`, set at creation = created_at + `SITE.reviewHoldDays` (60) days (`service.js` 218-287). Approval does NOT change it (`approveRegistration` only sets `reviewed_at/by`). So for an approved row `expires_at` is a 60-day safety net from creation, and a payment proof exempted a row from expiry (`NOT (payment_method='bank' AND EXISTS proof)`).

`expireStale` versus overdue/late-fine rules (finding): the late-fine rules treat an unpaid approved registration as overdue after `dueAt` and let it be paid late with a fine (`paidState` `latePaid`; fine amounts from `SITE.adjustments.lateFine`, VN 500k plus 100k merch, IDG 530k). If `expireStale` expires every AWAITING_PAYMENT at `dueAt`, a late payer can no longer be confirmed (confirm requires non-expired) and the late-fine path dies; also the IDG early-bird slot and ID would be released while the OC may still be waiting for a bank transfer. Recommended: keep `expires_at` as a HARD stop only, and recompute it on approval as `dueAt + lateGraceDays` (config, default to the remaining hold). Overdue stays a computed flag, never a status. Final choice is open question Q-B.

### Q4 Payment-proof remnants to remove

- Upload kind `payment_proof` in `uploads.js` (KINDS/LIMITS: jpg/png/webp/pdf, 5 MB, 3 files) and in the files CHECK (migrations 002, 007, 008, 009, 017); delegate upload route `POST /api/orders/:code/files/:kind` (comment `routes-public.js:45` names payment_proof); admin attach at `routes-admin.js` `POST /orders/:code/files/:kind` accepts any kind (keep, minus this kind).
- `has_proof` subquery in `db.js` `REGISTRATION_COLS` (`EXISTS(... kind='payment_proof') AS has_proof`), used by `stageOf`, `unapproveRegistration`, `expireStale`, `publicRegistration` (`proofSubmitted`), `listAdminRegistrations`, `adminCounts`.
- Stage/filter/count `proof_submitted` (`ADMIN_STAGES`, `adminCounts.proofSubmitted`, export stage column), default stage `proof_submitted` in `listAdminRegistrations`.
- Tests: `api_manual_payment.test.js:150` (proof upload to proof_submitted), `registration_review.test.js:89` (unapprove blocked after a proof), `:107` (stages through proof_submitted), `uploads.test.js` (payment_proof cases if present, UNVERIFIED), `admin_edit.test.js:126` ("pending registration with proof").
- Web: `constants.ts` STAGES/COUNT_KEY `proof_submitted`; `types.ts` `proofSubmitted`; `List.tsx:229`; `Actions.tsx:69`; delegate upload UI for payment proof UNVERIFIED (the README/design already say the website shows no QR/bank/proof upload, `backend/README.md` 17-46, `design/REGISTRATION.md` 73-100, so the web delegate side may already be gone).
- Existing proof files on production: keep the stored objects and rows readable as legacy `registration_files` (do not delete data); only block new uploads and stop reading them for state. Migration drops `payment_proof` from the CHECK only after a data check (Q10).

### Q5 Cancellation

Today:

- Delegate self-cancel: `POST /api/orders/:code/cancel` (`routes-public.js`), `cancelRegistration` `service.js:467-476` sets EXPIRED. Web "Cancel" button on the delegate page (UNVERIFIED location).
- Cancel request: `POST /api/orders/:code/cancel-request` (limiter `limitCancelRequest`, `server.js:179`), `requestCancel` 906-929 (calls `mailer.notifyOc("cancel_requested")`), `decideCancel` 932-949, admin route `POST /api/admin/orders/:code/cancel-request/decide` (`rbac.js:46`, orders.manage), helpers `cancelOf`/`cancelStatusOf` 94-99, `opsFields` 78-86, count `cancelRequested`, stage `cancel_requested`, public `cancel` block in `publicRegistration`, columns from migration 014 (`cancel_requested_at`, `cancel_request_reason`, `cancel_request_decided_at`, `cancel_request_decision`, `cancel_request_decided_by`, `cancel_request_note`, index `orders_cancel_pending_idx`). Test file `registration_cancel_request.test.js` (11 tests, listed above).
- `cancellation` adjustment kind: `adjustments.js` `record` sets `cancelled_at/by`, may release the promo slot, always nulls `idg_early_slot`; `void` of a cancellation resets `cancelled_at`; unique index `order_adjustments_one_cancellation` (migration 006, WHERE kind='cancellation' AND status<>'voided'); `countsFor` returns `cancellations`; columns `release_slot`, `slot_released`, `slot_release_note`; `registrations.cancelled_at/by`, `slots_released_at` (006).
- Slot release: `releaseHolds` 53-61 (promo `deal_slots`); `idg_early_slot` (migration 023, unique partial index) nulled in `expireStale`, `cancelRegistration`, `adjustments.record`.

Removed: self-cancel route, `cancelRegistration`, cancel-request route/decide/limiter, `requestCancel`/`decideCancel`, public `cancel` block, stage `cancel_requested`, count `cancelRequested`, `cancellation` kind, unique cancellation index, `release_slot*` columns (migration 029 or later; keep `cancelled_at/by` as audit columns set by the new transition), web decision UI and tests.
Replaced by: status CANCELLED set by an OC user through one transition endpoint plus a status log row (see (b)); the slot/ID/IDG-early slot are released inside that transition (`idg_early_slot=NULL`, `releaseHolds`). The cancel fee and refund become ledger rows (Q6), not a status.

### Q6 Adjustments module and package change

- `adjustments.js` (253 lines): `KINDS` late_fine, cancellation, other, package_refund, package_topup, package_change; `STATUSES` recorded, collected, refunded, waived, voided; `cancellationTier` (free until end of the day after the round's last day, half = `keepPercent` until `cutoff`, full_fee after; only when status PAID; reads `SITE.adjustments.cancellation.cutoff[dt]`, `keepPercent`); `suggestionsFor` (late fine VN/IDG from config); `record`, `update`, `voidAdjustment`, `markNotified`, `listAll` (joins registrations), `countsFor`.
- Package change: `adminEditChoices`/`adminEditRegistration` (`service.js` 714-901). PAID: diff creates `package_topup` or `package_refund` adjustment (`suggested=amount`, status default 'recorded'); PENDING: `package_change` (status 'waived', `change_details` jsonb). Group and IDG price changes blocked (`package_change_not_supported`). Edit log in `registration_edits` (kinds fields/package/file/payment_mail; 019, 024).
- Private-config values (names read from `adjustments.js`; actual values from the user's handoff, `backend/private-config.json` is gitignored and was not read): VN cutoff `2027-01-20T22:00+07`, IDG cutoff `2027-01-03T23:59:59+07`, `keepPercent` 50, late fine VN 500k (+100k merch), IDG 530k. UNVERIFIED against the live file.

New ledger design (extend `registration_adjustments`, do not create a second table):

| change | detail |
|---|---|
| kinds | keep `late_fine`, `other`; add `refund`, `package_diff`, `cancellation_fee`; map existing `package_refund` to `refund`, `package_topup` to `package_diff` (positive due), `package_change` (log only) stays as `package_change`; remove `cancellation` after mapping |
| status | rename vocabulary to `pending`, `done`, `waived`, `voided`; map `recorded` to `pending`; `collected` and `refunded` to `done` |
| reference | add `reference text` (bank reference of the transfer out/in) and `done_at`, `done_by` |
| direction | add `direction` `in` (OC collects) or `out` (OC refunds); `refund` is `out`, `cancellation_fee`/`late_fine`/`package_diff` positive are `in`; a package_diff downgrade is created as `refund` |
| attachments | new table `registration_attachments(id, registration_code, adjustment_id NULL, kind, name, storage_key NULL, url NULL, content_type, size, created_by, created_at)`; a file or a link (exactly one of `storage_key`/`url`) |
| VAT gate | a `refund` for a registration that has a VAT document can only become `done` with an attachment of kind `vat_adjustment_record` |
| unique index | drop `order_adjustments_one_cancellation`; add partial unique on (registration_code) WHERE kind='cancellation_fee' AND status<>'voided' |

Cancellation tier suggestion: `cancellationTier` stays, but it must run for IN_REVIEW/AWAITING_PAYMENT (fee row only) as well as PAID, return `{tier, feeAmount, refundAmount}`, and never write; the OC edits the amount and the system writes the rows in the cancel transition. Tier rules per the user: free within 1 day after the round deadline (IDG: within 1 day after registration), else 50 percent, 100 percent after the cutoff.

### Q7 Files

- `registration_files` kinds (current CHECK, migration 017): id_photo, payment_proof, id_front, id_back, id_front_2/3, id_back_2/3, passport, portrait, newbie_letter, portrait_2/3. `011` adds `original_name`, `name_ok`.
- `uploads.js`: limits per kind (payment_proof 5 MB x3, ID kinds 10 MB x5, portrait 10 MB x3); magic-byte `SIGNATURES` for jpeg/png/webp/pdf; declared Content-Type must match; admin attach limited to `status IN ('PENDING','PAID')` and `kind='registration'` (line 57); `registration_edits` row 'file'; `listForAdmin` returns signed URLs (TTL 300 s) with `downloadName` for ID/portrait kinds.
- `storage.js`: R2 `signedGetUrl(key, ttl, downloadName)` sets `ResponseContentDisposition: attachment; filename*=UTF-8''...` only when `downloadName` is given; the memory storage ignores it; max TTL 900 s.
- Inline serving design: add an `inline` option to `signedGetUrl` that sets `ResponseContentDisposition: inline; filename*=...` and `ResponseContentType` from the stored `content_type` (allow-list: application/pdf, image/jpeg, image/png, image/webp). Because the file is served by R2 from its own origin, the API CSP (`default-src 'none'; frame-ancestors 'none'`, `server.js`) does not apply; the admin web page opens the signed URL in a new tab (`rel=noopener`), never an iframe (X-Frame-Options/CSP are on the API only; R2 response headers set `X-Content-Type-Options: nosniff` via the bucket CORS/response rules, UNVERIFIED). Auth stays: admin session + RBAC permission `orders.view` on the listing endpoint that mints the 300 s URL; no public URL.
- New kind `vat_document` (documents on the order after PAID) and a free-form `other_document`; add them to `KINDS`, `LIMITS` (pdf/png/jpg, 10 MB) and the CHECK. Arbitrary documents/links go through `registration_attachments` (above), so adjustment files do not need to widen the delegate-facing `registration_files` CHECK. Links: https only, max 2000 chars, shown with the external-link rel attributes, never fetched by the server.

### Q8 VAT

- Fields `vat_invoice` and `vat_information` are in `REG_FIELDS` (`registration-validation.js:19`), excluded from group members (`:30`), sanitized as plain trimmed strings up to 2000 chars (`sanitizeRegistration` 125-148). There is NO validation rule in `formErrors` or `idgErrors` for either (no match in `registration-validation.js` beyond lines 19 and 30). They are stored in `registration_forms.data_json`, shown in the admin Details as a long field (`constants.ts:40` lists `vat_information` in `LONG_FIELDS`). Not in the CSV (`registration-export.js`) and not in the Sheet (UNVERIFIED for `sheetHeaders.js` answers).
- Meaning of `vat_invoice` value (yes/no vs text): UNVERIFIED (the website form was not read).
- Design: add column `registrations.vat_document_at timestamptz NULL` and `vat_document_by`. "VAT attached" = `vat_document_at IS NOT NULL`, set when an attachment of kind `vat_document` is added after PAID and cleared (set to the latest remaining) when removed. Add export column `vat_requested` (from the form: `vat_invoice` truthy) and `vat_attached`. Admin filter `vat=requested_missing|attached|none` on `GET /api/admin/registrations`, stage tab unchanged; Details shows "VAT: requested, not attached". The upload endpoint requires status PAID (409 `not_paid` otherwise) and permission `payments.manage`.

### Q9 Finance

Today: `financeSummary` (968-996) gives counts and sums; `refundedVnd` conflates kinds; there is no expected or refund-owed; `dashboard` money is `paidVnd` = sum of PAID `amount` (money shown only with `payments.manage`).
Target definitions (VND, all from `registrations.amount` and the ledger; one SQL, one function `financeTotals()` used by both finance-summary and dashboard):

- collected = SUM(amount) WHERE status='PAID' (a CANCELLED row that was paid keeps `paid_at`; its money stays in collected until its refund row is done, so count collected as `status IN ('PAID','CANCELLED') AND paid_at IS NOT NULL`).
- expected = SUM(amount) WHERE status='AWAITING_PAYMENT'.
- refund owed = SUM(amount) of `refund` rows with status 'pending'.
- refunded = SUM(amount) of `refund` rows with status 'done'.
- extras collected = SUM(amount) of `late_fine`, `cancellation_fee`, `package_diff`(in) rows with status 'done'; extras owed = same kinds pending.
- net = collected - refunded + extras collected.
- late fines/fees = separate lines for `late_fine` and `cancellation_fee`.
An IDG registration amount may differ (early-bird 4,571,250 / 5,180,750 vs 6,095,000): amount is already the charged amount, no extra rule.

### Q10 Production data

I cannot reach production. Run these read-only on the production database before any migration and send the output (counts only, no personal data):

```sql
SELECT kind, status, count(*) FROM registrations GROUP BY 1,2 ORDER BY 1,2;
SELECT package_id, status, count(*) FROM registrations WHERE kind='registration' GROUP BY 1,2 ORDER BY 1,2;
SELECT count(*) FILTER (WHERE cancelled_at IS NOT NULL) AS cancelled,
       count(*) FILTER (WHERE status='EXPIRED' AND note ILIKE 'Cancelled by the customer%') AS self_cancelled,
       count(*) FILTER (WHERE status='PENDING' AND reviewed_at IS NOT NULL) AS approved_pending,
       count(*) FILTER (WHERE status='REVIEW') AS review_status,
       count(*) FILTER (WHERE idg_early_slot IS NOT NULL) AS early_slots,
       count(*) FILTER (WHERE slots_released_at IS NOT NULL) AS slots_released
FROM registrations WHERE kind='registration';
SELECT count(*) AS pending_with_proof FROM registrations o
 WHERE kind='registration' AND status='PENDING' AND EXISTS (SELECT 1 FROM registration_files f WHERE f.registration_code=o.code AND f.kind='payment_proof');
SELECT kind, count(*) FROM registration_files GROUP BY 1 ORDER BY 1;
SELECT count(*) FILTER (WHERE cancel_requested_at IS NOT NULL) AS cancel_requests,
       count(*) FILTER (WHERE cancel_request_decision IS NOT NULL) AS decided FROM registrations;
SELECT kind, status, count(*) FROM registration_adjustments GROUP BY 1,2 ORDER BY 1,2;
SELECT count(*) AS merch_in_registrations,
       count(*) FILTER (WHERE EXISTS (SELECT 1 FROM merch_orders m WHERE m.code=o.code)) AS also_in_merch_orders
FROM registrations o WHERE kind='merch';
SELECT count(*) FROM merch_orders; SELECT status, count(*) FROM merch_orders GROUP BY 1;
SELECT count(*) AS merch_with_adjustments FROM registration_adjustments a JOIN registrations o ON o.code=a.registration_code WHERE o.kind='merch';
SELECT count(*) AS vat_requested FROM registration_forms WHERE (data_json::jsonb)->>'vat_invoice' IS NOT NULL AND (data_json::jsonb)->>'vat_invoice' NOT IN ('','no','No');
SELECT package_id, count(*) FROM registrations WHERE package_id='night' OR package_id ILIKE '%night%' GROUP BY 1;
SELECT count(*) AS dup_ids FROM (SELECT (r.data_json::jsonb)->>'id_number' AS id, count(*) FROM registration_forms r JOIN registrations o ON o.code=r.registration_code WHERE o.kind='registration' AND o.status IN ('PENDING','PAID') AND o.package_id <> 'night' GROUP BY 1 HAVING count(*)>1) d;
SELECT count(*) FROM registrations WHERE status='PAID' AND paid_at IS NULL;
```

Column names (`note`, `registration_code` on files/adjustments) are inferred from migrations 001/028 and must be checked with `\d registrations` first; mark any failing statement and adjust.
Until the numbers are back, the migration must assume: (1) merch rows may exist in both tables; the migration aborts if a legacy merch code is missing from `merch_orders` (never drops unmatched data); (2) PENDING with `reviewed_at IS NULL` maps to IN_REVIEW, PENDING with `reviewed_at` set maps to AWAITING_PAYMENT, PENDING with proof maps to AWAITING_PAYMENT (the OC re-checks it by hand); (3) PAID stays PAID; (4) `cancelled_at IS NOT NULL` maps to CANCELLED whatever the old status, `EXPIRED` with the self-cancel note maps to CANCELLED, other EXPIRED stays EXPIRED; (5) REVIEW maps to IN_REVIEW; (6) each mapped row writes one `registration_status_log` row with `by='migration'`; (7) proof files and cancel-request columns are kept in this migration and dropped in a later one after a manual check; (8) the migration is wrapped in the standard transaction runner (`db.js`) and refuses to run if any status is outside the known set.

### Q11 Tests, docs, migration order

Tests that mention removed flows (all `backend/test/*.test.js`): `registration_cancel_request` (whole file, delete); `api_manual_payment` 150 (proof) and 99 (expiry with proof exemption); `registration_review` 71 (merch 409), 89 (unapprove after proof), 107 (stages with proof), 128; `adjustments` 102 (tiers), 154 (no promo slot), 169 (void frees the cancellation), 192, 214; `admin_edit` 77, 107, 126, 153; `registration_paid` 131 (dueAt/overdue), 256 (finance-summary); `uploads` (payment_proof cases, UNVERIFIED); `merch` (kept, adjust only if the status vocabulary changes); `documents` 54; `registration_form`, `idg_early_bird`, `idg_admin_early_bird` (slot release on cancel/expiry, UNVERIFIED), `rbac` (new permissions, UNVERIFIED), `sheets_sync` (stage column, UNVERIFIED).
Docs: `backend/README.md` sections "Endpoints" (134, 140), "Cancellation requests" (170), "Configuration" (214), 17-46 (payment flow); `design/REGISTRATION.md` 73-100 and the package-change note; `design/SHEETS_SYNC.md` (stage column, UNVERIFIED).
Migration order: latest on `origin/main` is 028; new files start at 029 and each phase ships its own (029 merch split, 030 status model, 031 ledger, 032 VAT/attachments, 033 drop leftovers).

---------------------------------------------------------------------------------------------------

## (b) Target model

### Tables

- `registrations` (renamed from `orders`): drop `kind`, `payment_method` (always bank) is kept for now; status vocabulary below; keep `reviewed_at/by`, `paid_at`, `paid_method/reference/note`, `confirmed_by`, `cancelled_at/by`, `idg_early_slot`, `expires_at`, `checkin_token`; add `rejected_at/by`, `vat_document_at/by`. Drop later: `cancel_request_*`, `slots_released_at`, `release_slot*` on adjustments.
- `registration_status_log(id bigserial, registration_code, from_status, to_status, by text, at timestamptz default now(), note text)`; index (registration_code, at). Written in the same transaction as every status change (one helper `transition(code, to, by, note)` is the only writer of `status`).
- `registration_adjustments` extended as in Q6; `registration_attachments` new (Q6); `registration_files` gains kinds `vat_document`, `other_document`; `merch_orders` separate.

### Statuses and transitions

| from | to | who/permission | effect |
|---|---|---|---|
| (create) | IN_REVIEW | delegate form | claims ID, IDG early slot, promo hold |
| IN_REVIEW | AWAITING_PAYMENT | `orders.manage` approve | sets `reviewed_at`; no mail |
| IN_REVIEW | REJECTED | `orders.manage` | frees ID and IDG early slot (`idg_early_slot=NULL`, `releaseHolds`); sends NOTHING |
| AWAITING_PAYMENT | IN_REVIEW | `orders.manage` unapprove | clears `reviewed_at` |
| AWAITING_PAYMENT | PAID | `payments.manage` confirm | paid fields, `checkin_token` |
| AWAITING_PAYMENT | CANCELLED | `orders.manage` | frees ID, early slot; optional `cancellation_fee` row |
| AWAITING_PAYMENT | EXPIRED | system `expireStale` | frees ID, early slot (rule per Q-B) |
| IN_REVIEW | CANCELLED / EXPIRED | `orders.manage` / system | same as above |
| PAID | CANCELLED | `payments.manage` | creates `refund` row (pending, suggested = paid minus fee, editable) and optional `cancellation_fee` |
| REJECTED, CANCELLED, EXPIRED | (none) | terminal | a new registration with a new code is the only way back |

Package change: IN_REVIEW/AWAITING_PAYMENT, price recalculated and `package_change` log row, no ledger row; PAID: stays PAID, downgrade creates `refund` pending, upgrade creates `package_diff` pending.

### Ledger kinds and statuses

`late_fine`, `cancellation_fee`, `package_diff`, `refund`, `other`, `package_change` (log only); status `pending`, `done`, `waived`, `voided`; each has `amount`, `suggested_amount`, `reference`, `direction`, attachments.

### Endpoints and RBAC (permissions from `rbac.js:10-22`)

| endpoint | permission |
|---|---|
| `GET /api/admin/registrations?stage=&vat=` (keep `/orders` alias) | `orders.view` |
| `POST /api/admin/orders/:code/transition` `{to, note, confirm?}` for reject, cancel, expire-by-hand | `orders.manage` (cancel of a PAID row also needs `payments.manage`, checked in the handler) |
| `POST .../approve|unapprove` | `orders.manage` |
| `POST .../confirm` | `payments.manage` |
| `POST .../payment-mail`, new `POST .../result-mail` `{confirm:true}` | `payments.manage` for payment mail; result mail `mail.manage` is a template permission, so use `orders.manage` for sending (OC Dele owns pass/fail) |
| adjustments: existing routes plus `PATCH` to set `done` with a reference | `payments.manage` (view: `adjustments.view`) |
| `POST .../attachments` (file or link), `GET .../attachments` (signed inline URL), `DELETE` (soft) | write `payments.manage`, read `orders.view` |
| `GET /api/admin/finance-summary` | `payments.manage` |
| `GET /api/admin/orders/:code/log` | `orders.view` |
| removed | `POST /api/orders/:code/cancel`, `POST /api/orders/:code/cancel-request`, `.../cancel-request/decide`, delegate `payment_proof` upload |
New routes need a rule in `rbac.js` `RULES` (default deny).

### Mail points (all manual, `confirm:true`)

`payment_request` (exists), `result_pass` (the pass draft merged with the QR payment mail), `result_fail`; new keys go in `TEMPLATE_KEYS` (`mail_template.js:4`). Moving to REJECTED, CANCELLED, EXPIRED or PAID sends nothing automatically. The current direct plain-text "Payment confirmed" mail in `confirmManual` must also move behind a button with `confirm:true` (or be dropped); open question Q-C. `notifyOc` remains an internal notification only.

---------------------------------------------------------------------------------------------------

## (c) Progressive plan (one PR per phase)

### Phase 0 Merch split cleanup
- Scope: remove the `kind` column and every `kind='registration'` filter; delete legacy merch rows from `registrations` after the lossless check.
- Files: new `029_drop_registration_kind.sql`; `service.js`, `adjustments.js`, `paid.js`, `registration-export.js`, `registration-dashboard.js`, `syncWorker.js`, `uploads.js`, `db.js`, `routes-public.js:22`.
- Migration: assert-and-delete (Q1), drop `orders_kind_check` and column.
- Tests: add "all merch codes exist in merch_orders" migration test; update `registration_review.test.js:71`, `admin_edit.test.js:153`, `documents.test.js:54`; `merch.test.js` unchanged.
- Risks: a legacy merch row with adjustments or files; run the Q10 merch SQL first. Rollback: restore from the pre-migration backup (the delete is not reversible in SQL); keep a `registrations_merch_backup` table for one release.
- Acceptance: `npm test` green; `git grep "kind='registration'"` empty; merch admin tab and API still work.

### Phase 1 Status model, REJECTED, log, removals
- Scope: new CHECK and vocabulary; `registration_status_log` and one `transition()` helper; `reject`; remove proof, self-cancel, cancel-request; new `ADMIN_STAGES`; Night helper consolidation.
- Files: `030_status_model.sql`, `service.js`, `registration-helpers.js` (`stageOf` simplified to lowercase status), `registration-export.js`, `registration-dashboard.js`, `registration-pricing.js:42`, `paid.js`, `uploads.js`, `routes-public.js`, `routes-admin.js`, `server.js` (limiter), `rbac.js`, `db.js` (drop `has_proof`), `sheetHeaders.js`; tests below.
- Migration: map statuses per Q10 assumptions, backfill the log, `DROP CONSTRAINT orders_status_check` then new CHECK; keep cancel-request columns and proof files for now; set `expires_at` per Q-B for approved rows.
- Tests: add status transitions table test, reject frees ID and early slot, REJECTED sends no mail, new registration after reject works with the same ID, `expireStale` behaviour. Delete `registration_cancel_request.test.js`; edit `api_manual_payment`, `registration_review`, `admin_edit:126`, `uploads`, `registration_paid`.
- Risks: wrongly mapped status (mitigated by dry-run SELECT in the migration and the log); web build breaks until Phase 4 (keep the old stage names accepted for one release by mapping `stage` query values server-side). Rollback: down-migration script mapping back (IN_REVIEW to PENDING, etc.) written beside the migration; do not drop columns in this phase.
- Acceptance: all statuses in production map to the new set; counts by status equal Q10 counts; `git grep proof_submitted` empty in backend.

### Phase 2 Cancel, ledger rows, VAT flag, inline documents
- Scope: `transition` to CANCELLED with fee/refund rows; ledger migration (kinds, statuses, reference, direction); `registration_attachments`; VAT flag/filter/export; inline signed URLs.
- Files: `031_ledger.sql`, `032_attachments_vat.sql`, `adjustments.js`, `service.js` (package change rows), `uploads.js` (new kinds, `LIMITS`), `storage.js` (`inline`), `routes-admin.js`, `rbac.js`, `registration-export.js`, `sheetHeaders.js`.
- Migration: map existing kinds and statuses (Q6), set `cancelled_at` rows to CANCELLED (done in Phase 1), convert recorded `cancellation` rows to a `refund` or `cancellation_fee` row where `amount>0`, then drop the one-cancellation index.
- Tests: cancel in each status creates the right rows; refund needs the VAT record when a VAT document exists; downgrade creates a refund; inline URL has `inline` disposition and expected type (use memory storage stub, assert the option); VAT filter; attachments auth and link validation.
- Risks: refund rows created from historical cancellations double-counting; do it only for rows with no existing refund. Rollback: kinds/status mapping is reversible with the stored `legacy_kind` column kept for one release.
- Acceptance: ledger totals before and after the migration match per Q10; VAT-attached filter returns the same set as `vat_document_at IS NOT NULL`.

### Phase 3 Finance and revenue
- Scope: `financeTotals()` per Q9 and use it in `financeSummary` and `dashboard`; fix `refundedVnd`.
- Files: `service.js`, `registration-dashboard.js`, `registration_paid.test.js` (256), a new `finance.test.js`.
- Migration: none. Risks: definition disputes (Q-D). Rollback: revert the PR (read-only code).
- Acceptance: fixture with paid, awaiting, refund pending and done, fee and fine produces the numbers of Q9 exactly.

### Phase 4 Web admin
- Scope: new stage tabs (in_review, awaiting_payment, paid, rejected, cancelled, expired, plus an Overdue filter), remove proof/cancel-request UI, transition buttons with confirmation modals, adjustments UI for the new kinds with documents and links, VAT filter and chip, finance panel.
- Files: `web/src/admin/constants.ts`, `types.ts`, `registrations/List.tsx`, `Details.tsx`, `Actions.tsx`, `Files.tsx`, `Adjustments.tsx`, `Dashboard.tsx`, `ui.tsx`; delegate pages (UNVERIFIED, locate first with `harness ask`).
- Migration: none. Tests: typecheck, lint, component tests where they exist. Risks: backend and web must ship together; use the Phase 1 stage-name compatibility. Rollback: revert the PR. Acceptance: no reference to `proof_submitted`, `cancel_requested`, `cancel-request`; keyboard tab navigation still works (`List.tsx` tablist).

### Phase 5 Result mails
- Scope: `result_pass`, `result_fail` templates in `mail_template.js` with placeholders `{result_badge}`, `{fee_card}`, `{critical_notice}`, `{signature}`; send endpoint with `{confirm:true}`; pass mail merges the QR payment mail (system QR, the recipient's own amount, memo, due date); fail mail: thanks, no reason, re-apply in a later round; existing frame/header kept, body only editable, sanitizer allow-list unchanged.
- Files: `mail_template.js`, `mail.js`, `service.js` (`sendResultMail`), `routes-admin.js`, `rbac.js`, web mail editor (UNVERIFIED location).
- Migration: none beyond optionally a `result_mail_sent_at` column. Tests: no mail on transition to REJECTED; mail only with `confirm:true`; pass mail contains the QR and the registration's amount; rendering through the sanitizer. Risks: reusing `sendPaymentMail` preconditions (PENDING, reviewed) must be re-expressed in new statuses. Rollback: revert; templates remain defaults.
- Acceptance: preview, test-send and real send each behave per the mail rules.

---------------------------------------------------------------------------------------------------

## Decisions by the user (2026-12-17)

- Q-A: Award Night (`night`) is an ordinary package like half and full. A person who wants another package changes package; nobody holds two live registrations with one ID number. The duplicate-ID exemption, the `package_id <> 'night'` filters and the night ordering in `me()` are removed. Enforced in code only (no unique index: production has one existing duplicate-ID pair).
- Q-B: Overdue never expires a registration. An AWAITING_PAYMENT row past its due date stays AWAITING_PAYMENT with the `overdue` flag, keeps its ID and IDG early slot, and can still be confirmed PAID later (late fine). Only IN_REVIEW expires, after `reviewHoldDays`.
- Q-C: the "payment confirmed" mail is its own button (`POST /api/admin/orders/:code/paid-mail` with `{confirm:true}`); confirming a payment sends nothing.
- Q-D: a cancelled registration waiting for its refund stays in "collected" until the refund is done.
- Q-E: the pass/fail result mail is sent by OC Dele (`orders.manage`).
- Round 1 hotfix (PR #56) is kept: Round 1 window 18 to 22 December 2026, IDG always open at the normal fee, T-shirt size per person, export fix, web pickers.

## (d) Open questions for the user

- Q-A Award Night: do night attendees also hold a main registration with the same ID number? If yes keep one narrow duplicate-ID exemption (single helper); if no, delete the exemption.
- Q-B Expiry: should an AWAITING_PAYMENT registration auto-expire at its payment due date? That kills the late-fine path (a late payer could not be confirmed and the ID and IDG early slot would be released). Recommended: expire only after a grace period (`dueAt` plus N days, N from config) and keep Overdue as a flag. Which N, or expire at the due date anyway?
- Q-C The "Payment confirmed" plain-text mail sent inside `confirmManual`: move behind a `confirm:true` button, or drop it?
- Q-D Revenue: should the collected amount of a CANCELLED registration with a pending refund stay in "collected" until the refund is done (this plan), or leave collected at cancel time?
- Q-E Who sends result mails: `orders.manage` (OC Dele) as proposed, or `payments.manage` (OC F&L)?
- Q-F Production numbers from the Q10 SQL (needed before Phase 0 and Phase 1 migrations ship; results can change the status mapping of self-cancelled EXPIRED rows and proof rows).

## UNVERIFIED (not read or not provable here)

`mail.js`/`mail_template.js` internals beyond key names, `sheets.js` and `sheetHeaders.js` answer columns, `transfer.js`, web delegate and merch pages, `web/src/admin/ui.tsx`, `Files.tsx`, `Dashboard.tsx`, test bodies beyond titles, `uploads.test.js`/`rbac.test.js`/`sheets_sync.test.js` content, `private-config.json` values, R2 bucket response headers, night package definition and ID-photo rules, whether `vat_invoice` is a yes/no or free text, and all production counts.
