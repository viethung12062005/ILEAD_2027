/* The two-way exchange with Google Sheets, against a spreadsheet kept in memory. */
import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { createDb, migrate, type Db } from "../src/platform/db.ts";
import { sha } from "../src/platform/auth.ts";
import { COOKIE } from "../src/platform/http.ts";
import { SheetsError, type SheetsClient } from "../src/platform/google-sheets.ts";
import { parseCsv } from "../src/platform/folder-sheets.ts";
import { createSheetSync, type SheetSync } from "../src/modules/sheets.ts";
import { freeId, readDay, readTime } from "../src/modules/sheet-tabs.ts";
import { at, timeOf } from "../../shared/conference.ts";

const url = process.env.TEST_DATABASE_URL || "postgres://ilead:ilead@127.0.0.1:5433/ilead_test";
const tag = crypto.randomBytes(4).toString("hex"), site = createDb(url, `octest_site_${tag}`, "public", 2), db: Db = createDb(url, `octest_${tag}`, site.schema);
const D2 = "2027-01-28", T = at(D2, "08:20");

/* The spreadsheet. `between` runs once after the first read of an exchange: the moment a colleague is typing. */
class Fake implements SheetsClient {
  url = "https://docs.google.com/spreadsheets/d/test"; tabs = new Map<string, string[][]>(); down = false; writes = 0; between: (() => void) | null = null; failWrite = false;
  async ensure(list: { name: string }[]) { if (this.down) throw new SheetsError("Google cannot be reached. The app continues and tries again."); for (const t of list) if (!this.tabs.has(t.name)) this.tabs.set(t.name, []); }
  async read(names: string[]) { const out = names.map((n) => (this.tabs.get(n) ?? []).map((r) => [...r])); const f = this.between; this.between = null; f?.(); return out; }
  async write(blocks: { tab: string; row: number; col: number; values: string[][] }[]) {
    if (this.failWrite) { this.failWrite = false; throw new SheetsError("Google answered with error 500."); }
    for (const b of blocks) for (const [i, line] of b.values.entries()) for (const [j, v] of line.entries()) {
      const t = this.tabs.get(b.tab)!; while (t.length <= b.row + i) t.push([]);
      const row = t[b.row + i]; while (row.length <= b.col + j) row.push("");
      if (row[b.col + j] !== v) this.writes++;
      row[b.col + j] = v;
    }
  }
  col(tab: string, label: string) { const c = this.tabs.get(tab)![0].indexOf(label); assert.notEqual(c, -1, `${tab} has no column ${label}`); return c; }
  row(tab: string, id: string) { const r = this.tabs.get(tab)!.findIndex((x) => x[this.col(tab, "ID")] === id); assert.notEqual(r, -1, `${tab} has no row ${id}`); return r; }
  get(tab: string, id: string, label: string) { return this.tabs.get(tab)![this.row(tab, id)][this.col(tab, label)] ?? ""; }
  set(tab: string, id: string, label: string, v: string) { this.tabs.get(tab)![this.row(tab, id)][this.col(tab, label)] = v; }
  add(tab: string, cells: Record<string, string>) { const t = this.tabs.get(tab)!, r = t[0].map(() => ""); for (const [k, v] of Object.entries(cells)) r[this.col(tab, k)] = v; return t.push(r) - 1; }
}
let sheet: Fake, sync: SheetSync, base = "", server: ReturnType<typeof createApp>, admin = "", plain = "", desk = "";
let clock = T;
const go = () => sync.run((clock += 60_000));
const q1 = async (sql: string, v: unknown[] = []) => (await db.query(sql, v)).rows[0];
const groupsOf = async (id: string) => (await db.query("SELECT group_id FROM group_members WHERE participant_id=$1 ORDER BY 1", [id])).rows.map((r) => r.group_id);
const call = async (method: string, path: string, cookie: string, body?: unknown) => {
  const res = await fetch(`${base}/api/app${path}`, { method, headers: { Cookie: cookie, "X-Demo-Now": String(clock), ...(method === "GET" ? {} : { "Content-Type": "application/json" }) }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) });
  return { status: res.status, body: await res.json().catch(() => null) as any };
};
let n = 0;
async function person(name: string, kind = "delegate", o: { duties?: string[]; groups?: string[]; committee?: string } = {}) {
  const k = ++n, token = `t-${tag}-${k}`;
  const id = (await db.query("INSERT INTO participants (name,email,committee,kind,diet,duties,pass_token,hello_token) VALUES ($1,$2,$3,$4,'SECRET-DIET',$5,$6,$7) RETURNING id", [name, `s${k}@example.com`, o.committee ?? "Hanoi", kind, o.duties ?? [], `pass-${tag}-${k}`, `hello-${tag}-${k}`])).rows[0].id as string;
  await db.query("INSERT INTO sessions (token_hash, participant_id, expires_at) VALUES ($1,$2,$3)", [sha(token), id, new Date(at("2027-03-01", "00:00"))]);
  for (const g of o.groups ?? []) await db.query("INSERT INTO group_members VALUES ($1,$2,false)", [g, id]);
  return { id, cookie: `${COOKIE}=${token}` };
}
let an = "", binh = "", chi = "", minh = "";

