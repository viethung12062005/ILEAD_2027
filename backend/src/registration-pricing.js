import { SITE, packageById } from "./catalog.js";
import { normalizeContent } from "./transfer.js";
import { HttpError, GROUP_SIZE, bad, isSouthEntity, sanitizeRegistration } from "./registration-validation.js";
import { liveSql } from "./registration-live.js";
import { pkgCurrency, pkgMinor, priceMinorOf, toMajor, isIdgPkg, pkgAudience, assertAudience } from "./registration-helpers.js";

export function createPricing({ db, one, ruleNow, now, rounds }) {
  /* ---------- pricing: always computed on the server ---------- */
  /* ---------- rounds ---------- */
  /* Refuses a package that no open round puts on sale (error round_closed) and returns the round to store on the new registration.
     The rule is SITE.packageOnSale / SITE.roundFor over the OC's settings (rounds.js); when the settings cannot be read the defaults apply. */
  async function assertPackageOpen(pkg) {
    if (!SITE.registrationOpen) throw new HttpError(409, "Registration is closed.", "closed");
    const t = ruleNow(), ov = await rounds.overrides();
    if (!SITE.packageOnSale(pkg, t, ov)) {
      throw new HttpError(409, `${pkg.name} is not open for registration at the moment.`, "round_closed");
    }
    return SITE.roundFor(pkg, t, ov);
  }
  /* Public rounds: the effective dates and state, the packages each round sells (packages) and the ones on sale right now (onSale), plus the
     flat openPackages. Every field the first web build read (id, name, from, to, label, open, packages, openPackages) is still there. */
  async function roundsStatus(audience) {
    const t = ruleNow(), ov = await rounds.overrides(), reg = !!SITE.registrationOpen;
    const eff = SITE.effectiveRounds(ov, t);
    const mine = (p) => !audience || pkgAudience(p) === audience;
    const idsOf = (bases) => SITE.packages.filter((p) => mine(p) && bases.includes(p.base)).map((p) => p.id);
    return {
      serverTime: new Date(now()).toISOString(), rulesTime: new Date(t).toISOString(), registrationOpen: reg,
      rounds: eff.map((r) => {
        const open = reg && r.open, packages = idsOf(r.packages);
        return { id: r.id, name: r.name, from: r.from, to: r.to, label: r.label, open, state: r.state, packages, onSale: open ? packages : [], _any: idsOf(r.defaults.packages).length + packages.length };
      }).filter((r) => !audience || r._any > 0).map(({ _any, ...r }) => r),
      openPackages: SITE.packages.filter((p) => mine(p) && reg && SITE.packageOnSale(p, t, ov)).map((p) => p.id)
    };
  }

  async function checkGroup(cleanReg) {
    const members = cleanReg.group_members || [];
    const code = String(cleanReg.group_code || "").toUpperCase().replace(/\s+/g, "");
    if (members.length) {
      const distinct = new Set(members.map((m) => normalizeContent(m)));
      if (members.length !== 3 || distinct.size !== 3) throw new HttpError(400, "A Combo 3 needs exactly 3 different member names.", "group_invalid");
      return;
    }
    if (!code) throw new HttpError(400, "A Combo 3 needs a group code or the names of the 3 members.", "group_required");
    if (!/^[A-Z0-9]{4,20}$/.test(code)) throw new HttpError(400, "The group code must be 4 to 20 letters or digits.", "group_invalid");
    cleanReg.group_code = code;
    await assertGroupHasRoom(db, code); // early, cheap refusal; the binding check is repeated inside the registration transaction
  }
  async function assertGroupHasRoom(q, code) {
    const used = (await one(q,
      `SELECT COUNT(*)::int AS n FROM registration_forms r JOIN registrations o ON o.code=r.registration_code
       WHERE ${liveSql("o")} AND o.package_id LIKE 'group3%' AND (r.data_json::jsonb)->>'group_code' = $1`,
      [code])).n;
    if (used >= 3) throw new HttpError(409, "This Combo 3 already has 3 members.", "group_full");
  }

  /* group = true: a Group of 3 registration (form v2). One registration for three people: the amount is three times the per-person price
     and the group code is made by the server. */
  async function priceRegistration(data, { group = false } = {}) {
    const pkg = packageById(data?.package);
    if (!pkg) throw bad("Choose a valid package.");
    const roundId = await assertPackageOpen(pkg);
    const groupRegistration = group && pkg.groupSize === GROUP_SIZE;
    if (pkg.standalone) {
      for (const k of ["tshirt_size", "half", "group_code", "group_members"]) delete data[k];
    }
    /* A Vietnam package without a T-shirt stores no size (the IDG form always asks for one). */
    if (!pkg.tshirt && !isIdgPkg(pkg)) delete data.tshirt_size;
    if (pkg.halfChoice) {
      if (!SITE.halves.some((h) => h.id === data.half)) throw new HttpError(400, "Choose the first half or the second half.", "half_required");
    } else { delete data.half; delete data.half_transport; }
    if (groupRegistration) { delete data.group_code; delete data.group_members; }
    else if (pkg.groupSize) await checkGroup(data);
    else { delete data.group_code; delete data.group_members; }
    if (!groupRegistration) delete data.members;

    const memberPkgFor = (entity) => {
      if (!entity) return pkg;
      const base = pkg.base || pkg.id.replace(/-south$/, "");
      return packageById(isSouthEntity(entity) ? `${base}-south` : base) || pkg;
    };
    if (groupRegistration) {
      const memberPkgs = Array.isArray(data.members) && data.members.length === GROUP_SIZE - 1
        ? [memberPkgFor(data.entity), ...data.members.map((m) => memberPkgFor(m?.entity))]
        : Array.from({ length: GROUP_SIZE }, () => pkg);
      const memberAmounts = memberPkgs.map((p) => priceMinorOf(p));
      const totalAmount = memberAmounts.reduce((sum, a) => sum + a, 0);
      const lineMap = new Map();
      for (const p of memberPkgs) {
        const cur = lineMap.get(p.id);
        if (cur) cur.qty += 1;
        else lineMap.set(p.id, { id: p.id, name: p.name, price: toMajor(priceMinorOf(p), p), currency: pkgCurrency(p), qty: 1 });
      }
      return { amount: totalAmount, perPerson: memberAmounts[0], memberAmounts, lines: [...lineMap.values()], pkg, groupRegistration, roundId };
    }
    const amount = priceMinorOf(pkg); // minor units
    const perPerson = amount, qty = 1;
    const line = { id: pkg.id, name: pkg.name, price: toMajor(perPerson, pkg), currency: pkgCurrency(pkg), qty };
    if (data.half) line.half = data.half;
    return { amount: perPerson * qty, perPerson, lines: [line], pkg, groupRegistration, roundId };
  }

  /* ---------- IDG discount tiers (admin-granted) ----------
     Not public: nobody gets a discount by registering. The OC grants a tier by hand to an existing IDG registration (adminEditRegistration).
     Tiers: disc25 and disc15, each with its own fee, label and slot count (PRIVATE.idg.discounts). A slot is a number 1..slots held in
     registrations.idg_early_slot together with registrations.idg_discount_tier (unique per tier, migration 029) and set back to NULL when the
     registration expires or is cancelled. A row with a slot and no tier is the legacy single Early Bird = disc25.
     When PRIVATE.idg.discounts is absent the old PRIVATE.idg.earlyBird is the disc25 tier, so production keeps working before the private config
     is updated. Without any of them the feature is off: no price, field or slot changes anywhere. */
  const TIER_ORDER = ["disc25", "disc15"];
  const discountTiers = () => {
    if (SITE.idg.discounts) return SITE.idg.discounts;
    return SITE.idg.earlyBird ? { disc25: SITE.idg.earlyBird } : {};
  };
  const discountTier = (id) => discountTiers()[id] || null;
  const earlyBirdCfg = () => discountTier("disc25");
  const TIER_SLOT = "COALESCE(idg_discount_tier, 'disc25')";
  async function discountLeft(q, id) {
    const t = discountTier(id);
    if (!t) return null;
    const used = (await one(q, `SELECT COUNT(*)::int AS n FROM registrations WHERE idg_early_slot IS NOT NULL AND ${TIER_SLOT} = $1`, [id])).n;
    return Math.max(t.slots - used, 0);
  }
  const earlyBirdLeft = (q) => discountLeft(q, "disc25");
  /* Takes the lowest free slot of one tier inside the caller's transaction (null when none is left). One advisory lock serialises every claim
     and release of every tier, so two concurrent changes never choose the same number; the unique index is the backstop. Released with the transaction. */
  async function claimDiscountSlot(q, id) {
    const t = discountTier(id);
    if (!t) return null;
    await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["ilead:idg-early-bird"]);
    const r = await one(q,
      `SELECT s FROM generate_series(1, $1::int) s WHERE s NOT IN (SELECT idg_early_slot FROM registrations WHERE idg_early_slot IS NOT NULL AND ${TIER_SLOT} = $2) ORDER BY s LIMIT 1`,
      [t.slots, id]);
    return r ? Number(r.s) : null;
  }
  const claimEarlySlot = (q) => claimDiscountSlot(q, "disc25");
  /* Public price quote: the same pricing code as createRegistration (priceRegistration), without creating anything or taking a slot.
     Send the registration the way a registration would carry it: { registration: { package, form: "v2", entity, half } }.
     The IDG Early Bird price is never quoted here.
     A Group of 3 is priced as a group only with form "v2" (exactly like the registration). */
  async function quote(body, audience) {
    const reg = sanitizeRegistration(body?.registration);
    const p0 = packageById(reg.package);
    if (!p0) throw bad("Choose a valid package.");
    assertAudience(p0, audience);
    const group = reg.form === "v2" && p0.groupSize === GROUP_SIZE;
    delete reg.form;
    const r = await priceRegistration(reg, { group });
    const pkg = r.pkg, base = priceMinorOf(pkg), people = r.groupRegistration ? GROUP_SIZE : 1;
    return {
      package: pkg.id, name: pkg.name, currency: pkgCurrency(pkg), minorUnit: pkgMinor(pkg), people, group: r.groupRegistration,
      basePerPerson: toMajor(base, pkg), perPerson: toMajor(r.perPerson, pkg), discountPerPerson: toMajor(base - r.perPerson, pkg),
      amount: toMajor(r.amount, pkg), amountMinor: r.amount,
      ...(r.groupRegistration && r.memberAmounts ? { memberAmounts: r.memberAmounts.map((a) => toMajor(a, pkg)) } : {}),
      lines: r.lines
    };
  }

  return { roundsStatus, assertGroupHasRoom, priceRegistration, earlyBirdCfg, earlyBirdLeft, claimEarlySlot, discountTiers, discountLeft, claimDiscountSlot, TIER_ORDER, quote };
}
