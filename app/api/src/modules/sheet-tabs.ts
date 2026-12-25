/* What each tab of the spreadsheet holds. Shared tabs are edited on both sides and use the same rules as the OC screens;
   live tabs are lists the app writes. Names and committees only: no e-mail, code, QR value, diet, health note or free text from help and incidents. */
import crypto from "node:crypto";
import type { Db, Q, Row } from "../platform/db.ts";
import { bad, HttpError } from "../platform/http.ts";
import { attendees, attends, breakfastFor, GONE } from "./audience.ts";
import { audit, readItem } from "./oc.ts";
import { buses, free, readShift, save, staff, type ShiftRow } from "./roster.ts";
import { saveBreakfastDay } from "./meals.ts";
import { rooms } from "./desk.ts";
import { boardItems, loadOrders, lock, move, stockOf, websiteOrders } from "./merch-data.ts";
import { skusOf, storedCatalog } from "./merch-catalog.ts";
import { at, dayOf, DAYS, timeOf } from "../../../shared/conference.ts";

export const ACTOR = "Google Sheets";
export type Cells = Record<string, string>;
/* read: turns what a person typed into the app's own spelling, or throws the reason. show: only the app writes this column.
   input: a box to type into; the app empties it after use. */
export interface Field { key: string; label: string; show?: boolean; input?: boolean; read?: (v: string) => string }
export interface Tab {
  name: string; fields: Field[]; title: (c: Cells) => string;
  /* Changes wait for "Publish" instead of being applied. */
  draft?: boolean;
  /* Everything the app knows, by id, in the order of a new tab. */
  load: (q: Q) => Promise<Map<string, Cells>>;
  /* Rules over several rows at once. Returns the reason for every row that may not be applied. */
  check?: (q: Q, changed: Map<string, Cells>, app: Map<string, Cells>) => Promise<Map<string, string>>;
  apply: (q: Q, id: string, next: Cells, changed: string[], now: number) => Promise<void>;
  /* A row without an id. Returns the new id; without `create` new rows are refused. */
  create?: (q: Q, next: Cells, now: number) => Promise<string>;
  newRow?: string;
  /* A person confirmed that a row deleted in the sheet should go from the app as well. */
  remove?: (q: Q, id: string, now: number) => Promise<void>;
  keep?: string;
}

/* ---- Reading what people type ---- */
const two = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/* 2027-01-28, 28/1, 28/1/2027, 1/28/2027, 28 Jan. The event is on days 27 to 31, so day and month cannot be mixed up. */
export function readDay(v: string): string {
  const s = v.trim().toLowerCase().replace(/^[a-z]{3,9},?\s+(?=\d)/, "");
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s), y = 2027, a = 0, b = 0;
  if (m) [y, a, b] = [+m[1], +m[2], +m[3]];
  else if ((m = /^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2}|\d{4}))?$/.exec(s))) {
    [b, a, y] = [+m[1], +m[2], m[3] ? +m[3] % 100 + 2000 : 2027];
    if (a > 12) [a, b] = [b, a];
  } else if ((m = /^(\d{1,2})\s+([a-z]{3})[a-z]*\.?,?(?:\s+(\d{4}))?$/.exec(s))) [b, a, y] = [+m[1], MONTHS.indexOf(m[2]) + 1, m[3] ? +m[3] : 2027];
  const d = new Date(Date.UTC(y, a - 1, b));
  if (!a || !b || d.getUTCMonth() !== a - 1 || d.getUTCDate() !== b) throw bad(`"${v}" is not a day. Write it as 2027-01-28.`);
  return `${y}-${two(a)}-${two(b)}`;
}
export function readTime(v: string): string {
  const m = /^(\d{1,2})[:.h](\d{2})(?::\d{2})?\s*([ap]m)?$/i.exec(v.trim()), h = m ? (m[3] ? (+m[1] % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0) : +m[1]) : 99;
  if (!m || h > 23 || +m[2] > 59 || (m[3] && (+m[1] < 1 || +m[1] > 12))) throw bad(`"${v}" is not a time. Write it as 14:30.`);
  return `${two(h)}:${m[2]}`;
}
const readMoment = (v: string) => {
  const m = /^(.+?)[\sT]+(\d{1,2}[:.h]\d{2}(?::\d{2})?(?:\s*[ap]m)?)$/i.exec(v.trim());
  if (!m) throw bad(`"${v}" needs a day and a time, such as 2027-01-28 21:00.`);
  return `${readDay(m[1])} ${readTime(m[2])}`;
};
const readNumber = (v: string) => { if (!/^\d{1,6}([.,]0+)?$/.test(v.trim())) throw bad(`"${v}" is not a whole number.`); return String(parseInt(v, 10)); };
const need = (label: string, read: (v: string) => string = (v) => v) => (v: string) => { if (!v) throw bad(`${label} is empty.`); return read(v); };
const maybe = (read: (v: string) => string) => (v: string) => (v ? read(v) : "");
const list = (v: string) => [...new Set(v.split(/\s*[;,\n]\s*/).filter(Boolean))];
const number = (v: string) => (v ? Number(v) : null);
const moment = (v: string) => at(v.slice(0, 10), v.slice(11));
const stamp = (t: number) => `${dayOf(t)} ${timeOf(t)}`;
/* A night shift or the last party may end after midnight. Any other end before the start is a mistake. */
const until = (c: Cells) => at(c.day, c.end) + (c.end < c.start && c.start >= "18:00" && c.end <= "09:00" ? 24 * 3600_000 : 0);

