import { SITE, packageById } from "./catalog.js";
import { normalizeContent } from "./transfer.js";
import { HttpError, GROUP_SIZE, bad, sanitizeRegistration } from "./registration-validation.js";
import { pkgCurrency, pkgMinor, priceMinorOf, toMajor, isIdgPkg, pkgAudience, assertAudience } from "./registration-helpers.js";

export function createPricing({ db, one, ruleNow, now }) {
  /* ---------- pricing: always computed on the server ---------- */
  /* ---------- rounds ---------- */
  function assertPackageOpen(pkg) {
    if (!SITE.registrationOpen) throw new HttpError(409, "Registration is closed.", "closed");
    const t = ruleNow();
    if (!SITE.packageOnSale(pkg, t)) {
      throw new HttpError(409, `${pkg.name} is not open for registration at the moment.`, "round_closed");
    }
  }
  function roundsStatus(audience) {
    const t = ruleNow(), open = SITE.registrationOpen ? SITE.openRoundIds(t) : [];
    const mine = (id) => { const p = packageById(id); return !audience || (p && pkgAudience(p) === audience); };
    return {
      serverTime: new Date(now()).toISOString(), rulesTime: new Date(t).toISOString(), registrationOpen: !!SITE.registrationOpen,
      rounds: SITE.rounds.map((r) => ({ id: r.id, name: r.name, from: r.from, to: r.to, label: r.label, open: open.includes(r.id), packages: audience ? (r.packages || []).filter(mine) : r.packages })).filter((r) => !audience || (r.packages || []).length),
      openPackages: SITE.packages.filter((p) => (!audience || pkgAudience(p) === audience) && SITE.registrationOpen && SITE.packageOnSale(p, t)).map((p) => p.id)
    };
  }

  async function checkGroup(cleanReg) {
    const members = cleanReg.group_members || [];
    const code = String(cleanReg.group_code || "").toUpperCase().replace(/\s+/g, "");
    if (members.length) {
      const distinct = new Set(members.map((m) => normalizeContent(m)));
      if (members.length !== 3 || distinct.size !== 3) throw new HttpError(400, "A Group of 3 needs exactly 3 different member names.", "group_invalid");
      return;
    }
    if (!code) throw new HttpError(400, "A Group of 3 needs a group code or the names of the 3 members.", "group_required");
    if (!/^[A-Z0-9]{4,20}$/.test(code)) throw new HttpError(400, "The group code must be 4 to 20 letters or digits.", "group_invalid");
    cleanReg.group_code = code;
    await assertGroupHasRoom(db, code); // early, cheap refusal; the binding check is repeated inside the registration transaction
  }
  async function assertGroupHasRoom(q, code) {
    const used = (await one(q,
      `SELECT COUNT(*)::int AS n FROM registration_forms r JOIN registrations o ON o.code=r.registration_code
       WHERE o.status <> 'EXPIRED' AND o.package_id LIKE 'group3%' AND (r.data_json::jsonb)->>'group_code' = $1`,
      [code])).n;
    if (used >= 3) throw new HttpError(409, "This group already has 3 members.", "group_full");
  }

  /* group = true: a Group of 3 registration (form v2). One registration for three people: the amount is three times the per-person price
     and the group code is made by the server. */
  async function priceRegistration(data, { group = false, early = false } = {}) {
    const pkg = packageById(data?.package);
    if (!pkg) throw bad("Choose a valid package.");
    assertPackageOpen(pkg);
    const groupRegistration = group && pkg.groupSize === GROUP_SIZE;
    if (pkg.standalone) {
      for (const k of ["tshirt_size", "half", "group_code", "group_members"]) delete data[k];
    }
    if (pkg.halfChoice) {
      if (!SITE.halves.some((h) => h.id === data.half)) throw new HttpError(400, "Choose the first half or the second half.", "half_required");
    } else delete data.half;
    if (groupRegistration) { delete data.group_code; delete data.group_members; }
    else if (pkg.groupSize) await checkGroup(data);
    else { delete data.group_code; delete data.group_members; }
    if (!groupRegistration) delete data.members;

    /* IDG Early Bird: `early` is decided by the caller (the registration claims a slot in its own transaction, the quote only looks). */
    const earlyBird = early && isIdgPkg(pkg) && SITE.idg.earlyBird ? SITE.idg.earlyBird : null;
    const amount = earlyBird ? earlyBird.feeVnd : priceMinorOf(pkg); // minor units
    const perPerson = amount, qty = groupRegistration ? GROUP_SIZE : 1;
    const line = { id: pkg.id, name: pkg.name, price: toMajor(perPerson, pkg), currency: pkgCurrency(pkg), qty };
    if (earlyBird) { line.earlyBird = true; line.basePrice = toMajor(priceMinorOf(pkg), pkg); }
    if (data.half) line.half = data.half;
    return { amount: perPerson * qty, perPerson, lines: [line], pkg, earlyBird: !!earlyBird, groupRegistration };
  }

  /* ---------- IDG Early Bird slots ----------
     The first SITE.idg.earlyBird.slots IDG registrations get the Early Bird price. A slot is a number 1..slots held in registrations.idg_early_slot
     (partial UNIQUE index, migration 023) and set back to NULL when the registration expires or is cancelled. Without the key in the private
     pricing config the feature is off: no price, field or slot changes anywhere. */
  const earlyBirdCfg = () => SITE.idg.earlyBird || null;
  async function earlyBirdLeft(q) {
    const eb = earlyBirdCfg();
    if (!eb) return null;
    const used = (await one(q, "SELECT COUNT(*)::int AS n FROM registrations WHERE idg_early_slot IS NOT NULL")).n;
    return Math.max(eb.slots - used, 0);
  }
  /* Takes the lowest free slot inside the registration's transaction (null when none is left). The per-feature advisory lock serialises
     claims, so two concurrent registrations never choose the same number; the unique index is the backstop. Released with the transaction. */
  async function claimEarlySlot(q) {
    const eb = earlyBirdCfg();
    if (!eb) return null;
    await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["ilead:idg-early-bird"]);
    const r = await one(q,
      `SELECT s FROM generate_series(1, $1::int) s WHERE s NOT IN (SELECT idg_early_slot FROM registrations WHERE idg_early_slot IS NOT NULL) ORDER BY s LIMIT 1`,
      [eb.slots]);
    return r ? Number(r.s) : null;
  }
  /* What the website may show for the IDG audience only. */
  async function idgEarlyBirdInfo() {
    const eb = earlyBirdCfg();
    if (!eb) return null;
    const remaining = await earlyBirdLeft(db);
    return { slots: eb.slots, remaining, amount: eb.feeVnd, baseAmount: SITE.idg.feeVnd, currency: "VND", active: remaining > 0 };
  }

  /* Public price quote: the same pricing code as createRegistration (priceRegistration), without creating anything or taking a slot.
     Send the registration the way a registration would carry it: { registration: { package, form: "v2", entity, half } }.
     For IDG the Early Bird price is quoted while a slot is left; nothing is claimed.
     A Group of 3 is priced as a group only with form "v2" (exactly like the registration). */
  async function quote(body, audience) {
    const reg = sanitizeRegistration(body?.registration);
    const p0 = packageById(reg.package);
    if (!p0) throw bad("Choose a valid package.");
    assertAudience(p0, audience);
    const group = reg.form === "v2" && p0.groupSize === GROUP_SIZE;
    delete reg.form;
    const left = isIdgPkg(p0) ? await earlyBirdLeft(db) : null;
    const r = await priceRegistration(reg, { group, early: left != null && left > 0 });
    const pkg = r.pkg, base = priceMinorOf(pkg), people = r.groupRegistration ? GROUP_SIZE : 1;
    return {
      package: pkg.id, name: pkg.name, currency: pkgCurrency(pkg), minorUnit: pkgMinor(pkg), people, group: r.groupRegistration,
      basePerPerson: toMajor(base, pkg), perPerson: toMajor(r.perPerson, pkg), discountPerPerson: toMajor(base - r.perPerson, pkg),
      amount: toMajor(r.amount, pkg), amountMinor: r.amount,
      ...(isIdgPkg(pkg) && SITE.idg.earlyBird ? { earlyBird: r.earlyBird, earlyBirdRemaining: left } : {}),
      lines: r.lines
    };
  }

  return { roundsStatus, assertGroupHasRoom, priceRegistration, earlyBirdCfg, earlyBirdLeft, claimEarlySlot, idgEarlyBirdInfo, quote };
}
