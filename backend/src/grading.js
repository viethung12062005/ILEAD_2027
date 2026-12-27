import { SITE } from "./catalog.js";
import { ts, ms } from "./db.js";
import { HttpError, bad } from "./registration-validation.js";
import { membersOf } from "./group-payments.js";

/* Who grades which registration (PIC), the SOP time limits, and the tick "joined the OD (Official Delegates) group".
   The automatic PIC is computed, never stored: a Vietnam registration goes to the grader of its LC (a Combo 3: the LC of the registrant), an
   IDG registration goes round `idgOrder` by the order the IDG forms came in. A row in registration_pics replaces it for one registration.
   The rules live in app_settings under grading_config; without a row nobody is a PIC yet: the names are entered in the admin
   ("SOP and grading") and stay out of this public repository. */
const KEY = "grading_config";
export const DEFAULT_GRADING = Object.freeze({
  graders: [],
  idgOrder: [],
  /* Both count from the moment the form was submitted. */
  gradeHours: 24,
  mailHours: 24
});
const HOUR = 3_600_000;
const NAME_MAX = 40, GRADERS_MAX = 20, HOURS_MAX = 240;
const cleanName = (v) => (typeof v === "string" ? v.normalize("NFC").replace(/\s+/g, " ").trim() : "");

export async function gradingConfig(db) {
  const value = (await db.query("SELECT value FROM app_settings WHERE key=$1", [KEY])).rows[0]?.value;
  return value ? { ...DEFAULT_GRADING, ...JSON.parse(value) } : DEFAULT_GRADING;
}

/* Place of every IDG registration in the queue, in the order of the grading sheet. Closed ones keep their place, so nobody else moves. */
async function idgRanks(db) {
  const rows = (await db.query("SELECT code, row_number() OVER (ORDER BY created_at, code) - 1 AS n FROM registrations WHERE package_id = 'idg'")).rows;
  return new Map(rows.map((r) => [r.code, Number(r.n)]));
}

export function autoPic(config, { idg, entity, rank }) {
  if (idg) return rank == null || !config.idgOrder.length ? null : config.idgOrder[rank % config.idgOrder.length];
  return config.graders.find((g) => g.entities.includes(entity))?.name || null;
}

/* One read for a whole list: picOf(row) -> { pic, picAuto, gradeDueAt, mailDueAt }, odOf(code) -> [{ position, at, by }].
   A row is { code, idg, entity, created } with created in milliseconds. */
export async function loadGrading(db) {
  const [config, ranks, picks, joined] = await Promise.all([
    gradingConfig(db), idgRanks(db),
    db.query("SELECT registration_code AS code, pic FROM registration_pics"),
    db.query(`SELECT registration_code AS code, position, ${ms("joined_at")} AS at, by_user FROM registration_od_group ORDER BY registration_code, position`)
  ]);
  const manual = new Map(picks.rows.map((r) => [r.code, r.pic]));
  const od = new Map();
  for (const r of joined.rows) od.set(r.code, [...(od.get(r.code) || []), { position: r.position, at: new Date(Number(r.at)).toISOString(), by: r.by_user }]);
  return {
    config,
    odOf: (code) => od.get(code) || [],
    picOf({ code, idg, entity, created }) {
      const auto = autoPic(config, { idg, entity, rank: ranks.get(code) });
      const from = (hours) => new Date(Number(created) + hours * HOUR).toISOString();
      return { pic: manual.get(code) || auto, picAuto: auto, picManual: manual.has(code), gradeDueAt: from(config.gradeHours), mailDueAt: from(config.mailHours) };
    }
  };
}

const invalid = (fields) => new HttpError(400, "Please correct the highlighted fields.", "validation_failed", fields);
function cleanConfig(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid({ body: "Send a JSON object." });
  const fields = {};
  for (const k of Object.keys(body)) if (!Object.hasOwn(DEFAULT_GRADING, k)) fields[k] = "Unknown field.";
  const known = SITE.entities || [];
  const graders = [];
  if (!Array.isArray(body.graders) || body.graders.length > GRADERS_MAX) fields.graders = `Send at most ${GRADERS_MAX} graders.`;
  else {
    const names = new Set(), taken = new Set();
    for (const g of body.graders) {
      const name = cleanName(g?.name), entities = Array.isArray(g?.entities) ? g.entities : null;
      if (!name || name.length > NAME_MAX) { fields.graders = `Every grader needs a name of at most ${NAME_MAX} characters.`; break; }
      if (names.has(name.toLowerCase())) { fields.graders = `${name} is listed twice.`; break; }
      if (!entities || entities.some((e) => !known.includes(e))) { fields.graders = `Unknown LC for ${name}. Use: ${known.join(", ")}.`; break; }
      const twice = entities.find((e) => taken.has(e));
      if (twice || new Set(entities).size !== entities.length) { fields.graders = `${twice || "An LC"} is given to more than one grader.`; break; }
      names.add(name.toLowerCase());
      for (const e of entities) taken.add(e);
      graders.push({ name, entities: known.filter((e) => entities.includes(e)) });
    }
  }
  const idgOrder = Array.isArray(body.idgOrder) ? body.idgOrder.map(cleanName) : null;
  if (!idgOrder) fields.idgOrder = "Send a list of grader names.";
  else if (new Set(idgOrder).size !== idgOrder.length) fields.idgOrder = "A grader is listed twice.";
  else if (!fields.graders && idgOrder.some((n) => !graders.some((g) => g.name === n))) fields.idgOrder = "Every name must be one of the graders.";
  for (const k of ["gradeHours", "mailHours"]) if (!Number.isInteger(body[k]) || body[k] < 1 || body[k] > HOURS_MAX) fields[k] = `Enter a whole number from 1 to ${HOURS_MAX}.`;
  if (Object.keys(fields).length) throw invalid(fields);
  return { graders, idgOrder, gradeHours: body.gradeHours, mailHours: body.mailHours };
}

