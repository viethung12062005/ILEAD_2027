# ILEAD 2027 website research digest

Compiled 2026-12-07 from the materials the user listed. Facts only; decisions are marked.

## 1. Conference facts
- ILEAD 2027, national conference of AIESEC in Vietnam. 27-31 January 2027 (5 days, 4 nights). Venue: Khach Xa, Tam Chuc, Ha Nam (about Hanoi transfer included).
- Theme "Pave the Way", tagline "enable real changemakers"; art direction "The Silk Roads". Silk Road, caravan, threads. Belief to ownership to action. Transition from term 25.26 to 26.27, a few weeks before Tet.
- Delegate types: Delegate VN (full / half), OCIP, Group 3, IDG (international delegates).
- Keywords from IGNITE (Rise, 360, Flame the Change) are NOT to be reused.

## 2. Fees (source: ILEAD 2027 Delegation Fee Policies doc)
Rounds: Early Bird 12/12/2026; Round 1 and Group 3 16-20/12/2026; Round 2 25-29/12/2026; Extra Round 01-05/01/2027. Delegate pays OCP OCIP by 23h59 22/12 (EB, R1) or 29/12 (R2).
- Package prices (full, half, OCIP, per region): private pricing config, see `backend/README.md`.
- Half delegate: 2 days 2 nights, no T-shirt, one-way transport. First half: Hanoi to the venue on Day 1, return on Day 3 not included. Second half: venue back to Hanoi on Day 5, Hanoi to the venue on Day 3 not included. Price in the private pricing config.
- Full (also Early Bird, OCIP, Combo 3 per delegate) includes: T-shirt and Delegate Welcome Kit, meals and accommodation for 5 days 4 nights, Hanoi-venue-Hanoi transport, new friends and unforgettable memories. Not included: personal services, damages. The exact wording is in `backend/site-config.js` (halves) and `web/src/inclusions.ts`.
- IDG: fee, discount tiers and slots, payment window: private pricing config. Payment in VND by transfer, or cash on arrival (upload flight proof within 10 days).
- Late fees, cancellation tiers and cutoffs: private pricing config. Substitution possible after fee paid. Attending without paying is prohibited.
- Bank details and transfer content formats per package are in the Fee Policy doc (not reproduced here); the account is configured through env vars.
- Doc inconsistencies to confirm with OC F&L: cancellation dates written "2026" but mean 2027; half-delegate day labels say "January 29th, 2026".
- Contacts: OC F&L (fee), OC Delegation (experience). Do not publish personal phone numbers on the site without OC approval.

## 3. Reference sites
IGNITE 2026 (yourdreamconference.com): single page with anchors (overview, agenda, merch, fee policy, join). Sections: hero, promo, welcome, facilitators carousel, delegate types, venue, agenda by day, merch with cart, 6-step registration form (package, personal info with ID and photo upload, reflections, preferences, thank you), fee policy by round, footer with contact. Headings were images; no testimonials. Lesson: one page worked, but it was heavy and commercial; ILEAD should keep the single-page flow but be calmer.
IC 2026 Indonesia (ic2026indonesia.org): multi-page (Home, About, Store, Event). Home: hero, intro with cultural motif, stats row, events, "what they say", register, countdown, booklet CTA. About: about the host country (facts, where to go, visa, contact). Lesson: About = place and context, with a strong recurring illustrated motif and a gold frame treatment. Their home uses a stats row; the user said NO key numbers on ILEAD About.
Limitation: fetches were text only, so grid, type and motion were not observed. The user's Drive folder "IGNITE 2026 design reference" holds Web and App information, App guideline, web transition and IGNITE WEBSITE docs (ids in the handoff note).

## 4. Backend and product notes
- IGNITE site was built with AI tools, hosted on Netlify; app on Firebase Hosting (PWA, roles, notifications, QR, agenda, forms). ILEAD plans a landing site plus onsite PWA. "Some backend exists" in this repo: not yet inventoried (harness ask found no match; inspect the repo tree next).
- Registration: the Google Form (id 1cOgMsGxfFBUi0ufIlU4GhQIUzVAflmJjVSLY9w4bOYU) could not be read by the connector (unsupported mime type). Ask the user to export its questions, or open the form via the Forms preview.

## 5. Open questions for the user
1. Registration form question list and what must be uploaded (ID, photo, payment proof).
2. IDG final price and whether USD payment details can appear publicly.
3. Is the Early Bird (12/12/2026) still open at launch?
4. Agenda: is a day-by-day programme available? (sheet only has theme).
5. Facilitators and speakers: any names or photos?
6. Merch shop: in scope for ILEAD 2027?
7. Which date typos in the fee policy are authoritative?

## 6. Added 2026-12-07 (later)
- Art Direction deck (read): palette White, Burnt coral #E8754F, Golden yellow #F2B544, Deep Ocean #123F65, Vibrant teal #1686A3, Warm ivory #F8E8D2. Primary colours are for decoration, backgrounds and main text; secondary colour (coral) only for gradients under 30 percent of a background and body text; never in images or as full solid-colour backgrounds. Fonts: Primary Lourena for headings, Secondary Antique Book Cover for emphasis, Supporting Montserrat. Session-objectives slide lists: leadership delivery mindset, Leadership Development Model, inner and outer journey, self-reflection, LEAD Space / O2O, practice space. Repo has the art-direction images in design/art-direction/.
- Repo inventory (git ls-files): design assets only (art direction, fonts, board previews, tools). There is NO backend and no app code in this repo. "Some backend exists" must live elsewhere; ask the user where (repo, Firebase, sheet) before building the API.
- Tam Chuc Drive folders. Scenery folder 1bAni1Au3P4LYQtDDZqvI1daN3qCNxus5: about 100 drone and venue JPGs plus subfolders "2025", "Tu Lieu Tam Chuc", "Suong Mu" (fog). Activities folder 1nZ0ozJaYFgO81LjgaUg4B6kikAjpg4Wt (owner: the venue): Soi Sunset, tents and camping vehicles, customer events, wedding, conference and workshop rooms, dining on a junk boat, tea meditation, outdoor activities, camping, running race, cycling, afternoon tea, Tam Chuc scenery, Khach Xa Tam Chuc, boat images, restaurant services. These are the photo sources for Venue and Programme pages (venue-owned photos: confirm usage permission, see food-photo memory).