const KINDS: Record<string, string> = { room: "Room", tribe: "Tribe", track: "Track", commission: "Commission", bus_out: "Bus there", bus_return: "Bus back", bus_visit: "Bus visit" };
const readKind = (v: string) => { const k = Object.values(KINDS).find((x) => x.toLowerCase() === v.toLowerCase()); if (!k) throw bad(`"${v}" is not a kind. Use ${Object.values(KINDS).join(", ")}.`); return k; };
const slug = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "") || "row";
/* The first free id: name, name-2, name-3. */
export const freeId = (wish: string, taken: (id: string) => boolean) => { let id = slug(wish); for (let n = 2; taken(id); n++) id = `${slug(wish)}-${n}`; return id; };

/* ---- People and their groups ---- */
const AND = " + ";
async function groupNames(q: Q) {
  const all = (await q.query("SELECT id, kind, name, capacity FROM groups ORDER BY kind, name, id")).rows;
  const same = (g: Row) => all.filter((x) => x.kind === g.kind && x.name.toLowerCase() === g.name.toLowerCase());
  const label = new Map(all.map((g) => [g.id as string, same(g).length > 1 ? `${g.name} [${g.id}]` : g.name as string]));
  const find = (kind: string, cell: string) => cell.split(/\s*\+\s*/).filter(Boolean).map((v) => {
    const g = all.find((x) => x.kind === kind && (label.get(x.id)!.toLowerCase() === v.toLowerCase() || x.id === v));
    if (!g) throw bad(`There is no ${KINDS[kind].toLowerCase()} called "${v}".`);
    return g;
  });
  return { all, label, find };
}
const people: Tab = {
  name: "People", title: (c) => c.name, newRow: "People come from the registration. Add this person there or in the app.", keep: "A person cannot be removed here. Withdraw the person in the app.",
  fields: [{ key: "name", label: "Name", show: true }, { key: "committee", label: "Committee", show: true }, { key: "type", label: "Type", show: true },
    ...Object.entries(KINDS).map(([key, label]) => ({ key, label }))],
  async load(q) {
    const { label, all } = await groupNames(q), kindOf = new Map(all.map((g) => [g.id, g.kind as string]));
    return new Map((await attendees(q)).map((p) => {
      const c: Cells = { name: p.name, committee: p.committee, type: p.kind === "delegate" && p.half ? `delegate, ${p.half === "half1" ? "first" : "second"} half` : p.kind };
      for (const kind of Object.keys(KINDS)) c[kind] = p.words.filter((g) => kindOf.get(g) === kind).map((g) => label.get(g)!).sort().join(AND);
      return [p.id, c];
    }));
  },
  /* All moves of one exchange count together, so two people can swap places in two full rooms. */
  async check(q, changed, app) {
    await q.query("SELECT pg_advisory_xact_lock(hashtext('app:groups'))");
    const { find, label } = await groupNames(q), out = new Map<string, string>(), moves: { id: string; from: Row[]; to: Row[] }[] = [];
    for (const [id, c] of changed) {
      try { for (const k of Object.keys(c)) moves.push({ id, from: find(k, app.get(id)![k]), to: find(k, c[k]) }); }
      catch (e) { if (!(e instanceof HttpError)) throw e; out.set(id, e.message); }
    }
    const size = new Map((await q.query("SELECT m.group_id AS id, count(*)::int AS n FROM group_members m JOIN participants p ON p.id=m.participant_id WHERE p.state <> ALL($1) GROUP BY 1", [GONE])).rows.map((r) => [r.id as string, r.n as number]));
    for (;;) {
      const live = moves.filter((m) => !out.has(m.id)), now = new Map(size), came = new Map<string, string>(), caps = new Map<string, number>();
      for (const m of live) {
        for (const g of m.from) if (!m.to.some((x) => x.id === g.id)) now.set(g.id, now.get(g.id)! - 1);
        for (const g of m.to) if (!m.from.some((x) => x.id === g.id)) { now.set(g.id, (now.get(g.id) ?? 0) + 1); came.set(g.id, m.id); if (g.capacity !== null) caps.set(g.id, g.capacity); }
      }
      /* The last person who would not fit stays where they are; that may fill another place, so look again. */
      const full = [...caps].find(([g, cap]) => now.get(g)! > cap && now.get(g)! > (size.get(g) ?? 0)) ?? [...caps].find(([g, cap]) => now.get(g)! > cap);
      if (!full) return out;
      out.set(came.get(full[0])!, `${label.get(full[0])} is full (${full[1]}).`);
    }
  },
  async apply(q, id, next, changed, now) {
    const { find } = await groupNames(q);
    for (const kind of changed) {
      const to = find(kind, next[kind]).map((g) => g.id as string);
      const from = (await q.query("SELECT m.group_id AS id FROM group_members m JOIN groups g ON g.id=m.group_id WHERE m.participant_id=$1 AND g.kind=$2", [id, kind])).rows.map((r) => r.id as string);
      await q.query("DELETE FROM group_members WHERE participant_id=$1 AND group_id = ANY($2) AND group_id <> ALL($3)", [id, from, to]);
      await q.query("INSERT INTO group_members (group_id, participant_id) SELECT unnest($2::text[]), $1 ON CONFLICT DO NOTHING", [id, to]);
      await audit(q, ACTOR, "group_move", id, now, { from: from.join(AND), to: to.join(AND), reason: "Changed in the sheet" });
    }
  }
};