export function createGrading({ db, tx, one, now }) {
  const who = (by) => String(by || "admin").slice(0, 80);
  const logEdit = (q, code, at, by, kind, changes) => q.query(`INSERT INTO registration_edits (registration_code, at, by_user, kind, changes) VALUES ($1,${ts(2)},$3,$4,$5)`, [code, at, by, kind, JSON.stringify(changes)]);

  async function getGrading() {
    const deadlines = ((SITE.feeDeadlines || {}).rounds || []).map((f) => ({
      rounds: (f.roundIds || []).map((id) => (SITE.rounds || []).find((r) => r.id === id)?.name || id), deadline: f.deadline || null
    })).filter((d) => d.rounds.length);
    /* The fee policy values of the private config, for the SOP page (never in the web bundle). */
    const cancel = SITE.adjustments?.cancellation || {};
    const policy = { keepPercent: cancel.keepPercent ?? null, cutoff: cancel.cutoff?.vn ?? null, lateFineVnd: SITE.adjustments?.lateFine?.vn?.baseVnd ?? null };
    return { config: await gradingConfig(db), entities: [...(SITE.entities || [])], feeDeadlines: deadlines, policy };
  }

  async function saveGrading(body, by) {
    const value = JSON.stringify(cleanConfig(body));
    await tx(async (q) => {
      const old = (await one(q, "SELECT value FROM app_settings WHERE key=$1 FOR UPDATE", [KEY]))?.value ?? null;
      if (old === value) return;
      await q.query("INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()", [KEY, value]);
      await q.query("INSERT INTO app_settings_log (key, old_value, new_value, by_user) VALUES ($1, $2, $3, $4)", [KEY, old, value, who(by)]);
      await q.query("INSERT INTO sync_dirty DEFAULT VALUES"); // the PIC column of the sheet
    });
    return getGrading();
  }

  /* pic: a grader name, or null to go back to the automatic one. */
  async function setPic(codeIn, body, by) {
    const code = String(codeIn || "").toUpperCase();
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((k) => k !== "pic")) throw bad("Send { \"pic\": name or null }.");
    const pic = body.pic === null ? null : cleanName(body.pic);
    if (pic !== null && !(await gradingConfig(db)).graders.some((g) => g.name === pic)) throw bad("\"pic\" must be one of the graders, or null.");
    await tx(async (q) => {
      if (!(await one(q, "SELECT code FROM registrations WHERE code=$1 FOR UPDATE", [code]))) throw new HttpError(404, "Registration not found.", "not_found");
      const old = (await one(q, "SELECT pic FROM registration_pics WHERE registration_code=$1", [code]))?.pic ?? null;
      if (old === pic) return;
      const at = now();
      if (pic === null) await q.query("DELETE FROM registration_pics WHERE registration_code=$1", [code]);
      else await q.query(`INSERT INTO registration_pics (registration_code, pic, set_at, set_by) VALUES ($1,$2,${ts(3)},$4)
        ON CONFLICT (registration_code) DO UPDATE SET pic=EXCLUDED.pic, set_at=EXCLUDED.set_at, set_by=EXCLUDED.set_by`, [code, pic, at, who(by)]);
      await logEdit(q, code, at, who(by), "pic", { from: old, to: pic });
    });
    return { pic };
  }

  /* joined: true or false. Only a paid person is an official delegate, so only they can be ticked; taking a tick away is always possible.
     Combo 3: `member` names one person, without it the tick is for every paid member. */
  async function setOdGroup(codeIn, body, by) {
    const code = String(codeIn || "").toUpperCase();
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((k) => !["joined", "member"].includes(k))) throw bad("Send { \"joined\": true or false, \"member\": 1 to 3 }.");
    if (typeof body.joined !== "boolean") throw bad("\"joined\" must be true or false.");
    if (body.member != null && ![1, 2, 3].includes(body.member)) throw bad("\"member\" must be 1, 2 or 3.");
    await tx(async (q) => {
      const o = await one(q, "SELECT code, status FROM registrations WHERE code=$1 FOR UPDATE", [code]);
      if (!o) throw new HttpError(404, "Registration not found.", "not_found");
      const members = await membersOf(q, code);
      const people = members.length ? members.map((m) => ({ position: m.position, paid: m.paid })) : [{ position: 1, paid: true }];
      if (body.member && !people.some((p) => p.position === body.member)) throw new HttpError(404, "Member not found.", "not_found");
      const official = ["PAID", "AWAITING_PAYMENT"].includes(o.status) && (o.status === "PAID" || members.length > 0);
      const chosen = people.filter((p) => (body.member ? p.position === body.member : true) && (!body.joined || (official && p.paid)));
      if (!chosen.length) throw new HttpError(409, "Only a delegate who has paid can be in the OD group.", "not_official");
      const at = now(), positions = chosen.map((p) => p.position);
      const done = body.joined
        ? await q.query(`INSERT INTO registration_od_group (registration_code, position, joined_at, by_user) SELECT $1, p, ${ts(3)}, $4 FROM unnest($2::int[]) p ON CONFLICT DO NOTHING RETURNING position`, [code, positions, at, who(by)])
        : await q.query("DELETE FROM registration_od_group WHERE registration_code=$1 AND position = ANY($2::int[]) RETURNING position", [code, positions]);
      if (done.rows.length) await logEdit(q, code, at, who(by), "od_group", { joined: body.joined, positions: done.rows.map((r) => r.position) });
    });
    return { joined: body.joined };
  }

  return { getGrading, saveGrading, setPic, setOdGroup };
}
