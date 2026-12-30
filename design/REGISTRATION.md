# ILEAD 2027 registration on the website

Source: user's screenshots of the IGNITE 2026 Early Bird Google Form (2026-12-07). All "IGNITE 2026" wording becomes "ILEAD 2027". Registration moves fully onto the website, so the form needs custom UI features (listed at the end).

## Decisions from the user (2026-12-07)
- Slide `hero2_desktop` was deleted by the user. Do not recreate it.
- IDG fee, discounts and discount slots: see the private pricing config (`backend/private-config.example.json` shows the shape). Discount codes were removed from registration (Vietnam and IDG); the IDG discount is now the automatic Early Bird (the first N IDG registrations pay the Early Bird fee, no code, no deadline, slot given back on any cancellation). API fields: `idgEarlyBird` and `discountCodes:false` in `GET /api/registration/config`, `earlyBird` and `earlyBirdRemaining` in the quote, `earlyBird` on IDG registrations; see `backend/README.md` "IDG Early Bird".
- Daily programme: not available yet. Design the Programme page UI/UX now, but do NOT deploy it (placeholder or hidden route until content exists).
- Merch shop: will exist. Design it, do not deploy yet.

## Form structure (6 steps)
0. Notice page. Header: "AIESEC in Vietnam | ILEAD 2027 | <package> Registration Form". Intro text adapted: ILEAD 2027 is the annual national conference, 27 - 31 January 2027 (5 days, 4 nights); deadline per round (23h59 GMT+7). Early Bird note (original: only 9 early birds, one slot per LC): confirm the ILEAD rule.
1. Registration Form Notice: must acknowledge the form is filled in English (checkbox, required).
2. Consent Notice (required): data stored for AIESEC internal use; photos and videos may be used for ILEAD and future AIESEC events.
3. I. Personal Information (all required unless noted):
   - Full name (example: Phan Trung Hieu); Date of birth (date picker); Gender (Male, Female, Other + free text; used for room allocation); Phone number; National ID number (IDG: passport number).
   - National ID card photos, front and back: upload up to 5 files, max 10 MB each, naming rule "[full name] - [LC/OE] - Front/Back".
   - Portrait photo for the namecard, one per person (registrant and group members 2 and 3), required, JPG or PNG only, max 10 MB. Kinds `portrait`, `portrait_2`, `portrait_3`.
   - T-shirt size XS, S, M, L, XL, 2XL, 3XL, with the size chart image (weight, height, length, chest, sleeve). The chart is in Vietnamese ("BANG SIZE AO"); re-draw for the site.
   - Email (AIESEC email if you have one; Newbie or Alumni give a personal email); Facebook profile link (delegate group lives on Facebook).
   - LC/OE dropdown: Hanoi, FHN, NEU, Danang, HCMC, FHCMC, HCME, HCMS, Cantho.
   - Function dropdown: YE, iGV, EwA, ER, F&L, iGTa, iGTe, oGTa, oGV, TM, LC/OE President.
   - Role dropdown: MC Team, LC/OE President, LC/OE Vice President, Team Leader, Team Member, EST/AST, Alumni, Newbie (less than 3 months).
   - Expected role next term (original "Winter 26.27", with a note for graduating members to pick "Outgoing member"): same list plus Outgoing member. The website uses "Summer 26.27" (confirmed, `expectedTerm` in the config).
   - Package (radio): original Early Bird or OCIP Discount (OCIP only for OCIP team). ILEAD list: Early Bird, Round 1, Group 3, Round 2, Extra Round, OCIP, Full or Half, IDG. Package decides price and region (North vs other regions from LC).
4. II. Registration (long text, required): why attend; how ILEAD contributes to your success in the next 6 months or future plan; expectations of the ILEAD agenda (sessions, mood, flow, activities); expectations of tribe activities (a tribe is a team of delegates from different local entities; confirm ILEAD keeps tribes).
5. III. Organizing preference: expectations of ILEAD organizing (venue, transport, process, agenda, OC service; OPTIONAL, decided in the website build: the field is on the Answers step and may stay empty); food preference (allergies, dislikes; required); medical conditions (type "N/A" if none; required); room arrangement (stay with my LE members, with other LE members, no preference); emergency contact in the registration [name] - [phone] - [relationship]; expectations of Night Activities (required); suggestions for Night Activities (optional).
6. IV. Closing: "Do you have anything to say to the OC Team?" (optional, long text) with a friendly mascot or illustration; submit; thank-you page with the payment instructions.