/* ---- Rooms, tribes, tracks, buses ---- */
const groupTab: Tab = {
  name: "Rooms and groups", title: (c) => c.name,
  keep: "People, messages and the agenda may use this group. Empty it and leave it unused instead.",
  fields: [{ key: "kind", label: "Kind", read: need("Kind", readKind) }, { key: "name", label: "Name", read: need("Name") }, { key: "capacity", label: "Capacity", read: maybe(readNumber) }, { key: "size", label: "People", show: true }],
  load: async (q) => new Map((await q.query(`SELECT g.id, g.kind, g.name, g.capacity, (SELECT count(*) FROM group_members m JOIN participants p ON p.id=m.participant_id WHERE m.group_id=g.id AND p.state <> ALL($1)) AS n
    FROM groups g ORDER BY g.kind, g.name, g.id`, [GONE])).rows.map((g) => [g.id, { kind: KINDS[g.kind], name: g.name, capacity: g.capacity === null ? "" : String(g.capacity), size: String(g.n) }])),
  async apply(q, id, next, changed, now) {
    if (changed.includes("kind")) throw bad("The kind of a group cannot change. Make a new one.");
    checkGroup(next);
    await q.query("SELECT pg_advisory_xact_lock(hashtext('app:groups'))");
    const size = Number((await q.query("SELECT count(*) AS n FROM group_members m JOIN participants p ON p.id=m.participant_id WHERE m.group_id=$1 AND p.state <> ALL($2)", [id, GONE])).rows[0].n);
    if (changed.includes("capacity") && next.capacity && Number(next.capacity) < size) throw bad(`${size} people are in ${next.name} already.`);
    await q.query("UPDATE groups SET name=$2, capacity=$3 WHERE id=$1", [id, next.name, number(next.capacity)]);
    await audit(q, ACTOR, "group", id, now, { name: next.name, capacity: next.capacity });
  },
  async create(q, next, now) {
    checkGroup(next);
    const kind = Object.keys(KINDS).find((k) => KINDS[k] === next.kind)!, taken = new Set((await q.query("SELECT id FROM groups")).rows.map((g) => g.id));
    const id = freeId(kind.startsWith("bus") ? `${kind.replace("_", "-")}-${next.name}` : next.name.toLowerCase().startsWith(kind) ? next.name : `${kind}-${next.name}`, (x) => taken.has(x));
    await q.query("INSERT INTO groups (id, kind, name, capacity) VALUES ($1,$2,$3,$4)", [id, kind, next.name, number(next.capacity)]);
    await audit(q, ACTOR, "group", id, now, { created: true, name: next.name });
    return id;
  }
};
function checkGroup(c: Cells) {
  if (c.name.length > 80) throw bad("Name is too long.");
  if (c.name.includes("+")) throw bad('A name cannot have a "+": it separates two groups of one person.');
  if (c.capacity && (Number(c.capacity) < 1 || Number(c.capacity) > 5000)) throw bad("Capacity must be between 1 and 5000, or empty.");
}
const busTab: Tab = {
  name: "Buses", title: (c) => c.bus, newRow: 'Add the bus in the tab "Rooms and groups" first. It then appears here.', keep: "The bus is still in the app.",
  fields: [{ key: "bus", label: "Bus", show: true }, { key: "day", label: "Day", read: maybe(readDay) }, { key: "time", label: "Leaves", read: maybe(readTime) }, { key: "place", label: "Place" }, { key: "plate", label: "Plate" },
    { key: "state", label: "State", show: true }, { key: "people", label: "People", show: true }, { key: "boarded", label: "On board", show: true }],
  load: async (q) => new Map((await buses(q)).map((b) => [b.id, { bus: b.name, day: b.departsAt ? dayOf(b.departsAt) : "", time: b.departsAt ? timeOf(b.departsAt) : "", place: b.place ?? "", plate: b.plate ?? "", state: b.state, people: String(b.expected), boarded: String(b.boarded) }])),
  async apply(q, id, next, changed, now) {
    if (!next.day !== !next.time) throw bad("Give both the day and the time, or neither.");
    if (next.place.length > 120 || next.plate.length > 20) throw bad("The place or the plate is too long.");
    await q.query("INSERT INTO bus_state (group_id, departs_at, place, plate) VALUES ($1,$2,$3,$4) ON CONFLICT (group_id) DO UPDATE SET departs_at=$2, place=$3, plate=$4",
      [id, next.day ? new Date(at(next.day, next.time)) : null, next.place || null, next.plate || null]);
    await audit(q, ACTOR, "bus", id, now, Object.fromEntries(changed.map((k) => [k, next[k]])));
  }
};