before(async () => {
  await migrate(site, fileURLToPath(new URL("../../../backend/migrations", import.meta.url)));
  await migrate(db, fileURLToPath(new URL("../migrations", import.meta.url)));
  sync = createSheetSync(db, sheet = new Fake());
  const relay: SheetSync = { get url() { return sync.url; }, get tabs() { return sync.tabs; }, run: (t) => sync.run(t) };
  server = createApp({ db, secureCookie: false, demoClock: true, sendCode: async () => {}, checkOc: async () => null, sheets: relay });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((r) => server?.close(r));
  await db.query(`DROP SCHEMA ${db.schema} CASCADE`); await site.query(`DROP SCHEMA ${site.schema} CASCADE`);
  await db.close(); await site.close();
});
beforeEach(async () => {
  await db.query("TRUNCATE participants, groups, agenda_items, breakfast_days, shifts, sheet_rows, sheet_conflicts, sheet_tabs, sheet_state CASCADE");
  await db.query("INSERT INTO groups (id,kind,name,capacity) VALUES ('room-1','room','Room 1',1), ('room-2','room','Room 2',1), ('room-3','room','Room 3',4), ('bus-1','bus_out','Bus 1',40), ('track-a','track','A',NULL)");
  admin = (await person("Admin", "oc", { duties: ["admin"] })).cookie; plain = (await person("Plain", "oc")).cookie; desk = (await person("Desk", "oc", { duties: ["agenda"] })).cookie;
  an = (await person("An", "delegate", { groups: ["room-1", "bus-1"] })).id; binh = (await person("Binh", "delegate", { groups: ["room-2"] })).id; chi = (await person("Chi")).id; minh = (await person("Minh", "oc")).id;
  await db.query("INSERT INTO agenda_items (id,starts_at,ends_at,title,place,kind,audience,late_after_min) VALUES ('open',$1,$2,'Opening','Hall','plenary','{all}',10)", [new Date(at(D2, "09:00")), new Date(at(D2, "10:00"))]);
  sheet = new Fake(); sync = createSheetSync(db, sheet);
  await go();
});

