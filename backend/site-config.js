/* Single place to configure the whole site. Everything shown on the pages is driven from here.
   The backend reads the same file (copied to backend/site-config.js): prices are never trusted from the browser.
   Keep it free of browser-only code at load time.
   Fonts: Montserrat (primary), Lourena (emphasis), Antique Book Cover (support, ASCII English only).

   PRIVATE VALUES: no real fee, discount, deadline or per-audience fee-policy sentence lives in this file. The backend loads the private
   pricing config (env PRIVATE_CONFIG_JSON, or the gitignored backend/private-config.json) and puts it in window.PRIVATE before this file
   runs. Without it the obviously fake placeholders below are used (development and tests only; production refuses to start).
   The structure is documented by backend/private-config.example.json. */
const PRIVATE = (typeof window !== "undefined" && window.PRIVATE) || {};
const PV = PRIVATE.vn || {}, PI = PRIVATE.idg || {};
/* A cutoff in Vietnam time for the page: { date: "5 January 2027", label: "22:00 on 5 January 2027" }. At the end of a day the label is the date alone. */
function cutoffLabel(cutoff) {
  const t = Date.parse(cutoff || "");
  if (!Number.isFinite(t)) return null;
  const vn = new Date(t + 7 * 3600 * 1000);
  const date = vn.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const time = vn.toISOString().slice(11, 16);
  return { date, label: time === "23:59" ? date : `${time} on ${date}` };
}
const FEE_TEXT = "Fee details are provided by the organising committee.";
/* Placeholder package prices (VND). Replaced by PRIVATE.vn.prices. */
const PRICES = Object.assign({
  full: { north: 1000000, south: 1000000 }, half: { north: 1000000, south: 1000000 }, early: { north: 1000000, south: 1000000 },
  ocip: { north: 1000000, south: 1000000 }, group3: { north: 1000000, south: 1000000 }, night: { all: 1000000 }
}, PV.prices || {});
window.SITE = {
  event: {
    name: "ILEAD 2027",
    title: "The Silk Roads, ILEAD 2027",
    subtitle: "The national conference of AIESEC in Vietnam",
    startsAt: "2027-01-27T08:00:00+07:00",
    endsAt: "2027-01-31T18:00:00+07:00",
    dates: "27 to 31 January 2027",
    nights: "5 days, 4 nights",
    venue: "Khach Xa, Tam Chuc",
    /* TO CONFIRM with the organising committee: real inboxes. These are placeholders. */
    contactEmail: "oc@example.org",
    contactFinance: "finance@example.org",
    contactDelegation: "delegation@example.org",
    instagram: "https://instagram.com/"
  },

  /* Backend API base URL. Empty on localhost falls back to http://localhost:8787; empty elsewhere = offline demo mode. */
  apiUrl: "",

  /* Backend switch for creating registration orders. The calendar below decides which round the site shows as open. */
  registrationOpen: true,
  /* A registration order waits for the OC review (PENDING) this many days before it is released like an unpaid order. */
  reviewHoldDays: 60,
  internationalFormUrl: "",
  /* Only used for a Vietnam package paid by card (charged in USD). International delegates (IDG) are priced in VND and never use it. */

  /* Domestic VietQR payment (account of the LC Host; fee policy, Delegate VN tab). Confirmed automatically by the payment webhook.
     Shown only on the payment step. The QR carries the exact order amount (VND, VAT inclusive) and the transfer content.
     The transfer content follows the fee policy formats (see "transfer" below). The order code (ILD + 8 characters) is shown
     next to it and is the first matching key of the webhook; the payment is otherwise matched by amount plus normalized content. */
  /* Only the public parts live here. The account number and account name are secrets of the deployment: the backend reads them from
     BANK_ACCOUNT_NO and BANK_ACCOUNT_NAME (BANK_CODE may override bankCode). See backend/.env.example. */
  bank: { bankCode: "TCB", template: "qr_only" },

  /* Local committees offered by the registration form's "LC / OE" field (web/src/Pages.tsx). */
  entities: ["Hanoi", "FHN", "NEU", "Danang", "HCMC", "FHCMC", "HCME", "HCMS", "Cantho", "International entity"],

  /* International delegates (IDG), paid in VND by bank transfer after the confirmation e-mail. Every value here is a placeholder: the fee,
     deadlines, late fine and hold days come from PRIVATE.idg. The account block is filled in by the finance team (empty in the repo).
     Never commit real account numbers here. While accountNo is empty, the delegate is told that the payment details arrive by e-mail. */
  idg: {
    feeVnd: PI.feeVnd != null ? PI.feeVnd : 1000000,
    /* Dollar price shown beside the VND amount on the IDG fee page; 0 hides it. */
    feeUsd: PI.feeUsd != null ? PI.feeUsd : 0,
    method: PI.method || "Paid in VND by bank transfer",
    registration: PI.registration || "See the registration window",
    deadline: PI.deadline || "To be announced",
    cancelFreeUntil: PI.cancelFreeUntil || "To be announced",
    noCancelAfter: PI.noCancelAfter || "To be announced",
    /* Late payment fine for IDG, in VND, and its approximate USD value. */
    lateFineVnd: PI.lateFineVnd != null ? PI.lateFineVnd : 100000,
    lateFineUsdApprox: PI.lateFineUsdApprox != null ? PI.lateFineUsdApprox : 0,
    account: { beneficiary: "", bank: PI.accountBank || "", accountNo: "", reference: "" },
    /* Pending IDG orders wait for manual confirmation this many days after the confirmation e-mail. */
    bankHoldDays: PI.bankHoldDays != null ? PI.bankHoldDays : 7,
    /* IDG Early Bird: not offered to the public. The OC grants `feeVnd` (below the normal fee) by hand on the admin page to at most `slots`
       international registrations. All three values come from PRIVATE.idg.earlyBird; without a valid entry this is null and the feature is off. transferLabel is the tag used in
       the transfer content of an Early Bird order. Later tiers can be added as sibling keys next to earlyBird. */
    earlyBird: (function () {
      const e = PI.earlyBird;
      if (!e || typeof e !== "object") return null;
      const base = PI.feeVnd != null ? PI.feeVnd : 1000000;
      if (!Number.isSafeInteger(e.slots) || e.slots < 1 || e.slots > 100) return null;
      if (!Number.isSafeInteger(e.feeVnd) || e.feeVnd < 1 || e.feeVnd >= base) return null;
      return { slots: e.slots, feeVnd: e.feeVnd, transferLabel: String(e.transferLabel || "DISC25").slice(0, 40) };
    })(),
    /* IDG discount tiers granted by the OC by hand (admin page only, never public): PRIVATE.idg.discounts = { disc25: {slots, feeVnd, transferLabel},
       disc15: {...} }. Each tier has its own slot counter. A tier without a valid entry is off. When the key is absent this is null and the
       single PRIVATE.idg.earlyBird above is used as the disc25 tier (see discountTiers in registration-pricing.js). */
    discounts: (function () {
      const d = PI.discounts;
      if (!d || typeof d !== "object") return null;
      const base = PI.feeVnd != null ? PI.feeVnd : 1000000;
      const out = {};
      for (const id of ["disc25", "disc15"]) {
        const e = d[id];
        if (!e || typeof e !== "object") continue;
        if (!Number.isSafeInteger(e.slots) || e.slots < 1 || e.slots > 100) continue;
        if (!Number.isSafeInteger(e.feeVnd) || e.feeVnd < 1 || e.feeVnd >= base) continue;
        out[id] = { slots: e.slots, feeVnd: e.feeVnd, transferLabel: String(e.transferLabel || id.toUpperCase()).slice(0, 40) };
      }
      return Object.keys(out).length ? out : null;
    })()
  },

  /* Fee deadlines for delegates in Vietnam (Delegation Fee Policy), from PRIVATE.vn.feeDeadlines. Shown on the information-only payment step
     of the Vietnam form. deadline is the last moment to pay, Vietnam time. A round without an entry shows no date. lateFineVnd is the
     policy fine per delegate. */
  feeDeadlines: PV.feeDeadlines || { rounds: [], lateFineVnd: 0 },
  /* Link to the Delegation Fee Policy for delegates in Vietnam (PRIVATE.vn.feePolicyUrl). Sent only to the Vietnam audience. */
  feePolicyUrlVn: PV.feePolicyUrl || "",
  /* Merchandise late fine per delegate (PRIVATE.vn.lateFine.merchVnd, the same value the admin suggestion uses). Shown on the public Fee Policy
     page only when the private config sets a positive whole number; 0 means "not configured" and the page omits the sentence. */
  lateFineMerchVndVn: PV.lateFine && Number.isSafeInteger(PV.lateFine.merchVnd) && PV.lateFine.merchVnd > 0 ? PV.lateFine.merchVnd : 0,
  /* Fine per violator for the Local Committee of someone who attends without a fee (PRIVATE.vn.violatorFineVnd). Same rule: 0 means "not configured". */
  violatorFineVndVn: Number.isSafeInteger(PV.violatorFineVnd) && PV.violatorFineVnd > 0 ? PV.violatorFineVnd : 0,
  /* Last moment to cancel or substitute, as the Fee Policy page prints it. null unless the private config sets the cutoff, so a placeholder date is never published. */
  cancelBy: { vn: cutoffLabel((PV.cancellation || {}).cutoff), idg: cutoffLabel((PI.cancellation || {}).cutoff) },
  /* OC contact list and OC phone number printed in the result mails (PRIVATE.vn.contactUrl, PRIVATE.vn.ocPhone). */
  contactUrlVn: PV.contactUrl || "",
  ocPhone: PV.ocPhone || "",
  /* Also printed in the mails, all from the private config and empty when not set: the official delegates group (PRIVATE.vn.delegateGroupUrl)
     and the folder for the newbies' HR Approval letters (PRIVATE.vn.hrLetterFolderUrl). */
  delegateGroupUrlVn: PV.delegateGroupUrl || "",
  /* The same mail goes to both audiences, each with its own group link: PRIVATE.idg.delegateGroupUrl for international delegates,
     falling back to the Vietnam link when it is not set (see resultMailVars in catalog.js). */
  delegateGroupUrlIdg: PI.delegateGroupUrl || "",
  hrLetterFolderUrlVn: PV.hrLetterFolderUrl || "",
  /* Sender name of the pass mail (PRIVATE.vn.ocRepresentative) and the folder where delegates upload their payment proof (PRIVATE.vn.paymentProofFolderUrl, https only). Both private, empty when not set. */
  ocRepresentative: PV.ocRepresentative || "",
  paymentProofFolderUrlVn: PV.paymentProofFolderUrl || "",

  /* Suggestions for the OC admin page (late fines and cancellations are recorded BY HAND, nothing is charged or refunded automatically).
     Values come from the private config (PRIVATE.vn.lateFine, PRIVATE.*.cancellation, PRIVATE.cancellationKeepPercent). The OC can
     override every amount. Times are Vietnam time. Tiers: free until the end of the day that is freeDays after the round's last registration
     day (international delegates: after the day they registered); then keepPercent of the paid amount is kept as a fee; after the cutoff 100 percent is kept. */
  adjustments: {
    lateFine: { vn: PV.lateFine || { baseVnd: 100000, merchVnd: 10000 } },
    cancellation: {
      freeDays: 5,
      keepPercent: PRIVATE.cancellationKeepPercent != null ? PRIVATE.cancellationKeepPercent : 50,
      cutoff: {
        vn: (PV.cancellation || {}).cutoff || "2027-01-20T23:59:59+07:00",
        idg: (PI.cancellation || {}).cutoff || "2027-01-03T23:59:59+07:00"
      }
    }
  },

  /* Registration calendar (Vietnam delegates). Dates are inclusive, Vietnam time (fee policy, slide 1).
     These dates and the package lists below are the DEFAULTS. The OC can open or close a round, move its dates and choose its packages
     from the admin app (Rounds), without a deploy; a change is stored in the database and wins over these defaults until it is reset.
     Which packages each round offers by default is set per package below (packageDefs[].rounds); the "packages" list of every round
     is generated at the bottom of this file. */
  rounds: [
    { id: "earlybird", name: "Early Bird",  from: "2026-12-12", to: "2026-12-12", label: "12 December 2026" },
    { id: "round1",    name: "Round 1",     from: "2026-12-18", to: "2026-12-22", label: "18 to 22 December 2026" },
    { id: "idg",       name: "IDG window",  from: "2026-12-12", to: "2027-01-10", label: "12 December 2026 to 10 January 2027" },
    { id: "round2",    name: "Round 2",     from: "2026-12-25", to: "2026-12-29", label: "25 to 29 December 2026" },
    { id: "round3",    name: "Round 3",     from: "2027-01-01", to: "2027-01-05", label: "1 to 5 January 2027" },
    { id: "extra",     name: "Extra Round", from: "2027-01-09", to: "2027-01-10", label: "9 to 10 January 2027" }
  ],
  /* Payment deadline lines for delegates in Vietnam, from PRIVATE.vn.paymentDeadlines. */
  paymentDeadlines: PV.paymentDeadlines || [],

  /* Free-gift promotion. Slots are enforced server-side; "slots" here is only the fallback display. */
  promo: {
    startsAt: "2026-12-05T19:00:00+07:00",
    endsAt: "2026-12-07T23:59:00+07:00",
    deals: [
      { id: "deal-spark", name: "The Premium Spark", price: 169000, slots: 5, gift: "Limited keychain" },
      { id: "deal-flame", name: "The Flame Deal",   price: 149000, slots: 5, gift: "Sticker pack" },
      { id: "deal-duo",   name: "The Duo",          price: 258000, slots: 5, gift: "Tote bag" }
    ]
  },

  /* Registration form option lists (design/REGISTRATION.md). Served by GET /api/registration/config; the website never hard-codes them.
     southEntities: local committees whose delegates pay the "south" package price (every other committee pays the north price). */
  registrationForm: {
    southEntities: ["Danang", "HCMC", "FHCMC", "HCME", "HCMS", "Cantho"],
    functions: ["YE", "iGV", "EwA", "ER", "F&L", "iGTa", "iGTe", "oGTa", "oGV", "TM", "LC/OE President"],
    roles: ["MC Team", "LC/OE President", "LC/OE Vice President", "Team Leader", "Team Member", "EST/AST", "Alumni", "Newbie (less than 3 months)"],
    expectedTerm: "Summer 27.28",
    expectedRoleExtra: ["Outgoing member"],
    genders: ["Male", "Female", "Other", "Prefer not to say"],
    rooms: ["Stay with my LC members", "Stay with other LC members", "No preference"],
    tshirtSizes: ["XS", "S", "M", "L", "XL", "2XL", "3XL"],
    maxTextLength: 2000,
    /* International delegate form (design/REGISTRATION.md, "IDG form"). The option lists mirror the IDG Google Form.
       TODO (owner): bookletUrl and feePolicyUrl are PLACEHOLDERS. Set the real links with the env vars IDG_BOOKLET_URL and IDG_FEE_POLICY_URL. */
    idg: {
      genders: ["Male", "Female", "Prefer not to say"],
      socialPlatforms: ["Facebook", "Instagram", "Whatsapp", "Other"],
      functions: ["YE", "iGV", "EwA", "ER", "F&L", "iGTa", "iGTe", "oGTa", "oGV", "TM", "LC/OE President", "Other"],
      roles: ["LCP", "LCVP", "Team Leader", "NST", "Senior", "Junior", "Newbie", "MC team", "Other"],
      newbieRole: "Newbie",
      commissions: ["iGV", "iGT", "YEwA", "ER", "F&L", "oGTa", "oGV", "TM", "President Commission"],
      tshirtSizes: ["XS", "S", "M", "L", "XL", "2XL", "3XL"],
      rooms: ["I prefer to stay with Vietnamese AIESEC-ers", "I prefer to stay with other International Delegates", "I don't have any preference"],
      /* TO CONFIRM with the organising committee: the city international delegates arrive in. */
      arrivalCity: "Hanoi",
      location: "Hanoi",
      /* Intro page of the IDG form. The info block (timeline, location, deadline) is built from event.dates, event.nights, idg.deadline and the values here. */
      intro: [
        "Warmest greetings from the Conference Organizing Committee of ILEAD 2027!",
        "ILEAD 2027 is the annual national conference of AIESEC in Vietnam, bringing together members and international delegates from different countries to connect, learn, and grow together. As one of the most anticipated conferences of the term, ILEAD serves as a platform for cultural exchange, leadership development, and meaningful collaboration, empowering delegates to prepare for the exciting journey ahead.",
        "We are truly delighted to welcome you as an International Delegate to this conference. Your participation will not only enrich the diversity of perspectives within ILEAD 2027 but also create valuable opportunities for cross-cultural learning and connection among AIESECers across Vietnam and beyond.",
        "We sincerely hope that ILEAD 2027 will be a memorable experience filled with inspiration, friendships, and impactful moments. Thank you for your interest, and we look forward to meeting you soon!"
      ],
      signoff: ["With warm regards,", "Conference Organizing Committee of ILEAD 2027"],
      bookletUrl: "https://example.com/ilead-2027-idg-booklet",
      feePolicyUrl: PI.feePolicyUrl || "https://example.com/ilead-2027-idg-fee-policy"
    }
  },

  sizes: ["S", "M", "L", "XL", "2XL", "3XL"],
  products: [
    { id: "tshirt",   name: "Standard T-shirt", price: 150000, type: "sizes" },
    { id: "jersey",          name: "Jersey",             price: 199000, type: "sizes", sizes: ["S", "M", "L", "XL", "2XL"], sizeExtra: { "2XL": 5000 }, image: "/merch/jersey.webp" },
    { id: "premium",  name: "Premium T-shirt",  price: 210000, type: "sizes", tag: "OUR PICK" },
    { id: "keychain",        name: "Clicker keychain",   price: 45000,  type: "simple", image: "/merch/keychain.webp", tag: "AIESECER'S CHOICE" },
    { id: "lanyard-premium", name: "Lanyard Premium",    price: 49000,  type: "simple", blurb: "Cardholder and lanyard set.", image: "/merch/lanyard.webp", tag: "CONFERENCE ESSENTIAL" },
    { id: "wristband",       name: "Wristband",          price: 25000,  type: "simple", image: "/merch/wristband.webp" },
    { id: "badge",           name: "Badge",              price: 15000,  type: "simple", image: "/merch/badge.webp" },
    { id: "sticker",         name: "Sticker set",        price: 18000,  type: "simple", image: "/merch/stickers.webp" },
    { id: "notepad",         name: "Notebook",           price: 45000,  type: "simple", image: "/merch/notebook.webp" }
  ],

  /* Vietnam delegate packages, VAT inclusive, in VND. The prices come from PRIVATE.vn.prices (placeholders in PRICES above).
     To add or change a package edit only this list:
       id            unique id; the generated ids are "<id>" (north) and "<id>-south" (stable, the API uses them)
       name, note    shown in the register page and on the fees page
       prices        { north, south } or { all } for one price everywhere (taken from PRICES, i.e. the private config)
       needsVoucher  true = can only be bought with a voucher code that applies to it (see "vouchers"). Early Bird and OCIP no longer use it:
                     anyone can request them and the OC confirms eligibility while reviewing the form. A code is always optional.
       rounds        the DEFAULT rounds in which the package is on sale. The admin app can change this per round (Rounds) without a deploy.
       halfChoice    true = the order must carry half: "half1" or "half2" (see "halves")
       groupSize     n = the package is for a group of n people registering together (group code or n names)
       tshirt        false = no T-shirt, so the size question is skipped
       standalone    true = its own flow, not tied to a delegate pass (Award Night)
       priceConfirmed false = the fee policy does not state this price; placeholder to confirm with the organising committee
     The international delegate package ("idg") is priced in VND from idg.feeVnd and is kept separate from this list. */
  /* WHICH PACKAGES CAN BE REGISTERED RIGHT NOW. Ids: full, half, early, ocip, group3, night, idg. A package that is not on sale is shown as
     "closed in this round" and the server refuses its registrations and quotes (error round_closed).
     openPackages: on sale all the time, whatever the rounds say (only IDG). Every other package is on sale when some round is open
     (by its dates, or switched on by the OC) and lists the package. The default list of each round is packageDefs[].rounds below.
     Do NOT edit a round by hand to open or close it: use the admin app (Rounds). Registrations already made are never affected.
     Combo 3 (group3) is listed only in Round 1, so it stays closed unless an admin adds it to a round in the admin app.
     OCIP (ocip) ended with Round 2: Round 3 and the Extra Round do not sell it.
     Award Night (night) is sold on its own from Round 3 on, not in Round 2. */
  openPackages: ["idg"],
  packageDefs: [
    { id: "full",   name: "Individual Package (Full Delegate)",  group: "full",   prices: PRICES.full, tshirt: true,
      rounds: ["round1", "round2", "round3", "extra"],
      note: "T-shirt and Welcome Kit, meals and accommodation for 5 days 4 nights, transportation from Hanoi to the venue and back" },
    { id: "half",   name: "Half Delegate",  group: "half",   prices: PRICES.half, tshirt: false, halfChoice: true,
      rounds: ["round2", "round3", "extra"],
      note: "Welcome Kit, meals and accommodation for 2 days 2 nights, one-way transportation between Hanoi and the venue. No T-shirt" },
    { id: "early",  name: "Early Bird",     group: "early",  prices: PRICES.early, tshirt: true,
      rounds: ["earlybird"],
      note: "Full delegate programme at the early bird price" },
    { id: "ocip",   name: "OCIP Discount Package", group: "ocip",   prices: PRICES.ocip, tshirt: true,
      rounds: ["earlybird", "round1", "round2"],
      note: "Full delegate programme for OCIP members" },
    { id: "group3", name: "Combo 3",        group: "group3", prices: PRICES.group3, tshirt: true, groupSize: 3,
      rounds: ["round1"],
      note: "Full delegate programme for three delegates registering together" },
    { id: "night",  name: "Award Night",    group: "night",  prices: PRICES.night, tshirt: false, standalone: true,
      rounds: ["round3", "extra"],
      note: "The award night, accommodation for Day 4 and breakfast for Day 5. Dinner for Day 4 is not included. Registered on its own, no delegate pass needed" }
  ],
  packages: [],

  /* Half Delegate: the delegate picks one half when registering (order field "half"). The included and notIncluded lines are the
     Domestic Delegation Fee Policy wording for that half; the result mails print them (mail_facts.js). The Fee page and the
     registration form keep the same wording in web/src/inclusions.ts. */
  halves: [
    { id: "half1", name: "First half",  from: "2027-01-27", to: "2027-01-29", nights: 2,
      dates: "27 to 29 January 2027 (Day 1 to Day 3)",
      included: [
        "Delegate Welcome Kit",
        "Meals & Accommodation for 2 days 2 nights during the conference on-site (lunch and dinner for day 1, three meals for day 2, breakfast and lunch for day 3)",
        "Transportation from Hanoi to the venue on Day 1",
        "New friends and unforgettable memories"
      ],
      notIncluded: [
        "ILEAD 2027 T-shirt",
        "Other personal services at the venue",
        "Transportation back from the venue to Hanoi on Day 3 (for First Half Delegates)",
        "Other damages in your room or at the venue"
      ] },
    { id: "half2", name: "Second half", from: "2027-01-29", to: "2027-01-31", nights: 2,
      dates: "29 to 31 January 2027 (Day 3 to Day 5)",
      included: [
        "Delegate Welcome Kit",
        "Meals & Accommodation for 2 days 2 nights during the conference on-site (dinner for day 3, three meals for day 4, breakfast and lunch for day 5)",
        "Transportation from the venue back to Hanoi on Day 5",
        "New friends and unforgettable memories"
      ],
      notIncluded: [
        "ILEAD 2027 T-shirt",
        "Other personal services at the venue",
        "Transportation from Hanoi to the venue on Day 3 (for Second Half Delegates)",
        "Other damages in your room or at the venue"
      ] }
  ],

  /* Transfer content (fee policy, "Noi dung chuyen khoan"). Placeholders: {prefix} {label} {name} {lc} {function} {nation}.
     Missing parts are left out. Matching ignores case, accents and punctuation. The Award Night is not in the policy and
     uses the same format with its own name. Both policy documents spell the IDG label "Standard IDG"; the older "Standard IDG Package" is still accepted when matching. */
  transfer: {
    prefix: "ILEAD 2027",
    vn: "{prefix} {label} {name} {lc} {function}",
    idg: "{prefix} {label} {name} {nation}",
    lateVn: "{prefix} Late {label} {name} {lc} {function}",
    refundVn: "{prefix} {label} Refund {name} {lc} {function}",
    refundIdg: "{prefix} {label} Refund {name} {nation} {lc}",
    merch: "{prefix} Merch {type} {name} {lc}",
    merchRefund: "{prefix} Merch Refund {name} {lc}",
    labels: Object.assign({ early: "Early Bird", group3: "Combo 3", ocip: "OCIP", full: "Full Delegate", half: "Half Delegate", night: "Award Night", idg: "Standard IDG" }, PI.transferLabels || {}),
    labelAliases: { idg: ["Standard IDG Package"] },
    regionNames: { north: "North", south: "South" },
    qrMaxLength: 50
  },

  regions: { north: "North", south: "Other regions (Ho Chi Minh City, Da Nang, Can Tho)" },

  /* Facts. No delegate or committee counts until the organising committee confirms them. */
  facts: [["5", "days and 4 nights"], ["27 to 31", "January 2027"], ["1", "venue: Khach Xa, Tam Chuc"]],

  about: [
    "ILEAD 2027 is the national conference of AIESEC in Vietnam. Young leaders from across the country gather for five days of learning, connection and planning.",
    "Delegates take part in keynote talks, skills sessions and commission spaces, then return to their local committees with a clear plan for the year ahead."
  ],

  /* Welcome to Vietnam. Short and concrete; the content owner checks each line before launch. */
  vietnam: {
    headline: "Welcome to Vietnam",
    intro: "Whether this is your first visit or your fiftieth trip home, ILEAD 2027 happens in a country that likes to feed its guests, dress up for a good evening and talk until late. Expect shared meals, a few new words in Vietnamese and hosts who are glad you came.",
    tiles: [
      { id: "culture", title: "Culture and the Silk Road story", text: "The theme of ILEAD 2027 follows old trade routes: people, cloth and ideas moving between places. On the lake at Tam Chuc, boats with orange sails are part of that story.", photo: ["scenery", "boats-calligraphy"] },
      { id: "food", title: "Food", text: "Pho, bun cha and iced milk coffee are the famous ones. Meals at the venue are shared. Tell the organising committee about dietary needs when you register.", photo: ["food", "pho"] },
      { id: "aodai", title: "Ao dai", text: "The ao dai is Vietnam's national dress. Many delegates wear one for the evening programme.", photo: ["voice", "ao-dai-night"] },
      { id: "people", title: "People", text: "Delegates come from every region of the network, and the local hosts are happy to answer questions.", photo: ["voice", "street-friends"] },
      { id: "hospitality", title: "Hospitality", text: "Learn two phrases: \"xin chao\" for hello and \"cam on\" for thank you. They will be returned with a smile.", photo: ["voice", "night-market"] }
    ],
    venue: { name: "Khach Xa, Tam Chuc", line: "Five days beside a lake ringed by limestone hills.", photos: ["lake-dawn", "dusk-tower", "main-hall-aerial"] }
  },

  venue: {
    name: "Khach Xa, Tam Chuc",
    blurb: "Tam Chuc is a lakeside complex of halls, towers and courtyards among limestone hills.",
    mapUrl: "",
    note: "The address, map and travel details are shared with registered delegates once the organising committee confirms them."
  },

  /* Draft programme: times and rooms are confirmed later. */
  agenda: [
    { day: "Day 1", date: "27 January", theme: "Arrive and connect", photo: "lake-dawn", items: [
      ["Arrival and check-in", "Collect your welcome kit and settle in."],
      ["Opening night", "A welcome from the organising committee and a first evening together."] ] },
    { day: "Day 2", date: "28 January", theme: "Lead with purpose", photo: "karst-dusk", items: [
      ["Keynote", "An opening talk on leadership in a changing world."],
      ["Commission space 1", "Small-group working sessions on the priorities of the year."],
      ["Networking night", "Meet peers from other committees in a relaxed setting."] ] },
    { day: "Day 3", date: "29 January", theme: "Learn and share", photo: "main-hall-aerial", items: [
      ["Track sessions", "Choose the track that fits your role and learn from practitioners."],
      ["Cultural night", "An evening of Vietnamese culture, food and performance."] ] },
    { day: "Day 4", date: "30 January", theme: "Plan together", photo: "pier-sunset", items: [
      ["Commission space 2", "Turn ideas into action plans for your local committee."],
      ["Award Night", "Recognise the achievements of the past year together."] ] },
    { day: "Day 5", date: "31 January", theme: "Close and go further", photo: "cloud-sea", items: [
      ["Closing session", "Reflect on what you learned and commit to your next step."],
      ["Travel home", "Safe journeys. Departure information is in your welcome kit."] ] }
  ],
  /* Public FAQ entries. Entries that name an amount, a deadline or a discount for ONE audience are in the private config. */
  faq: [
    ["Who can attend?", "Members of AIESEC in Vietnam and invited international delegates."],
    ["Which days does each package cover?", "The Full Delegate package covers all five days and four nights. The Half Delegate package covers two days and two nights: the first half is 27 to 29 January, the second half is 29 to 31 January."],
    ["How do I pay?", "The organising committee first reviews your registration form. If it passes, you receive an e-mail with a ready-made QR code for your exact order, and you pay using only that e-mail. No payment details are shown on the website."]
  ],
  /* Fee-related FAQ entries per audience (PRIVATE.vn.faq, PRIVATE.idg.faq). */
  faqByAudience: { vn: PV.faq || [], idg: PI.faq || [] },
  /* Fee and transfer policy sentences, keyed per audience (PRIVATE.vn.policy, PRIVATE.idg.policy). Each audience only ever sees its own. */
  policy: {
    prices: "All prices are in VND and include VAT.",
    vn: Object.assign({ late: [FEE_TEXT], cancellation: [FEE_TEXT], substitution: [FEE_TEXT], transfer: FEE_TEXT }, PV.policy || {}),
    idg: Object.assign({ late: [FEE_TEXT], cancellation: [FEE_TEXT], transfer: FEE_TEXT }, PI.policy || {})
  }
};

