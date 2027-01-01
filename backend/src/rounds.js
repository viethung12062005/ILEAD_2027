/* Admin-controlled registration rounds. The rule itself (which package is on sale at a given time) is in site-config.js
   (effectiveRounds, saleRound, packageOnSale, roundFor) so the server, the public config and the tests share ONE definition.
   This module adds the database side: the OC's per-round settings (registration_rounds), a few seconds of cache, the append-only change log
   (registration_round_log) and the admin read/write used by /api/admin/rounds.
   Fail safe: when the settings cannot be read (error, missing table) every round follows the defaults of site-config.js, never "everything open". */
import { SITE, packageById } from "./catalog.js";
import { HttpError } from "./registration-validation.js";
import { liveSql } from "./registration-live.js";
import { ms } from "./db.js";
import { roundOf } from "./trackingModel.js";

const MODES = ["auto", "open", "closed"];
const FIELDS = new Set(["mode", "from", "to", "packages", "note"]);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v) => {
  if (typeof v !== "string" || !DAY_RE.test(v)) return false;
  const t = Date.parse(v + "T00:00:00Z");
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v;
};
const iso = (v) => (v == null ? null : new Date(v).toISOString());

export function createRoundSettings({ db, site = SITE, ttlMs = 5000, failTtlMs = 1000, clock = () => Date.now(), logError = (m) => console.error(m) }) {
  let cache = null; // { at, ttl, map }
  const baseIds = site.packageDefs.map((d) => d.id); // the package bases an admin may put in a round for Vietnam (IDG has its own round)
  const byId = new Map(site.rounds.map((r) => [r.id, r]));
  /* The IDG round always sells exactly the IDG package: its status and dates can change, its package list cannot. */
  const fixedList = (id) => id === "idg";

  const parsePackages = (text) => {
    if (text == null) return null;
    try { const a = JSON.parse(text); return Array.isArray(a) ? a.filter((x) => typeof x === "string") : null; } catch { return null; }
  };
  const rowOverride = (r) => ({ mode: r.mode, from: r.date_from, to: r.date_to, packages: parsePackages(r.packages), updatedAt: iso(r.updated_at), updatedBy: r.updated_by });

  /* The OC's settings by round id, from a short cache. A failed read gives an empty map (the code defaults) and is retried after failTtlMs. */
  async function overrides() {
    const t = clock();
    if (cache && t - cache.at < cache.ttl) return cache.map;
    try {
      const rows = (await db.query(`SELECT round_id, mode, date_from, date_to, packages, updated_at, updated_by FROM registration_rounds`)).rows;
      const map = new Map();
      for (const r of rows) if (byId.has(r.round_id)) map.set(r.round_id, rowOverride(r));
      cache = { at: t, ttl: ttlMs, map };
    } catch (e) {
      logError(`[round_settings_read_failed] ${e?.message || e}`);
      cache = { at: t, ttl: failTtlMs, map: new Map() };
    }
    return cache.map;
  }
  const invalidate = () => { cache = null; };

  const effective = async (nowMs) => site.effectiveRounds(await overrides(), nowMs);

  /* ---------- admin ---------- */
  async function counts() {
    const rows = (await db.query(`SELECT package_id, round_id, ${ms("created_at")} AS created FROM registrations o WHERE ${liveSql("o")}`)).rows;
    const out = new Map(site.rounds.map((r) => [r.id, { total: 0, byPackage: {} }]));
    for (const o of rows) {
      const pkg = packageById(o.package_id);
      const rid = o.round_id && byId.has(o.round_id) ? o.round_id : roundOf(Number(o.created), o.package_id);
      const c = out.get(rid);
      if (!c) continue;
      const base = pkg ? pkg.base : "other";
      c.total += 1; c.byPackage[base] = (c.byPackage[base] || 0) + 1;
    }
    return out;
  }
  const packageNames = () => baseIds.map((id) => ({ id, name: site.packageDefs.find((d) => d.id === id).name }));

  const view = (r, c, registrationOpen) => ({
    id: r.id, name: r.name, editable: true, packagesEditable: !fixedList(r.id), mode: r.mode, from: r.from, to: r.to, label: r.label, packages: r.packages, state: r.state,
    onSale: registrationOpen && r.open ? r.packages : [], source: r.source, updatedAt: r.updatedAt, updatedBy: r.updatedBy, defaults: r.defaults,
    counts: c || { total: 0, byPackage: {} }
  });
  async function list(nowMs) {
    const [eff, c] = await Promise.all([(invalidate(), effective(nowMs)), counts()]);
    return { registrationOpen: !!site.registrationOpen, alwaysOpen: [...(site.openPackages || [])], packages: packageNames(), rounds: eff.map((r) => view(r, c.get(r.id), !!site.registrationOpen)) };
  }

  const snapshot = (r) => JSON.stringify({ mode: r.mode, from: r.from, to: r.to, packages: r.packages });
  const invalid = (fields) => new HttpError(400, "Please correct the highlighted fields.", "validation_failed", fields);
  const notFound = () => new HttpError(404, "Unknown round.", "not_found");

  /* Validates a PUT body into { mode, from, to, packages } where from, to and packages are null when they equal the default. */
  function clean(round, body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid({ body: "Send a JSON object." });
    const fields = {};
    for (const k of Object.keys(body)) if (!FIELDS.has(k)) fields[k] = "Unknown field.";
    if (!MODES.includes(body.mode)) fields.mode = "Choose auto, open or closed.";
    for (const k of ["from", "to"]) if (body[k] != null && !isDay(body[k])) fields[k] = "Use a real date as YYYY-MM-DD.";
    let packages = null;
    if (body.packages != null && fixedList(round.id)) {
      if (!Array.isArray(body.packages) || body.packages.join() !== round.bases.join()) fields.packages = "This round sells only the international delegate package. To stop sales, close the round.";
    } else if (body.packages != null) {
      if (!Array.isArray(body.packages) || body.packages.length > baseIds.length) fields.packages = "Send a list of package ids.";
      else if (body.packages.some((p) => typeof p !== "string" || !baseIds.includes(p))) fields.packages = `Unknown package. Use: ${baseIds.join(", ")}.`;
      else if (new Set(body.packages).size !== body.packages.length) fields.packages = "A package is listed twice.";
      else packages = baseIds.filter((p) => body.packages.includes(p)); // fixed order
    }
    if (body.note != null && (typeof body.note !== "string" || body.note.length > 300)) fields.note = "At most 300 characters.";
    const from = body.from || round.from, to = body.to || round.to;
    if (!fields.from && !fields.to && from > to) fields.to = "The end date must not be before the start date.";
    if (Object.keys(fields).length) throw invalid(fields);
    const defaults = (round.bases || []).slice();
    const same = packages && packages.length === defaults.length && packages.every((p, i) => p === defaults[i]);
    return { mode: body.mode, from: from === round.from ? null : from, to: to === round.to ? null : to, packages: same ? null : packages, note: body.note ? body.note.trim() || null : null };
  }

  const by80 = (by) => String(by || "admin").slice(0, 80);
  async function save(id, body, by, nowMs) {
    const round = byId.get(id);
    if (!round) throw notFound();
    const v = clean(round, body);
    await db.tx(async (q) => {
      const before = (await q.query("SELECT round_id, mode, date_from, date_to, packages, updated_at, updated_by FROM registration_rounds WHERE round_id=$1 FOR UPDATE", [id])).rows[0];
      const oldEff = site.effectiveRounds(before ? new Map([[id, rowOverride(before)]]) : null, nowMs).find((r) => r.id === id);
      const unchanged = v.mode === "auto" && v.from == null && v.to == null && v.packages == null;
      if (unchanged) await q.query("DELETE FROM registration_rounds WHERE round_id=$1", [id]);
      else {
        await q.query(
          `INSERT INTO registration_rounds (round_id, mode, date_from, date_to, packages, updated_at, updated_by) VALUES ($1,$2,$3,$4,$5,now(),$6)
           ON CONFLICT (round_id) DO UPDATE SET mode=EXCLUDED.mode, date_from=EXCLUDED.date_from, date_to=EXCLUDED.date_to, packages=EXCLUDED.packages, updated_at=now(), updated_by=EXCLUDED.updated_by`,
          [id, v.mode, v.from, v.to, v.packages ? JSON.stringify(v.packages) : null, by80(by)]);
      }
      const newEff = site.effectiveRounds(unchanged ? null : new Map([[id, { mode: v.mode, from: v.from, to: v.to, packages: v.packages }]]), nowMs).find((r) => r.id === id);
      await q.query("INSERT INTO registration_round_log (round_id, by_user, action, old_value, new_value, note) VALUES ($1,$2,'update',$3,$4,$5)", [id, by80(by), snapshot(oldEff), snapshot(newEff), v.note]);
    });
    invalidate();
    return one(id, nowMs);
  }
  async function reset(id, by, nowMs) {
    const round = byId.get(id);
    if (!round) throw notFound();
    await db.tx(async (q) => {
      const before = (await q.query("SELECT round_id, mode, date_from, date_to, packages, updated_at, updated_by FROM registration_rounds WHERE round_id=$1 FOR UPDATE", [id])).rows[0];
      if (!before) return; // already on the defaults: nothing to log
      const oldEff = site.effectiveRounds(new Map([[id, rowOverride(before)]]), nowMs).find((r) => r.id === id);
      const newEff = site.effectiveRounds(null, nowMs).find((r) => r.id === id);
      await q.query("DELETE FROM registration_rounds WHERE round_id=$1", [id]);
      await q.query("INSERT INTO registration_round_log (round_id, by_user, action, old_value, new_value) VALUES ($1,$2,'reset',$3,$4)", [id, by80(by), snapshot(oldEff), snapshot(newEff)]);
    });
    invalidate();
    return one(id, nowMs);
  }
  async function one(id, nowMs) {
    return (await list(nowMs)).rounds.find((r) => r.id === id);
  }
  async function log(limit = 100) {
    const n = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const rows = (await db.query("SELECT id, round_id, at, by_user, action, old_value, new_value, note FROM registration_round_log ORDER BY at DESC, id DESC LIMIT $1", [n])).rows;
    const parse = (t) => { try { return JSON.parse(t); } catch { return null; } };
    return rows.map((r) => ({ id: Number(r.id), roundId: r.round_id, roundName: byId.get(r.round_id)?.name || r.round_id, at: iso(r.at), by: r.by_user, action: r.action, old: parse(r.old_value), new: parse(r.new_value), note: r.note || null }));
  }

  return { overrides, invalidate, effective, list, save, reset, log };
}