test("the first exchange fills an empty spreadsheet and a second one writes nothing but the time", async () => {
  assert.equal(sheet.get("People", an, "Room"), "Room 1"); assert.equal(sheet.get("Agenda", "open", "Start"), "09:00"); assert.equal(sheet.get("Rooms and groups", "room-3", "Capacity"), "4");
  await go(); const before = sheet.writes;
  await go(); assert.ok(sheet.writes - before <= 1, `${sheet.writes - before} cells written`);
  assert.equal((await q1("SELECT count(*)::int AS n FROM sheet_conflicts")).n, 0);
});
test("no e-mail, code or diet reaches the spreadsheet", async () => {
  const all = JSON.stringify([...sheet.tabs]);
  for (const secret of ["@example.com", "SECRET-DIET", `pass-${tag}`, `hello-${tag}`]) assert.ok(!all.includes(secret), secret);
});
test("a change on one side reaches the other, in both directions", async () => {
  sheet.set("People", chi, "Room", "room 3"); await go(); await go(); /* the second exchange corrects the spelling */
  assert.deepEqual(await groupsOf(chi), ["room-3"]); assert.equal(sheet.get("People", chi, "Room"), "Room 3");
  await db.query("DELETE FROM group_members WHERE participant_id=$1", [chi]); await go();
  assert.equal(sheet.get("People", chi, "Room"), ""); assert.deepEqual(await groupsOf(chi), []);
  assert.equal((await q1("SELECT actor FROM audit WHERE action='group_move'")).actor, "Google Sheets");
});
test("two people swap places in two full rooms; a third does not fit and is told why", async () => {
  sheet.set("People", an, "Room", "Room 2"); sheet.set("People", binh, "Room", "Room 1"); await go();
  assert.deepEqual(await groupsOf(an), ["bus-1", "room-2"]); assert.deepEqual(await groupsOf(binh), ["room-1"]);
  sheet.set("People", chi, "Room", "Room 1"); await go();
  assert.deepEqual(await groupsOf(chi), []); assert.match(sheet.get("People", chi, "Sync"), /Room 1 is full/); assert.equal(sheet.get("People", chi, "Room"), "Room 1", "the typed value stays");
  sheet.set("People", chi, "Room", ""); await go(); assert.equal(sheet.get("People", chi, "Sync"), "");
});
test("an unknown name is refused in words and changes nothing", async () => {
  sheet.set("People", an, "Room", "Room 99"); await go();
  assert.deepEqual(await groupsOf(an), ["bus-1", "room-1"]); assert.match(sheet.get("People", an, "Sync"), /no room called "Room 99"/);
});
test("both sides changed: nothing is overwritten until a person chooses", async () => {
  for (const [keep, want] of [["app", "Room 3"], ["sheet", ""]] as const) {
    await db.query("DELETE FROM group_members WHERE participant_id=$1", [chi]); sheet.set("People", chi, "Room", ""); await go();
    await db.query("INSERT INTO group_members VALUES ('room-3',$1,false)", [chi]); await go(); assert.equal(sheet.get("People", chi, "Room"), "Room 3");
    await db.query("UPDATE group_members SET group_id='room-2' WHERE participant_id=$1", [chi]); await db.query("DELETE FROM group_members WHERE participant_id=$1", [binh]); sheet.set("People", chi, "Room", ""); await go(); await go();
    const s = (await call("GET", "/oc/sheets", admin)).body; assert.equal(s.conflicts.length, 1);
    assert.deepEqual([s.conflicts[0].row, s.conflicts[0].field, s.conflicts[0].app, s.conflicts[0].sheet], ["Chi", "Room", "Room 2", ""]); assert.equal(sheet.get("People", chi, "Room"), "");
    assert.equal((await call("POST", `/oc/sheets/conflicts/${s.conflicts[0].id}`, admin, { keep })).status, 200);
    const now = keep === "app" ? "Room 2" : want; assert.equal(sheet.get("People", chi, "Room"), now); assert.deepEqual(await groupsOf(chi), now ? ["room-2"] : []);
    assert.equal((await call("GET", "/oc/sheets", admin)).body.conflicts.length, 0);
    assert.equal((await call("POST", `/oc/sheets/conflicts/${s.conflicts[0].id}`, admin, { keep })).status, 404);
  }
});
test("a cell somebody edits during the exchange is not overwritten", async () => {
  await db.query("INSERT INTO group_members VALUES ('room-3',$1,false)", [chi]);
  sheet.between = () => sheet.set("People", chi, "Room", "Room 2"); await go();
  assert.equal(sheet.get("People", chi, "Room"), "Room 2"); await go();
  assert.equal((await call("GET", "/oc/sheets", admin)).body.conflicts.length, 1);
});
test("rows sorted, moved and extra columns added keep working", async () => {
  const t = sheet.tabs.get("People")!; t[0].push("Our notes"); t.splice(1, t.length - 1, ...t.slice(1).reverse()); t[sheet.row("People", chi)][t[0].length - 1] = "call her aunt";
  sheet.set("People", chi, "Room", "Room 3"); await go();
  assert.deepEqual(await groupsOf(chi), ["room-3"]); assert.deepEqual(await groupsOf(an), ["bus-1", "room-1"]); assert.equal(sheet.get("People", chi, "Our notes"), "call her aunt");
});
test("a missing column stops that tab only", async () => {
  sheet.tabs.get("People")![0][sheet.col("People", "Room")] = "Zimmer"; sheet.set("Rooms and groups", "room-1", "Capacity", "3"); await go();
  assert.equal((await q1("SELECT capacity FROM groups WHERE id='room-1'")).capacity, 3); assert.deepEqual(await groupsOf(an), ["bus-1", "room-1"]);
  assert.match((await call("GET", "/oc/sheets", admin)).body.lastError, /People: The column "Room" is missing/);
});
test("new rows get an id once, also when writing the id fails; a copied row is not a second person", async () => {
  sheet.add("Rooms and groups", { Kind: "room", Name: "Room 401", Capacity: "3" }); sheet.failWrite = true;
  await assert.rejects(go()); await go(); await go();
  assert.equal((await q1("SELECT count(*)::int AS n FROM groups WHERE name='Room 401'")).n, 1); assert.equal(sheet.tabs.get("Rooms and groups")!.filter((r) => r.includes("Room 401")).length, 1); assert.equal(sheet.get("Rooms and groups", "room-401", "Kind"), "Room");
  sheet.set("People", chi, "Room", "Room 401"); await go(); assert.deepEqual(await groupsOf(chi), ["room-401"]);
  const t = sheet.tabs.get("People")!; t.push([...t[sheet.row("People", chi)]]); await go(); assert.match(t.at(-1)![sheet.col("People", "Sync")], /used twice/);
  sheet.add("People", { Room: "Room 3" }); await go(); assert.match(t.at(-1)![sheet.col("People", "Sync")], /come from the registration/);
});
test("the roster: add, clash, change and remove a shift", async () => {
  const shift = { Day: "28/01/2027", Start: "7:30", End: "12:00", Station: "Gate", Place: "Lobby", Role: "Scan", Person: "minh" };
  sheet.add("Roster", shift); await go(); await go();
  const s = await q1("SELECT * FROM shifts"); assert.equal(s.person_id, minh); assert.equal(timeOf(+s.starts_at), "07:30"); assert.equal(sheet.get("Roster", s.id, "Day"), D2); assert.equal(sheet.get("Roster", s.id, "Person"), "Minh");
  const row = sheet.add("Roster", { ...shift, Station: "Desk" }); await go();
  assert.equal((await q1("SELECT count(*)::int AS n FROM shifts")).n, 1); const t = sheet.tabs.get("Roster")!; assert.match(t[row][sheet.col("Roster", "Sync")], /^Not added yet\./); t.splice(row, 1);
  t.splice(sheet.row("Roster", s.id), 1); await go(); assert.equal((await q1("SELECT count(*)::int AS n FROM shifts")).n, 1, "a deleted row asks first");
  const c = (await call("GET", "/oc/sheets", admin)).body.conflicts[0]; assert.equal(c.sheet, "Removed");
  assert.equal((await call("POST", `/oc/sheets/conflicts/${c.id}`, admin, { keep: "sheet" })).status, 200); assert.equal((await q1("SELECT count(*)::int AS n FROM shifts")).n, 0);
});
test("a person deleted in the sheet stays in the app and comes back", async () => {
  sheet.tabs.get("People")!.splice(sheet.row("People", chi), 1); await go();
  const c = (await call("GET", "/oc/sheets", admin)).body.conflicts[0];
  assert.equal((await call("POST", `/oc/sheets/conflicts/${c.id}`, admin, { keep: "sheet" })).status, 409);
  assert.equal((await call("POST", `/oc/sheets/conflicts/${c.id}`, admin, { keep: "app" })).status, 200); assert.equal(sheet.get("People", chi, "Name"), "Chi");
});
test("more than twenty changes at once wait for a person, who can take or undo them", async () => {
  const ids: string[] = []; for (let i = 0; i < 25; i++) ids.push((await person(`Many ${i}`)).id);
  await go(); const paste = () => { for (const id of ids) sheet.set("People", id, "Track", "A"); };
  const inTrack = async () => (await q1("SELECT count(*)::int AS n FROM group_members WHERE group_id='track-a'")).n, tab = async () => (await call("GET", "/oc/sheets", admin)).body.tabs.find((t: any) => t.name === "People");
  paste(); await go(); await go(); assert.equal(await inTrack(), 0); assert.equal((await tab()).paused.people, 25);
  assert.equal((await call("POST", "/oc/sheets/paused", admin, { tab: "People", take: false })).status, 200); assert.equal(sheet.get("People", ids[0], "Track"), ""); assert.equal((await tab()).paused, null);
  paste(); await go(); assert.equal((await call("POST", "/oc/sheets/paused", admin, { tab: "People", take: true })).status, 200); assert.equal(await inTrack(), 25); assert.equal((await tab()).paused, null);
  sheet.tabs.get("People")!.splice(1); await go(); assert.equal((await tab()).paused.kind, "missing");
  assert.equal((await call("POST", "/oc/sheets/paused", admin, { tab: "People", take: true })).status, 409); assert.equal((await call("POST", "/oc/sheets/paused", admin, { tab: "People", take: false })).status, 200);
  assert.equal(sheet.get("People", ids[3], "Track"), "A"); assert.equal(await inTrack(), 25);
});
test("agenda edits in the sheet wait for Publish", async () => {
  sheet.set("Agenda", "open", "Start", "9:30 AM"); sheet.add("Agenda", { Day: D2, Start: "10:30", End: "11:00", Title: "Extra talk", Place: "Hall" }); await go();
  assert.equal(timeOf(+(await q1("SELECT starts_at FROM agenda_items WHERE id='open'")).starts_at), "09:00"); assert.match(sheet.get("Agenda", "open", "Sync"), /Waits for Publish/);
  await go(); const d = (await call("GET", "/oc/agenda/draft", desk)).body; assert.equal(d.changes.length, 2); assert.equal(d.items.length, 2);
  assert.equal((await call("GET", "/oc/agenda/draft", plain)).status, 403);
  assert.deepEqual(d.changes.find((c: any) => !c.isNew).fields, [{ label: "Start", from: "09:00", to: "09:30" }]);
  const r = await call("POST", "/oc/agenda/import", desk, { version: d.version, items: d.items, preview: false }); assert.equal(r.status, 200, JSON.stringify(r.body)); await go();
  assert.equal((await call("GET", "/oc/agenda/draft", desk)).body.changes.length, 0); assert.equal(sheet.get("Agenda", "open", "Sync"), ""); assert.equal(sheet.get("Agenda", "28-extra-talk", "Sync"), ""); assert.equal(sheet.get("Agenda", "open", "Start"), "09:30");
  sheet.set("Agenda", "open", "Title", "Closing"); await go();
  assert.equal((await call("POST", "/oc/agenda/draft/drop", desk, { id: "open" })).status, 200); assert.equal(sheet.get("Agenda", "open", "Title"), "Opening"); assert.equal((await call("GET", "/oc/agenda/draft", desk)).body.changes.length, 0);
});
test("dropping a session proposed in the sheet does not bring it back", async () => {
  sheet.add("Agenda", { Day: D2, Start: "10:30", End: "11:00", Title: "Extra talk", Place: "Hall" }); await go();
  assert.equal((await call("POST", "/oc/agenda/draft/drop", desk, { id: "28-extra-talk" })).status, 200); await go();
  assert.equal((await call("GET", "/oc/agenda/draft", desk)).body.changes.length, 0); assert.match(sheet.get("Agenda", "28-extra-talk", "Sync"), /delete it/);
});
test("Google down: the app says so, keeps working and catches up", async () => {
  sheet.down = true; await assert.rejects(go());
  assert.match((await call("GET", "/oc/sheets", admin)).body.lastError, /cannot be reached/); assert.equal((await call("POST", "/oc/sheets/sync", admin)).status, 502);
  await db.query("INSERT INTO group_members VALUES ('room-3',$1,false)", [chi]); sheet.down = false; assert.equal((await call("POST", "/oc/sheets/sync", admin)).status, 200);
  assert.equal(sheet.get("People", chi, "Room"), "Room 3"); assert.equal((await call("GET", "/oc/sheets", admin)).body.lastError, null);
});
test("only admin and logistics see the exchange", async () => {
  for (const [m, p] of [["GET", "/oc/sheets"], ["POST", "/oc/sheets/sync"], ["POST", `/oc/sheets/conflicts/${crypto.randomUUID()}`], ["POST", "/oc/sheets/paused"]]) assert.equal((await call(m, p, plain)).status, 403, p);
});
test("the CSV files of a local trial keep commas, quotes and line breaks", () => {
  assert.deepEqual(parseCsv('\uFEFF"a, b","say ""hi""","two\nlines"\n"1","",""\n'), [["a, b", 'say "hi"', "two\nlines"], ["1", "", ""]]);
});
test("days, times and ids as people type them", () => {
  for (const v of ["2027-01-28", "28/1", "28/01/2027", "1/28/2027", "28 Jan", "Thu, 28 January 2027"]) assert.equal(readDay(v), D2, v);
  for (const v of ["31/2/2027", "soon", ""]) assert.throws(() => readDay(v));
  for (const [v, w] of [["9:05", "09:05"], ["9:05 PM", "21:05"], ["12:00 AM", "00:00"], ["14h30", "14:30"], ["09:05:00", "09:05"]]) assert.equal(readTime(v), w);
  for (const v of ["24:00", "13:00 PM", "9"]) assert.throws(() => readTime(v));
  assert.equal(freeId("Phòng Đôi", (x) => x === "phong-doi"), "phong-doi-2");
});