/* ---- Roster ---- */
async function staffNames(q: Q) {
  const all = (await q.query("SELECT id, name, committee FROM participants WHERE kind IN ('oc','faci') AND state <> ALL($1) ORDER BY name, id", [GONE])).rows;
  const clash = (key: (p: Row) => string, p: Row) => all.filter((x) => key(x) === key(p)).length > 1;
  const plain = (p: Row) => p.name.toLowerCase(), full = (p: Row) => `${p.name} (${p.committee})`.toLowerCase();
  const label = new Map(all.map((p) => [p.id as string, !clash(plain, p) ? p.name as string : !clash(full, p) ? `${p.name} (${p.committee})` : `${p.name} (${p.committee}) #${p.id.slice(0, 4)}`]));
  const find = (v: string): string | null => {
    if (!v) return null;
    const hit = all.find((p) => label.get(p.id)!.toLowerCase() === v.toLowerCase());
    if (hit) return hit.id;
    const like = all.filter((p) => plain(p) === v.toLowerCase());
    throw bad(like.length ? `${like.length} people are called ${v}. Write one of: ${like.map((p) => label.get(p.id)).join("; ")}.` : `No OC member or facilitator is called "${v}".`);
  };
  return { label, find };
}
async function shiftOf(q: Q, c: Cells): Promise<ShiftRow> {
  const { find } = await staffNames(q);
  return readShift({ station: c.station, place: c.place, role: c.role, startsAt: at(c.day, c.start), endsAt: until(c), brief: c.brief, personId: find(c.person), backupId: find(c.backup) });
}
async function storeShift(q: Q, id: string, c: Cells, now: number) {
  await q.query("SELECT pg_advisory_xact_lock(hashtext('app:shifts'))");
  const s = await shiftOf(q, c);
  await staff(q, s.personId); await staff(q, s.backupId); await free(q, id, s); await save(q, id, s);
  await audit(q, ACTOR, "shift", id, now, { station: s.station });
}
const roster: Tab = {
  name: "Roster", title: (c) => `${c.station}, ${c.day} ${c.start}`,
  fields: [{ key: "day", label: "Day", read: need("Day", readDay) }, { key: "start", label: "Start", read: need("Start", readTime) }, { key: "end", label: "End", read: need("End", readTime) }, { key: "station", label: "Station", read: need("Station") },
    { key: "place", label: "Place", read: need("Place") }, { key: "role", label: "Role", read: need("Role") }, { key: "person", label: "Person" }, { key: "backup", label: "Backup" }, { key: "brief", label: "Brief" }],
  async load(q) {
    const { label } = await staffNames(q), gone = new Map((await q.query("SELECT id, name FROM participants WHERE state = ANY($1)", [GONE])).rows.map((p) => [p.id, `${p.name} (left)`]));
    const name = (id: string | null) => (id ? label.get(id) ?? gone.get(id) ?? "" : "");
    return new Map((await q.query("SELECT * FROM shifts ORDER BY starts_at, station, id")).rows.map((s) => [s.id, {
      day: dayOf(+s.starts_at), start: timeOf(+s.starts_at), end: timeOf(+s.ends_at), station: s.station, place: s.place, role: s.role, person: name(s.person_id), backup: name(s.backup_id), brief: s.brief }]));
  },
  apply: (q, id, next, _changed, now) => storeShift(q, id, next, now),
  async create(q, next, now) { const id = crypto.randomUUID(); await storeShift(q, id, next, now); return id; },
  async remove(q, id, now) { await q.query("DELETE FROM shifts WHERE id=$1", [id]); await audit(q, ACTOR, "shift_delete", id, now, { reason: "Removed from the sheet" }); }
};