## Product features the website must build itself
- Multi-step wizard with progress, back/next, per-step validation, autosave of drafts, review step before submit.
- Dropdowns (LC/OE, function, role, expected role) with option lists managed in config, not hard-coded; dependent logic (OCIP-only package, region from LC).
- File upload with storage: ID photos (JPG/PNG/PDF, max 10 MB, up to 5 files), payment-proof upload, preview, rename by rule, private storage with restricted access (sensitive personal data; retention policy).
- (Superseded, see 'Payment and package decisions' below: there is no voucher code field.) Live price summary for IDG (VND amount from the server quote).
- Round logic: which round is open, deadline countdown, closed state, late-fee warning.
- Payment: bank info and transfer-content generator ("ILEAD 2027 <package> [Full Name] [LC] [Function]" or "[Nation]" for IDG), proof upload, status (pending, paid, late), confirmation email (serves as proof of submission).
- Admin side: review and approve registrations, export, email templates.
- No duplicate detection across registrations (the same email or ID number may register again, for example after failing an earlier round); spam protection, language note (form in English), privacy consent stored with timestamp.

## Confirmed 2026-12-07 (later)
- (Superseded, see 'Payment and package decisions' below.) Early Bird and OCIP are requests with no code and no quota; the OC confirms who gets the price during review.
- Expected-role term: "Summer 26.27".
- Group of 3 on the website: Vietnam only, one wizard, one registration, one payment. The registering person fills in the questions for all three members (member switcher on steps 1 to 3, each with ID photos), each needs their own e-mail and ID number, the server generates the group code, with a registration amount equal to the per-person price times 3.
- Tribe concept stays.

## Open questions
- Exact package list and prices per round for Delegate VN vs IDG discount slots.
- Whether the mascot art is allowed (use ILEAD-style illustration instead).
- Contacts on the Fee Policy include personal phone numbers; do not publish without OC approval.

## IDG form (international delegates)

Mirrors the IDG registration Google Form, adapted to ILEAD 2027. Event name, dates, nights, city, deadline and the two links come from the backend config (`registrationConfig().idgForm`); nothing is hard-coded in the web. The Vietnam wizard is unchanged. No group of 3 for IDG.

Pages, in order (R = required, O = optional):
1. Intro (text): greeting, short description, sign-off, and an info block: Timeline, Location, International Delegate Booklet (link), International Delegate Fee Policy (link), Deadline for IDG registration. A row is hidden when its value is empty.
2. Registration Form Notice: English acknowledgement (R, `ack_english`); Consent Notice (R, `consent`, server stamps `consent_at`).
3. I. Personal Information: first name R, surname R, date of birth R, gender R (Male or Female), Social media profile link R (`social_link`; any platform, see "Transport, general questions and Facebook link" below), identity card photo R (file `id_front`), passport photo R (file `passport`), phone R, e-mail R, AIESEC country R, country of citizenship R, LC/OE/IG R, function R, role R, commission R, Newbie confirmation letter (file `newbie_letter`, R only when role is Newbie), portrait photo for the namecard R (file `portrait`), T-shirt size R.
4. II. Moving sensing: join the whole event R (Yes, or Other with a reason), transport support R ("N/A" allowed).
5. III. Registration: why attend R, contribution in the next 6 months R, agenda expectations R.
6. IV. Organizing preference: needs visa R (Yes/No), needs invitation letter R (Yes/No), where to apply for the visa R ("N/A" allowed), organizing expectations R, food preference R, medical conditions R ("N/A" allowed), room arrangement R (3 options), tribe activities R, who to accompany R, emergency contact R, arrival date and time R, departure date and time R (after arrival), night activity expectations R, night activity suggestions O, logistical needs O (`logistics_needs`), arrival or departure arrangements outside the OC plan O (`arrival_departure`).
7. V. Closing: "Do you have anything to say to the OC Team?" O (stored as `message`). No image.
8. Review, Submit, then payment (IDG may pay later, as in the Vietnam flow).

