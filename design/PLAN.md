# ILEAD 2027 website: plan and design

Status: draft v1 (2026-12-07). Inputs: RESEARCH.md, REGISTRATION.md, art direction deck, IGNITE 2026 and IC 2026 references. Visual board: Google Slides deck 1ptptx1iDXCKQ7CsM1zL96zpTy_g2CL4dFfjK1SJhCUI (hero V1b desktop and mobile are done; every other page is a new desktop slide plus a new mobile slide; never overwrite older versions).

## 1. Goals
1. Tell delegates what ILEAD 2027 is for (goals, theme "Pave the Way"), where (Khach Xa, Tam Chuc), when (27-31 Jan 2027) and what it costs.
2. Run the whole registration and payment on the site (replaces the Google Form).
3. Be a calm, photographic, non-templated site: Silk Roads motifs, real Tam Chuc photography, delegate photos with tasteful effects, no testimonial quotes, no key-numbers block on About.

## 2. Scope (user decision 2026-12-07: everything is shown on the deployed site)
Pages: Home (hero plus section teasers), About (rename candidate: "Why ILEAD"), Venue, Conference (the former "Programme"; daily agenda to be filled later, ship it with a "coming soon" state), Fees (rounds, packages, policies), Register (wizard), Merch shop, FAQ, Footer, plus Voucher and Payment states and an Admin area.
Nav (desktop): About, Venue, Conference, Fees, FAQ; Register button in the header; Merch lives in the footer and on Fees (confirm; the user asked for 5 nav items).
Open: where the existing backend lives. The repo contains no backend code (only design assets), so the API below is a proposal and must be reconciled once the backend location is known.

## 3. Information architecture and flow
Single-page scroll for Home with anchor links, plus routes: /about, /venue, /conference, /fees, /register, /merch, /faq. The hero Register leads to /register. Customer journey: land, understand the theme, see venue and dates, check fees and the open round, register (voucher, details, ID upload, payment proof), receive a confirmation email, later use the onsite app.

## 4. Page designs (each: desktop 1440 wide, mobile 390 wide)
- Hero: done (V1b). Ribbon silk background, star plus Lourena "Ilead" lockup, date, venue (no diacritics), one coral Register, a quiet "See the programme" link (to be renamed "See the conference").
- About: goals of ILEAD as 3 or 4 alternating text-and-photo blocks (belief, ownership, action; inner and outer journey; LEAD space). Large Lourena heading, one pull statement, delegate photo collage. No numbers.
- Venue: full-bleed drone photo, Khach Xa story, map and getting there (Hanoi transfer), rooms and dining, activity gallery (Soi Sunset, junk boat dining, tea, camping, cycling), fog scenery. Horizontal photo rail with parallax.
- Conference: day tabs (5 days), morning-afternoon-evening, track chips, "Next session" later; sessions from the art direction (mindset, leadership model, inner and outer journey, self-reflection, LEAD space, practice space). Empty state "Agenda coming soon" until content exists.
- Fees: round timeline (Early Bird 12/12; R1 and Group 3 16-20/12; R2 23-27/12; Extra 09-10/01), package cards (Full, Half, OCIP, IDG), what is included, policies as an accordion (late payment, cancellation, substitution, attending without fee), bank details shown only after registering.
- Register: wizard in 6 steps from REGISTRATION.md. Voucher field at the price summary: states valid, applied, exhausted (slots full), expired, invalid, used. Upload zone for ID photos and payment proof with preview, progress, error and remove. Dropdowns with search for LC/OE, function, role, expected role (Summer 26.27). Sticky summary (price, region, deadline). Success page with transfer content to copy.
- Merch: grid, product page, cart, order form, bank transfer instructions, status.
- FAQ: grouped accordions (registration, payment, venue, travel, rules), contact block (contacts by role; no personal phones until approved).
- Footer: Lourena lockup, nav, contact, social, AIESEC in Vietnam credit.
Photo treatment: duotone teal-ivory reveal on hover, circular lens crop, layered rotated polaroid stack, slow horizontal film rail; keep every effect subtle and performant; delegates photos show no quotes.

## 5. Design system (from the hero)
Colour: Deep Ocean #123F65 (text and dark sections), Teal #1686A3, Ivory #F8E8D2 (backgrounds), White, Gold #F2B544 (accents), Coral #E8754F (primary action and gradients under 30 percent; never full solid backgrounds, never over images). White on coral is about 3.3:1: coral buttons use 18.66px bold or larger text, or darken the coral to #C85A36 for small text.
Type: Lourena for display headings, Antique Book Cover for short emphasis (no Vietnamese glyphs, so English only), Montserrat for UI and body. Scale (desktop / mobile): H1 72/40, H2 48/32, H3 28/22, body 18/16, UI 14/14 bold caps for labels. Spacing on an 8 px grid, section padding 120/64.
Buttons: Primary coral, radius 999, height 56/48, text 18 bold. Secondary quiet text link underlined, 15. Header Register outlined ivory, height 40, never filled.
Components: accordion, tabs, timeline, price card, dropdown with search, file uploader, stepper, toast, form field with inline validation.
Accessibility: WCAG AA contrast, focus rings, 44 px targets, reduced-motion fallback, alt text on photos.

## 6. Technical plan
Frontend: Next.js (or Vite React) with TypeScript, Tailwind tokens from section 5, static pages with ISR, i18n not needed (English only). Hosting: Netlify or Firebase Hosting (IGNITE used both).
Backend (proposal, reconcile with the existing one): API with registrations, vouchers, uploads, payments, merch orders, admin. Data model: Registration, Voucher (code, type percent or fixed, package scope, slots, used, validFrom, validTo), Round, Package, Upload (private object storage, signed URLs), PaymentProof, MerchProduct, MerchOrder, EmailLog. Rules: server validates voucher slots atomically; one registration per email and per national ID; consent timestamps; ID photos private with retention policy; admin approval flow; confirmation email as proof of submission.
Security: auth for admin, rate limiting, file type and size checks (10 MB, up to 5), antivirus or type sniffing, PII encryption at rest, no personal phone numbers in public content.

## 7. Build phases
1. Design board complete (slides, desktop plus mobile) and hero_spec standard.
2. Frontend shell, design tokens, Home, About, Venue, Conference, Fees, FAQ, Footer.
3. Register wizard with voucher and uploads against the backend.
4. Merch, admin, emails, deploy, QA (a11y, performance, mobile).

## 8. Open items
Backend location; package list per round and IDG discount slots; Merch products and prices; venue photo permission; early bird slot count; which fee-policy dates are authoritative.

## Merch backend separation

Merch orders are stored separately from registrations and use `/api/merch/orders` with manual VietQR bank transfer. The backend API contract and migration details are in `backend/README.md`. Existing merch rows are copied without deleting the originals.