/* ---- Agenda. The sheet only proposes; "Publish" in the app makes it real. ---- */
export const toSession = (id: string, c: Cells) => ({ id, startsAt: at(c.day, c.start), endsAt: until(c), title: c.title, about: c.about || null, place: c.place, kind: c.kind, audience: list(c.audience), wear: c.wear || null, bring: c.bring || null, lateAfter: number(c.late) });
export const agenda: Tab = {
  name: "Agenda", title: (c) => c.title, draft: true, keep: "Remove the session in the app, so that the people it concerns are told.",
  fields: [{ key: "day", label: "Day", read: need("Day", readDay) }, { key: "start", label: "Start", read: need("Start", readTime) }, { key: "end", label: "End", read: need("End", readTime) }, { key: "title", label: "Title", read: need("Title") },
    { key: "place", label: "Place", read: need("Place") }, { key: "kind", label: "Kind", read: (v) => v.toLowerCase() || "plenary" }, { key: "audience", label: "For", read: (v) => (v ? list(v).join(", ") : "all") },
    { key: "about", label: "About" }, { key: "wear", label: "Wear" }, { key: "bring", label: "Bring" }, { key: "late", label: "Late after (minutes)", read: maybe(readNumber) }],
  load: async (q) => new Map((await q.query("SELECT * FROM agenda_items ORDER BY starts_at, id")).rows.map((i) => [i.id, {
    day: dayOf(+i.starts_at), start: timeOf(+i.starts_at), end: timeOf(+i.ends_at), title: i.title, place: i.place, kind: i.kind, audience: i.audience.join(", "), about: i.about ?? "", wear: i.wear ?? "", bring: i.bring ?? "", late: i.late_after_min === null ? "" : String(i.late_after_min) }])),
  async apply(q, id, next) { await readItem(q, toSession(id, next), id); },
  async create(q, next) {
    const taken = new Set((await q.query("SELECT id FROM agenda_items UNION SELECT row_id FROM sheet_rows WHERE tab='Agenda'")).rows.map((r) => r.id)), id = freeId(`${next.day.slice(8)}-${next.title}`, (x) => taken.has(x));
    await readItem(q, toSession(id, next), id);
    return id;
  }
};

