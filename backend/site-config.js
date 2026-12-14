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
  usdVndRate: 25000,

  /* Domestic VietQR payment (account of the LC Host; fee policy, Delegate VN tab). Confirmed automatically by the payment webhook.
     Shown only on the payment step. The QR carries the exact order amount (VND, VAT inclusive) and the transfer content.
     The transfer content follows the fee policy formats (see "transfer" below). The order code (ILD + 8 characters) is shown
     next to it and is the first matching key of the webhook; the payment is otherwise matched by amount plus normalized content. */
  /* Only the public parts live here. The account number and account name are secrets of the deployment: the backend reads them from
     BANK_ACCOUNT_NO and BANK_ACCOUNT_NAME (BANK_CODE may override bankCode). See backend/.env.example. */
  bank: { bankCode: "TCB", template: "qr_only" },

  /* Local committees offered by the registration form's "LC / OE" field (web/src/Pages.tsx). The admin voucher API only accepts these names in a voucher's entities. */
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
    /* Payment methods offered to IDG. IDG pays only by bank transfer in VND: there is no card (Stripe) path. */
    methods: { bank: true, card: false },
    account: { beneficiary: "", bank: PI.accountBank || "", accountNo: "", reference: "" },
    /* Pending IDG orders wait for manual confirmation this many days after the confirmation e-mail. */
    bankHoldDays: PI.bankHoldDays != null ? PI.bankHoldDays : 7,
    /* IDG Early Bird: the first `slots` IDG registrations pay `feeVnd` (below the normal fee) instead of idg.feeVnd. No deadline. All three
       values come from PRIVATE.idg.earlyBird; without a valid entry this is null and the feature is off. transferLabel is the tag used in
       the transfer content of an Early Bird order. Later tiers can be added as sibling keys next to earlyBird. */
    earlyBird: (function () {
      const e = PI.earlyBird;
      if (!e || typeof e !== "object") return null;
      const base = PI.feeVnd != null ? PI.feeVnd : 1000000;
      if (!Number.isSafeInteger(e.slots) || e.slots < 1 || e.slots > 100) return null;
      if (!Number.isSafeInteger(e.feeVnd) || e.feeVnd < 1 || e.feeVnd >= base) return null;
      return { slots: e.slots, feeVnd: e.feeVnd, transferLabel: String(e.transferLabel || "DISC25").slice(0, 40) };
    })()
  },

  /* Fee deadlines for delegates in Vietnam (Delegation Fee Policy), from PRIVATE.vn.feeDeadlines. Shown on the information-only payment step
     of the Vietnam form. deadline is the last moment to pay, Vietnam time. A round without an entry shows no date. lateFineVnd is the
     policy fine per delegate. */
  feeDeadlines: PV.feeDeadlines || { rounds: [], lateFineVnd: 0 },
  /* Link to the Delegation Fee Policy for delegates in Vietnam (PRIVATE.vn.feePolicyUrl). Sent only to the Vietnam audience. */
  feePolicyUrlVn: PV.feePolicyUrl || "",

  /* Suggestions for the OC admin page (late fines and cancellations are recorded BY HAND, nothing is charged or refunded automatically).
     Values come from the private config (PRIVATE.vn.lateFine, PRIVATE.*.cancellation, PRIVATE.cancellationKeepPercent). The OC can
     override every amount. Times are Vietnam time. Tiers: free until the end of the day after the round's last registration day
     (round.to + 1 day, computed per order); then keepPercent of the paid amount is kept as a fee; after the cutoff 100 percent is kept. */
  adjustments: {
    lateFine: { vn: PV.lateFine || { baseVnd: 100000, merchVnd: 10000 } },
    cancellation: {
      keepPercent: PRIVATE.cancellationKeepPercent != null ? PRIVATE.cancellationKeepPercent : 50,
      cutoff: {
        vn: (PV.cancellation || {}).cutoff || "2027-01-01T00:00:00+07:00",
        idg: (PI.cancellation || {}).cutoff || "2027-01-01T00:00:00+07:00"
      }
    }
  },

  /* Registration calendar (Vietnam delegates). Dates are inclusive, Vietnam time (fee policy, slide 1).
     Which packages each round offers is set per package below (packageDefs[].rounds); the "packages" list of every round
     is generated at the bottom of this file. */
  rounds: [
    { id: "earlybird", name: "Early Bird",  from: "2026-12-12", to: "2026-12-12", label: "12 December 2026" },
    { id: "round1",    name: "Round 1",     from: "2026-12-16", to: "2026-12-20", label: "16 to 20 December 2026" },
    { id: "idg",       name: "IDG window",  from: "2026-12-12", to: "2026-12-31", label: "12 to 31 December 2026" },
    { id: "round2",    name: "Round 2",     from: "2026-12-23", to: "2026-12-27", label: "23 to 27 December 2026" },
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
    expectedTerm: "Summer 26.27",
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

  sizes: ["S", "M", "L", "XL", "2XL"],
  products: [
    { id: "tshirt",   name: "Standard T-shirt", price: 150000, type: "sizes",  blurb: "Official conference tee." },
    { id: "premium",  name: "Premium T-shirt",  price: 210000, type: "sizes",  blurb: "Heavier cotton, embroidered logo." },
    { id: "keychain", name: "Keychain",         price: 35000,  type: "simple", blurb: "Acrylic keychain." },
    { id: "sticker",  name: "Sticker pack",     price: 25000,  type: "simple", blurb: "Six waterproof stickers." }
  ],

  /* Vietnam delegate packages, VAT inclusive, in VND. The prices come from PRIVATE.vn.prices (placeholders in PRICES above).
     To add or change a package edit only this list:
       id            unique id; the generated ids are "<id>" (north) and "<id>-south" (stable, the API uses them)
       name, note    shown in the register page and on the fees page
       prices        { north, south } or { all } for one price everywhere (taken from PRICES, i.e. the private config)
       rounds        ids of the rounds above in which the package is on sale (or use window: { from, to })
       needsVoucher  true = can only be bought with a voucher code that applies to it (see "vouchers"). Early Bird and OCIP no longer use it:
                     anyone can request them and the OC confirms eligibility while reviewing the form. A code is always optional.
       rounds        which rounds list the package in the calendar. Open or closed is decided only by openPackages above
       halfChoice    true = the order must carry half: "half1" or "half2" (see "halves")
       groupSize     n = the package is for a group of n people registering together (group code or n names)
       tshirt        false = no T-shirt, so the size question is skipped
       standalone    true = its own flow, not tied to a delegate pass (Award Night)
       priceConfirmed false = the fee policy does not state this price; placeholder to confirm with the organising committee
     The international delegate package ("idg") is priced in VND from idg.feeVnd and is kept separate from this list. */
  /* WHICH PACKAGES CAN BE REGISTERED RIGHT NOW. The only switch for opening or closing a package: edit this list by hand.
     Ids: full, half, early, ocip, group3, night, idg. A package that is not listed is shown as "closed in this round" and the
     server refuses its orders and quotes (error round_closed). No dates or round timers are involved. */
  openPackages: ["early", "ocip", "idg"],
  packageDefs: [
    { id: "full",   name: "Full Delegate",  group: "full",   prices: PRICES.full, tshirt: true,
      rounds: ["round1", "round2", "extra"],
      note: "T-shirt and welcome kit, meals and accommodation for 5 days 4 nights, Hanoi to venue transport" },
    { id: "half",   name: "Half Delegate",  group: "half",   prices: PRICES.half, tshirt: false, halfChoice: true,
      rounds: ["round1", "round2", "extra"],
      note: "Welcome kit, 2 days 2 nights, one-way Hanoi transport. No T-shirt" },
    { id: "early",  name: "Early Bird",     group: "early",  prices: PRICES.early, tshirt: true,
      rounds: ["earlybird"],
      note: "Full delegate programme at the early bird price" },
    { id: "ocip",   name: "OCIP",           group: "ocip",   prices: PRICES.ocip, tshirt: true,
      rounds: ["earlybird", "round1"],
      note: "Full delegate programme for OCIP members" },
    { id: "group3", name: "Group of 3",     group: "group3", prices: PRICES.group3, tshirt: true, groupSize: 3,
      rounds: ["round1"],
      note: "Full delegate programme for three delegates registering together" },
    { id: "night",  name: "Award Night",    group: "night",  prices: PRICES.night, tshirt: false, standalone: true,
      rounds: ["round1", "round2", "extra"],
      note: "The award night only. Registered on its own, no delegate pass needed" }
  ],
  packages: [],

  /* Half Delegate: the delegate picks one half when registering (order field "half"). Fee policy, slide 5. */
  halves: [
    { id: "half1", name: "First half",  from: "2027-01-27", to: "2027-01-29", nights: 2,
      dates: "27 to 29 January 2027 (Day 1 to Day 3)",
      transport: "Hanoi to the venue on Day 1 (27 January). Return to Hanoi on Day 3 (29 January) is not included." },
    { id: "half2", name: "Second half", from: "2027-01-29", to: "2027-01-31", nights: 2,
      dates: "29 to 31 January 2027 (Day 3 to Day 5)",
      transport: "Venue back to Hanoi on Day 5 (31 January). Hanoi to the venue on Day 3 (29 January) is not included." }
  ],

  /* Vouchers, applied at registration (field "voucherCode"). The server recomputes the price; the browser never decides it.
     This list is only a SEED: at start, codes that do not exist in the database are inserted. A row that exists is never overwritten
     (the admin API edits win, the used count is kept). Manage vouchers through /api/admin/vouchers.
       code          upper case, matched ignoring case and spaces
       type          "unlock"  = lets the buyer take a package that needs a voucher, at the package price
                     "percent" = percent off the package price (field percent)
                     "price"   = fixed price instead of the package price (field price: { north, south } or { all })
                      "amount"  = fixed amount off the package price, whole VND (field amountOff, below the lowest package price)
       appliesTo     package base ids (no "-south" suffix)
       delegateTypes "vn" and/or "idg"
       regions       null or ["north","south"]: regions the voucher is valid for
       quota         maximum number of uses, null = unlimited. A slot is held while an order is PENDING or PAID and
                     given back when the order expires or is cancelled
       entities      optional list of local committees (LC), written exactly as the registration form's "entity" field.
                     Absent or null = any entity. When set, only a registration whose entity is listed can use the voucher
                     (409 voucher_wrong_entity otherwise), so one LC cannot use another LC's code.
       validFrom, validUntil   inclusive dates, Vietnam time

     OCIP slots per LC: add one voucher per LC (own code, own quota, entities: ["<that LC>"]) next to the generic "OCIP" one.
     The owner fills in the real codes and numbers; none are set here. Example shape (do not enable as is):
       { code: "OCIP-<LC>", label: "OCIP <LC>", type: "unlock", appliesTo: ["ocip"], delegateTypes: ["vn"], regions: null,
         entities: ["<LC name as in the form>"], quota: null, validFrom: "2026-12-12", validUntil: "2026-12-20" }
     Each such voucher uses the same atomic quota claim and release (cancel, expiry) as every other voucher. */
  vouchers: [
    { code: "OCIP",     label: "OCIP member",    type: "unlock",  appliesTo: ["ocip"],  delegateTypes: ["vn"],  regions: null, quota: null, validFrom: "2026-12-12", validUntil: "2026-12-20" },
    { code: "EARLYBIRD", label: "Early Bird",     type: "unlock",  appliesTo: ["early"], delegateTypes: ["vn"],  regions: null, quota: null, validFrom: "2026-12-12", validUntil: "2026-12-12" }
  ].concat(PI.vouchers || []), /* the IDG discount tiers (codes, percent, slot counts) live in PRIVATE.idg.vouchers */

  /* Transfer content (fee policy, "Noi dung chuyen khoan"). Placeholders: {prefix} {label} {name} {lc} {function} {nation} {region}.
     Missing parts are left out. Matching ignores case, accents and punctuation. The Award Night has no format in the policy:
     it uses the order code only. Both policy documents spell the IDG label "Standard IDG"; the older "Standard IDG Package" is still accepted when matching. */
  transfer: {
    prefix: "ILEAD 2027",
    vn: "{prefix} {label} {name} {lc} {function}",
    idg: "{prefix} {label} {name} {nation}",
    lateVn: "{prefix} Late {label} {name} {lc} {function}",
    refundVn: "{prefix} {label} Refund {name} {lc} {function}",
    refundIdg: "{prefix} {label} Refund {name} {nation} {lc}",
    labels: Object.assign({ early: "Early Bird", group3: "Group 3", ocip: "OCIP", full: "Full Delegate {region}", half: "Half Delegate {region}", idg: "Standard IDG" }, PI.transferLabels || {}),
    labelAliases: { idg: ["Standard IDG Package"] },
    regionNames: { north: "North", south: "South" },
    qrMaxLength: 50
  },

  includes: {
    full: ["T-shirt and welcome kit", "Meals and accommodation, 5 days 4 nights", "Hanoi to venue transport"],
    half: ["Welcome kit", "2 days 2 nights", "One-way Hanoi transport", "No T-shirt"],
    notIncluded: ["Personal services", "Damages"]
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
  });
  /* Ids of the rounds that are open at time `now` (ms). Ignores the registrationOpen switch. */
  S.openRoundIds = function (now) {
    return S.rounds.filter((r) => now >= day(r.from) && now <= day(r.to, true)).map((r) => r.id);
  };
  /* True when the package entry (from S.packages) is on sale at `now`. */
  S.packageOnSale = function (pkg, now) {
    /* One plain list decides what is open: S.openPackages. No dates, no rounds. */
    return (S.openPackages || []).indexOf(pkg.base) >= 0;
  };
  S.dayStart = function (d) { return day(d); };
  S.dayEnd = function (d) { return day(d, true); };
  /* Packages on sale at time `now` for a region ("north" or "south"). who = { voucher: bool, group: bool } filters by eligibility (who.ocip is an alias of who.voucher). */
  S.packagesAt = function (now, region, who) {
    who = who || {};
    return S.packageDefs.filter((def) => {
      const pkg = S.packages.find((p) => p.id === def.id || p.base === def.id);
      return (!S.registrationOpen ? false : S.packageOnSale(pkg, now)) && (!def.needsVoucher || who.voucher || who.ocip) && (!def.groupSize || who.group);
    }).map((def) => {
      const r = def.prices[region] != null ? region : "all";
      return S.packages.find((p) => p.id === (r === "south" ? def.id + "-south" : def.id));
    });
  };
})(window.SITE);