/* Derive the flat package list and the per-round package ids from packageDefs (the backend prices orders from S.packages by id). */
(function (S) {
  const day = (d, end) => Date.parse(d + (end ? "T23:59:59+07:00" : "T00:00:00+07:00"));
  S.packages = [];
  S.packageDefs.forEach((def) => {
    Object.keys(def.prices).forEach((region) => {
      S.packages.push({
        id: region === "south" ? def.id + "-south" : def.id, base: def.id, name: def.name, region: region, group: def.group,
        price: def.prices[region], currency: "VND", minorUnit: 1, priceMinor: def.prices[region], note: def.note, needsVoucher: !!def.needsVoucher, needsOcip: !!def.needsVoucher,
        halfChoice: !!def.halfChoice, standalone: !!def.standalone, groupSize: def.groupSize || 0, tshirt: def.tshirt !== false,
        priceConfirmed: def.priceConfirmed !== false, delegateType: "vn", rounds: def.rounds || [], window: def.window || null
      });
    });
  });
  S.packages.push({ id: "idg", base: "idg", name: "International delegate", region: "intl", group: "idg",
    price: S.idg.feeVnd, currency: "VND", minorUnit: 1, priceMinor: S.idg.feeVnd, note: "Pay with the QR code in your confirmation e-mail (VND)",
    needsVoucher: false, needsOcip: false, halfChoice: false, standalone: false, groupSize: 0, tshirt: false, priceConfirmed: true, delegateType: "idg", rounds: ["idg"], window: null });
  S.rounds.forEach((r) => {
    r.packages = S.packages.filter((p) => p.rounds.indexOf(r.id) >= 0).map((p) => p.id);
    /* Package base ids (no "-south" twins): the unit the admin app and the on-sale rule work with. */
    r.bases = [];
    S.packages.forEach((p) => { if (p.rounds.indexOf(r.id) >= 0 && r.bases.indexOf(p.base) < 0) r.bases.push(p.base); });
  });
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const parts = (d) => ({ y: +d.slice(0, 4), m: +d.slice(5, 7) - 1, d: +d.slice(8, 10) });
  /* "12 December 2026", "18 to 22 December 2026", "29 December 2026 to 3 January 2027" from two Vietnam-time days. */
  S.dayLabel = function (from, to) {
    const f = parts(from), t = parts(to), one = (p) => p.d + " " + MONTHS[p.m] + " " + p.y;
    if (from === to) return one(f);
    if (f.y === t.y && f.m === t.m) return f.d + " to " + one(t);
    return one(f) + " to " + one(t);
  };
  /* THE resolution rule (the server, the public config and the tests all call these). `overrides` holds the OC's changes keyed by round id
     (a Map or a plain object; a value is { mode, from, to, packages, updatedAt, updatedBy } where from, to and packages may be null =
     keep the default). With no overrides every round follows the defaults of this file.
     Effective round: mode "auto" (follow the dates), "open" (open now) or "closed"; the window and the package list are the override's, else the default.
     State: open (mode open, or auto and now is inside the window), closed (mode closed, or auto and the window is over), upcoming (auto, not started). */
  S.effectiveRounds = function (overrides, now) {
    const get = (id) => (!overrides ? undefined : typeof overrides.get === "function" ? overrides.get(id) : overrides[id]);
    return S.rounds.map((r) => {
      const o = get(r.id) || null;
      const mode = o && (o.mode === "open" || o.mode === "closed") ? o.mode : "auto";
      const from = (o && o.from) || r.from, to = (o && o.to) || r.to;
      const packages = o && Array.isArray(o.packages) ? o.packages.slice() : (r.bases || []).slice();
      const state = mode === "open" ? "open" : mode === "closed" ? "closed" : now < day(from) ? "upcoming" : now > day(to, true) ? "closed" : "open";
      return {
        id: r.id, name: r.name, mode, from, to, label: from === r.from && to === r.to ? r.label : S.dayLabel(from, to), packages, state, open: state === "open",
        source: o ? "override" : "default", updatedAt: (o && o.updatedAt) || null, updatedBy: (o && o.updatedBy) || null,
        defaults: { from: r.from, to: r.to, label: r.label, packages: (r.bases || []).slice() }
      };
    });
  };
  /* Ids of the rounds that are open at time `now` (ms). Ignores the registrationOpen switch. */
  S.openRoundIds = function (now, overrides) {
    return S.effectiveRounds(overrides, now).filter((r) => r.open).map((r) => r.id);
  };
  /* The round that makes package base `base` (e.g. "full") on sale at `now`, or null. A round the OC switched on ("open") wins over a round
     that is only open by its dates; otherwise the first round in the calendar order. */
  S.saleRound = function (base, now, overrides) {
    const hits = S.effectiveRounds(overrides, now).filter((r) => r.open && r.packages.indexOf(base) >= 0);
    const r = hits.find((x) => x.mode === "open") || hits[0];
    return r ? r.id : null;
  };
  /* True when the package entry (from S.packages) is on sale at `now`: on the always-open list, or listed by an open round. */
  S.packageOnSale = function (pkg, now, overrides) {
    if ((S.openPackages || []).indexOf(pkg.base) >= 0) return true;
    return S.saleRound(pkg.base, now, overrides) != null;
  };
  /* The round to store on a new registration of this package: the round that made it on sale; for an always-open package (IDG) its own round. */
  S.roundFor = function (pkg, now, overrides) {
    const id = S.saleRound(pkg.base, now, overrides);
    if (pkg.delegateType === "idg") return (pkg.rounds || [])[0] || id;
    return id || (S.openPackages.indexOf(pkg.base) >= 0 ? (pkg.rounds || [])[0] || null : null);
  };
  /* A fee deadline before the last day of its round belongs to an older calendar (the dates live in the private config): it is not used for
     that round, so nobody is shown a past deadline or counted as overdue on the day they register. */
  S.feeDeadlines = Object.assign({}, S.feeDeadlines, { rounds: (S.feeDeadlines.rounds || []).map((f) => Object.assign({}, f, {
    roundIds: (f.roundIds || []).filter((id) => { const r = S.rounds.find((x) => x.id === id); return !r || !(Date.parse(f.deadline) < day(r.to)); })
  })).filter((f) => f.roundIds.length) });
  S.dayStart = function (d) { return day(d); };
  S.dayEnd = function (d) { return day(d, true); };
  /* Packages on sale at time `now` for a region ("north" or "south"). who = { voucher: bool, group: bool } filters by eligibility (who.ocip is an alias of who.voucher). */
  S.packagesAt = function (now, region, who, overrides) {
    who = who || {};
    return S.packageDefs.filter((def) => {
      const pkg = S.packages.find((p) => p.id === def.id || p.base === def.id);
      return (!S.registrationOpen ? false : S.packageOnSale(pkg, now, overrides)) && (!def.needsVoucher || who.voucher || who.ocip) && (!def.groupSize || who.group);
    }).map((def) => {
      const r = def.prices[region] != null ? region : "all";
      return S.packages.find((p) => p.id === (r === "south" ? def.id + "-south" : def.id));
    });
  };
})(window.SITE);