Arrival and departure are entered in Vietnam time, GMT+7, and stored as entered: no time zone conversion. `arrive_date` + `arrive_time` give `arrive_at` ("YYYY-MM-DDTHH:MM"), same for `leave_at`. The form shows the note "Vietnam time, GMT+7".

Stored fields (inside `registration_forms.data_json`, no new columns): `first_name`, `surname`, `full_name` (= first + surname, set by the server), `date_of_birth`, `gender`, `social_platform` (read from the link by the server: "Facebook" or the site, such as "instagram.com"), `social_link`, `phone`, `email`, `aiesec_country`, `nation` (= aiesec_country, used in the transfer content), `citizenship`, `lc_oe_ig`, `function`, `role`, `commission`, `newbie_letter` ("yes" when a letter is uploaded), `tshirt_size`, `join_fully` (yes | other), `join_fully_reason`, `transport_support`, `why_attend`, `contribution`, `agenda_expectation`, `needs_visa`, `needs_invitation_letter`, `visa_apply_place`, `organizing_expectation`, `food_preference`, `medical`, `room_arrangement`, `tribe_expectation`, `accompany_preference`, `emergency_contact`, `arrive_date`, `arrive_time`, `arrive_at`, `leave_date`, `leave_time`, `leave_at`, `arrival_city` (config snapshot at registration time), `night_expectation`, `night_suggestion`, `logistics_needs`, `arrival_departure`, `message`, `consent`, `consent_at`, `ack_english`. Old registrations may still hold `social_platform_other` or a non-Facebook link; admin shows them as stored.

IDG has no ID or passport number: `id_number` is not asked or stored. Option lists are in `SITE.registrationForm.idg`. The booklet and fee policy links are TODO placeholders (example.com) until the owner sets `IDG_BOOKLET_URL` and `IDG_FEE_POLICY_URL`.

Files (private storage, 10 MB, JPG/PNG/PDF): `id_front` (identity card, one file), `passport`, `portrait`, `newbie_letter`. IDG does not use `id_back` or the member kinds; Vietnam registrations cannot use `passport` or `newbie_letter` (they do use `portrait`, JPG or PNG only) (400 `kind_not_allowed`). Admin download names: `[full name] - [LC/OE/IG] - Identity card | Passport | Portrait | Newbie letter`.

## Transport, general questions and Facebook link (both forms)
- `social_link` is required on both forms. IDG form: "Social media profile link", no hint, any http or https web address (error: "Please enter a full link, for example https://instagram.com/yourname"). Vietnam form: "Facebook profile link"; the host must be facebook.com, www.facebook.com, m.facebook.com, web.facebook.com, fb.com, www.fb.com or fb.me, over http or https, with a path or query (a bare host is refused). Error: "Please enter your Facebook profile link". Client hint: "Paste the link to your Facebook profile, not Instagram or other platforms." The IDG platform selector (`social_platform`, `social_platform_other`) is gone; the server sets `social_platform` from the link and drops `social_platform_other`, so an old page that still sends them keeps working. Registrations made before the change are not rewritten and show in admin as stored.
- `half_transport` (Vietnam, Half Delegate packages only): required long text (max 2000), asked on the Organizing Preference step once a half is chosen. First half: "How do you plan to arrange your transportation from the venue back to Hanoi on Day 3?" (delegate fee covers Hanoi to venue on Day 1). Second half: "How do you plan to arrange your transportation from Hanoi to the venue on Day 3?" (fee covers venue to Hanoi on Day 5). One field for both halves, kept when the delegate flips the half. Dropped by the server for every other package and never asked for IDG. Not copied to group members.
- `logistics_needs` and `arrival_departure` are optional long texts on both forms (all packages), shared by group members.
- Night wording: "night activities" in every label (was "night programme"); keys unchanged.
- Sheet export: the new answers are appended as the last columns (`half_transport`, `logistics_needs`, `arrival_departure` for Vietnam; `logistics_needs`, `arrival_departure` for IDG). The CSV export has no long answers and is unchanged. No migration.
- Deploy order: backend first, then web. A new web page against an old backend is harmless (unknown fields are ignored). A stale old web page against the new backend gets a 400 for a Half Delegate registration without `half_transport`, and for a non-Facebook link.