/* ---- Breakfast menus and the merchandise count ---- */
const menus: Tab = {
  name: "Breakfast menus", title: (c) => c.date, newRow: "Set up a new breakfast day in the app first.", keep: "The breakfast day is still in the app.",
  fields: [{ key: "date", label: "Breakfast on", show: true }, { key: "opens", label: "Orders open", read: need("Orders open", readMoment) }, { key: "closes", label: "Orders close", read: need("Orders close", readMoment) }, { key: "options", label: "Options", read: need("Options", (v) => list(v).join(", ")) }],
  load: async (q) => new Map((await q.query("SELECT * FROM breakfast_days ORDER BY day")).rows.map((d) => [d.day, { date: `Day ${DAYS.findIndex((x) => x.date === d.day) + 1}`, opens: stamp(+d.opens_at), closes: stamp(+d.closes_at), options: d.options.join(", ") }])),
  apply: (q, id, next, _changed, now) => saveBreakfastDay(q, id, { opensAt: moment(next.opens), closesAt: moment(next.closes), options: list(next.options) }, ACTOR, now)
};
const stock = async (db: Db, q: Q) => { const skus = skusOf(await storedCatalog(db) ?? { sizes: [], products: [] }); return { skus, orders: await loadOrders(q, await websiteOrders(db), skus) }; };
const merchTab = (db: Db): Tab => ({
  name: "Merch stock", title: (c) => `${c.item} ${c.size}`.trim(), newRow: "Items come from the shop.", keep: "The item is still in the shop.",
  fields: [{ key: "item", label: "Item", show: true }, { key: "size", label: "Size", show: true }, { key: "stock", label: "In stock", show: true }, { key: "owed", label: "Kept for orders", show: true }, { key: "available", label: "Can be sold", show: true },
    { key: "count", label: "New count", input: true, read: maybe(readNumber) }],
  async load(q) { const s = await stock(db, q); return new Map((await boardItems(q, s.orders, s.skus)).map((i) => [i.sku, { item: i.name, size: i.size ?? "", stock: String(i.stock), owed: String(i.owed), available: String(i.available), count: "" }])); },
  async apply(q, id, next, _changed, now) {
    await lock(q, [`sku:${id}`]);
    const before = (await stockOf(q, []))(id).stock, qty = Number(next.count);
    await move(q, id, "count", qty - before, "Counted in the sheet", ACTOR, now);
    await audit(q, ACTOR, "merch_stock", id, now, { kind: "count", qty });
  }
});

/* Groups before people and buses: a room added in the sheet can be used in the same exchange. */
export const sharedTabs = (db: Db): Tab[] => [groupTab, people, busTab, roster, agenda, menus, merchTab(db)];