## Payment and package decisions (2026-12-12), supersede earlier payment and voucher notes above
- Admin package and IDG Early Bird changes reprice unpaid registrations and create a neutral `package_change` adjustment log. No settlement or notification is needed. For paid registrations, a price difference creates a manual refund or top-up adjustment. Group packages remain locked.
- Review first. Delegates (Vietnam and IDG) pay by bank transfer only; the OC confirms receipt manually. Delegates do not pay on the website. The OC reviews each registration form; only if it passes, an e-mail with a ready-made QR for the exact registration is sent. The QR, bank account, account name, transfer content and payment-proof upload never appear on the web.
- The e-mail QR is a VietQR code built by our own backend (`backend/src/vietqr.js`, from the OC bank account, the registration amount and the OC transfer content with the `ILEAD 2027` prefix, memo ASCII and at most 50 characters). No payment provider creates it. After approval, the OC explicitly confirms each payment-mail send or resend for Vietnam and IDG registrations; approval itself sends no mail.
- The payment step is information only: amount (from the server quote), the four steps (OC reviews, QR e-mail if it passes, pay using only that e-mail, place confirmed after the OC checks payment), the deadline and late fine, and the notice "Do not transfer money yet". After Register the page shows "Registration received" with the registration code. No proof upload, no polling, no countdown.
- Deadlines, late fines, the IDG fee and the IDG payment window are in the private pricing config, not in this repository (see `backend/README.md`, "Private pricing config").
- Early Bird and OCIP need no voucher and have no quota: they are requests, the OC confirms who gets the price during review. The package step comes right after About you; OCIP shows "The OC will check OCIP status during form review."
- Discount codes are removed for good: the form has no code field, the server reads no `voucher_code` or `voucherCode`, and the voucher endpoints and admin API are gone. The `vouchers` table and `orders.voucher_code` column are left in the database, unused.
- Which packages are open is one rule (`backend/README.md`, "Registration rounds"): IDG is always open, every other package is on sale while a round that lists it is open. An admin opens, closes or moves a round and edits its package list in Admin > Rounds, with no deploy; the defaults live in `backend/site-config.js`. A package outside every open round shows "closed in this round" and the server refuses it (409 `round_closed`).

## Registration lifecycle (status model, phase 1)
- Statuses: `IN_REVIEW`, `REJECTED`, `AWAITING_PAYMENT`, `PAID`, `CANCELLED`, `EXPIRED`. One helper, `transition()`, is the only writer of status and logs each change in `registration_status_log`.
- Transitions: approve (`IN_REVIEW` to `AWAITING_PAYMENT`), unapprove (back), reject (`IN_REVIEW` to `REJECTED`, frees the IDG early slot), unreject (`REJECTED` to `IN_REVIEW`), confirm (`AWAITING_PAYMENT` to `PAID`), cancel (new OC action with a required reason, from `IN_REVIEW`, `AWAITING_PAYMENT` or `PAID`, no money handling).
- No automatic mail on reject, cancel, expire or paid. Confirming does not send the paid mail; the OC sends it with `POST /api/admin/orders/:code/paid-mail` and `{ confirm: true }`, recorded with time and actor.
- Expiry: `IN_REVIEW` at `expires_at` (`reviewHoldDays`, 60); `AWAITING_PAYMENT` only after the due date plus 7 days grace (overdue is a flag and filter); `REJECTED` never expires.
- The delegate can no longer cancel or send a cancel request; the `cancellation` adjustment kind and payment-proof uploads are removed.
- "Live" registrations (`IN_REVIEW`, `AWAITING_PAYMENT`, `PAID`) hold group capacity; one helper (`backend/src/registration-live.js`) defines this. Merch is a separate order type in `merch_orders`; the `kind` column is gone. Award Night is just a package.
- Permissions: reject, unreject, approve, unapprove and cancel need `orders.manage`; confirm, payment-mail and paid-mail need `payments.manage`.