/* ---- Live tabs ---- */
const time = (d: Date | null) => (d ? stamp(+d) : "");
export async function liveTabs(db: Db): Promise<{ name: string; rows: string[][] }[]> {
  const all = await attendees(db), items = (await db.query("SELECT * FROM agenda_items WHERE late_after_min IS NOT NULL ORDER BY starts_at, id")).rows;
  const checkins = new Map((await db.query("SELECT checkpoint, participant_id, at, late FROM checkins")).rows.map((c) => [`${c.checkpoint}|${c.participant_id}`, c]));
  const days = (await db.query("SELECT day FROM breakfast_days ORDER BY day")).rows.map((d) => d.day as string), orders = new Map((await db.query("SELECT day, participant_id, choice FROM breakfast_orders")).rows.map((o) => [`${o.day}|${o.participant_id}`, o.choice as string]));
  const mark = (cp: string, id: string) => { const c = checkins.get(`${cp}|${id}`); return c ? `${timeOf(+c.at)}${c.late ? " late" : ""}` : ""; };
  const { skus, orders: merch } = await stock(db, db);
  const named = (sku: string) => { const s = skus.get(sku); return s ? `${s.name}${s.size ? ` ${s.size}` : ""}` : sku; };
  const table = (name: string, head: string[], rows: string[][]) => ({ name: `${name} (live)`, rows: [head, ...rows] });
  return [
    table("Arrival", ["Name", "Committee", "Type", "Arrived"], all.map((p) => [p.name, p.committee, p.kind, time(checkins.get(`arrival|${p.id}`)?.at ?? null)])),
    table("Attendance", ["Name", "Committee", ...items.map((i) => `${dayOf(+i.starts_at).slice(5)} ${timeOf(+i.starts_at)} ${i.title}`)],
      [["Checked in / expected", "", ...items.map((i) => `${all.filter((p) => checkins.has(`session:${i.id}|${p.id}`)).length} / ${all.filter((p) => attends(i, p)).length}`)],
        ...all.map((p) => [p.name, p.committee, ...items.map((i) => mark(`session:${i.id}`, p.id) || (attends(i, p) ? "" : "not expected"))])]),
    table("Breakfast", ["Name", "Committee", ...days.flatMap((d) => [`${d} choice`, `${d} collected`])],
      all.map((p) => [p.name, p.committee, ...days.flatMap((d) => (breakfastFor(p).includes(d) ? [orders.get(`${d}|${p.id}`) ?? "no answer", mark(`breakfast:${d}`, p.id)] : ["not included", ""]))])),
    table("Keys", ["Room", "Key", "With", "Since"], (await rooms(db)).map((r) => [r.name, { desk: "at the desk", out: "handed over", back: "returned" }[r.key.state], r.key.person ?? "", r.key.at ? stamp(r.key.at) : ""])),
    /* Without the name and the words: a request can be about health. */
    table("Help", ["Asked", "About", "Team", "Taken by", "Answered"], (await db.query("SELECT category, team, taken_by, at, answered_at FROM help_requests ORDER BY at")).rows.map((h) => [time(h.at), h.category, h.team ?? "", h.taken_by ?? "", time(h.answered_at)])),
    table("Incidents", ["Opened", "Severity", "State"], (await db.query("SELECT severity, state, opened_at FROM incidents ORDER BY opened_at")).rows.map((i) => [time(i.opened_at), i.severity, i.state])),
    table("Merch handover", ["Order", "Name", "Committee", "Paid", "Item", "Ordered", "Given", "Last handover"], merch.flatMap((o) => o.lines.map((l) => {
      const last = o.handovers.filter((h) => !h.undone && h.lines.some((x) => x.sku === l.sku)).at(-1);
      return [o.code, o.name, o.committee, o.paid ? "yes" : "no", `${l.name}${l.size ? ` ${l.size}` : ""}`, String(l.qty), String(l.given), last ? stamp(last.at) : ""];
    }))),
    table("Merch sales", ["Time", "Reference", "Item", "Quantity", "Price", "Method", "State", "Sold by"], (await db.query(`SELECT s.at, s.memo, s.method, s.state, s.actor, l.sku, l.qty - l.returned - l.exchanged AS n, l.price
      FROM merch_sale_lines l JOIN merch_sales s ON s.id=l.sale_id ORDER BY s.at, s.id, l.line`)).rows.map((l) => [stamp(+l.at), l.memo, named(l.sku), String(l.n), String(l.price), l.method, l.state, l.actor]))
  ];
}
export const LIVE = ["Arrival", "Attendance", "Breakfast", "Keys", "Help", "Incidents", "Merch handover", "Merch sales"].map((n) => `${n} (live)`);
