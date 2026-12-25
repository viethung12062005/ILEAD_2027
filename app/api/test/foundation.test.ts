/* Foundation fault tests: every fault in the spec has a dedicated test here. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import net from "node:net";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { createDb, migrate, type Db } from "../src/platform/db.ts";
import { websiteLogin } from "../src/platform/website.ts";
import { syncParticipants } from "../src/modules/participants.ts";
import { APP_CLOSES, at } from "../../shared/conference.ts";
import type { Bootstrap } from "../../shared/types.ts";

const url = process.env.TEST_DATABASE_URL || "postgres://ilead:ilead@127.0.0.1:5433/ilead_test";
const tag = crypto.randomBytes(4).toString("hex");
const site = createDb(url, `fnd_site_${tag}`, "public", 2);
const db: Db = createDb(url, `fnd_${tag}`, site.schema);
const codes = new Map<string, string>();
let base = "", port = 0, server: http.Server;
let websiteServer: http.Server, websiteBase = "", websiteMode: "ok" | "429" = "ok";
const T = at("2027-01-28", "08:20");

const call = async (method: string, path: string, o: { cookie?: string; body?: unknown; now?: number } = {}) => {
  const res = await fetch(`${base}/api/app${path}`, {
    method,
    headers: {
      "X-Demo-Now": String(o.now ?? T),
      ...(method === "GET" ? {} : { "Content-Type": "application/json" }),
      ...(o.cookie ? { Cookie: o.cookie } : {})
    },
    body: method === "GET" ? undefined : JSON.stringify(o.body ?? {})
  });
  const txt = await res.text();
  return { status: res.status, body: txt ? JSON.parse(txt) : null, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "" };
};

const rawHttp = (rawRequest: string): Promise<string> => new Promise((resolve, reject) => {
  const sock = net.connect(port, "127.0.0.1", () => sock.write(rawRequest));
  sock.setTimeout(5000, () => { sock.destroy(); reject(new Error("rawHttp timeout")); });
  const chunks: Buffer[] = [];
  sock.on("data", (c) => chunks.push(c));
  sock.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  sock.on("error", reject);
});

const signIn = async (email: string) => {
  await call("POST", "/auth/code", { body: { email } });
  for (let i = 0; i < 50 && !codes.has(email); i++) await new Promise((r) => setTimeout(r, 5));
  const r = await call("POST", "/auth/verify", { body: { email, code: codes.get(email) } });
  codes.delete(email);
  assert.equal(r.status, 200);
  return r.cookie;
};

const boot = async (cookie: string, now?: number): Promise<Bootstrap> => (await call("GET", "/bootstrap", { cookie, now })).body;

const register = async (code: string, email: string, o: { name?: string; pkg?: string; half?: string; status?: string; members?: { name: string; email: string }[] } = {}) => {
  const { name = `Lead ${code}`, pkg = "full", half = null, status = "PAID", members = [] } = o;
  await site.query(
    `INSERT INTO registrations (code,email,name,phone,items_json,amount,status,created_at,expires_at,package_id,half_choice) VALUES ($1,$2,$3,'0900000000','[]',1,$4,now(),now(),$5,$6)`,
    [code, email, name, status, pkg, half]
  );
  const person = (n: string, e: string) => ({ full_name: n, email: e, entity: "Danang", food_preference: "Vegetarian" });
  await site.query("INSERT INTO registration_forms (registration_code,email,data_json,created_at) VALUES ($1,$2,$3,now())",
    [code, email, JSON.stringify({ ...person(name, email), members: members.map((m) => person(m.name, m.email)) })]);
  for (const [i, m] of members.entries()) await site.query("INSERT INTO registration_members VALUES ($1,$2,$3,$4)", [code, i + 2, m.email, `k${i}`]);
};

let full = "", half1 = "", half2 = "", ownerOc = "", deleOc = "", flOc = "";

before(async () => {
  await migrate(site, fileURLToPath(new URL("../../../backend/migrations", import.meta.url)));
  await migrate(db, process.env.MIGRATIONS_DIR || fileURLToPath(new URL("../migrations", import.meta.url)));

  websiteServer = http.createServer(async (req, res) => {
    const parts: Buffer[] = [];
    for await (const c of req) parts.push(c);
    const body = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}");
    if (websiteMode === "429") {
      res.writeHead(429, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "rate_limited" }));
      return;
    }
    if (body.password !== "right") { res.writeHead(401).end(); return; }
    const roles: Record<string, string> = { owner: "owner", dele: "dele", fl: "fl", promo: "promo" };
    const role = roles[body.email] ?? "dele";
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ user: { name: body.email, role } }));
  });
  await new Promise<void>((r) => websiteServer.listen(0, "127.0.0.1", r));
  websiteBase = `http://127.0.0.1:${(websiteServer.address() as AddressInfo).port}`;

  await register("FND01", "full@example.com", { name: "Full Person" });
  await register("FND02", "half1@example.com", { name: "Half One", pkg: "half", half: "half1" });
  await register("FND03", "half2@example.com", { name: "Half Two", pkg: "half", half: "half2" });
  await register("FND04", "night@example.com", { name: "Night Guest", pkg: "night" });
  await register("FND05", "left@example.com", { name: "Left Person" });
  await syncParticipants(db);

  await db.query("INSERT INTO groups (id,kind,name) VALUES ('track-a','track','Track A'),('track-b','track','Track B')");
  await db.query("INSERT INTO agenda_items (id,starts_at,ends_at,title,place,kind,audience,late_after_min) VALUES ('open',$1,$2,'Opening','Hall','plenary','{all}',5)",
    [new Date(at("2027-01-28", "08:30")), new Date(at("2027-01-28", "09:15"))]);

  server = createApp({
    db, secureCookie: false, demoClock: true,
    sendCode: async (e, c) => void codes.set(e, c),
    checkOc: websiteLogin(websiteBase)
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;

  full = await signIn("full@example.com");
  half1 = await signIn("half1@example.com");
  half2 = await signIn("half2@example.com");
  ownerOc = (await call("POST", "/auth/oc", { body: { user: "owner", password: "right" } })).cookie;
  deleOc = (await call("POST", "/auth/oc", { body: { user: "dele", password: "right" } })).cookie;
  flOc = (await call("POST", "/auth/oc", { body: { user: "fl", password: "right" } })).cookie;
});

after(async () => {
  await new Promise((r) => server?.close(r));
  await new Promise((r) => websiteServer?.close(r));
  await db.query(`DROP SCHEMA ${db.schema} CASCADE`);
  await site.query(`DROP SCHEMA ${site.schema} CASCADE`);
  await db.close();
  await site.close();
});

test("1. http: malformed targets (GET //, bad percent encoding) and NUL characters return 400", async () => {
  const r1 = await rawHttp("GET // HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
  assert.match(r1, /^HTTP\/1\.1 400 /);
  const r2 = await rawHttp("GET /api/app/%E0%A4%A HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
  assert.match(r2, /^HTTP\/1\.1 400 /);
  assert.equal((await call("GET", "/health")).status, 200);
  const r3 = await call("PUT", `/notes/${crypto.randomUUID()}`, { cookie: full, body: { kind: "reflection", text: "bad\0text" } });
  assert.equal(r3.status, 400);
  const r4 = await call("POST", "/auth/code", { body: { email: "full\0@example.com" } });
  assert.equal(r4.status, 400);
});

test("2. scans: one bad item refuses only that item with reason; future clock clamped before range check", async () => {
  const personId = (await boot(full)).person.id;
  const goodId = crypto.randomUUID(), futureId = crypto.randomUUID(), unknownCpId = crypto.randomUUID();
  const now = at("2027-01-28", "08:40");
  const r = await call("POST", "/oc/scans", {
    cookie: deleOc, now,
    body: {
      scans: [
        { id: "not-a-uuid", checkpoint: "arrival", personId, at: now, device: "A" },
        { id: unknownCpId, checkpoint: "session:nope", personId, at: now, device: "A" },
        { id: goodId, checkpoint: "arrival", personId, at: now - 60_000, device: "A" },
        { id: futureId, checkpoint: "session:open", personId, at: APP_CLOSES + 86_400_000, device: "A" }
      ]
    }
  });
  assert.equal(r.status, 200);
  assert.equal(r.body.results.length, 4);
  assert.equal(r.body.results[0].status, "refused");
  assert.ok(typeof r.body.results[0].reason === "string" && r.body.results[0].reason.length > 0);
  assert.equal(r.body.results[1].status, "refused");
  assert.ok(typeof r.body.results[1].reason === "string" && r.body.results[1].reason.length > 0);
  assert.equal(r.body.results[2].status, "stored");
  assert.equal(r.body.results[3].status, "stored");
  const saved = (await db.query("SELECT at FROM scans WHERE id=$1", [futureId])).rows[0];
  assert.equal(+saved.at, now);
});

test("3. auth + website: 429 on OC login, failure-only limits, parallel send-code lock, sign-out deletes push", async () => {
  websiteMode = "429";
  try {
    const r429 = await call("POST", "/auth/oc", { body: { user: "dele", password: "right" } });
    assert.equal(r429.status, 429);
    assert.ok(typeof r429.body.message === "string" && r429.body.message.length > 0);
  } finally {
    websiteMode = "ok";
  }

  // Parallel send-code leaves exactly one valid code
  const pId = (await boot(full)).person.id;
  await Promise.all([
    call("POST", "/auth/code", { body: { email: "full@example.com" } }),
    call("POST", "/auth/code", { body: { email: "full@example.com" } })
  ]);
  const codeRows = (await db.query("SELECT id FROM login_codes WHERE participant_id=$1 AND kind='email'", [pId])).rows;
  assert.equal(codeRows.length, 1);

  // 210 successful activations behind one IP all succeed (failure-only limiter)
  for (let i = 0; i < 210; i++) {
    const act = await call("POST", "/oc/activation", { cookie: deleOc, body: { personId: pId } });
    assert.equal(act.status, 200);
    const res = await call("POST", "/auth/activate", { body: { code: act.body.code } });
    assert.equal(res.status, 200, `activation ${i} should succeed`);
  }

  // Sign-out removes that device's push subscription when endpoint is sent
  const ep1 = "https://fcm.googleapis.com/fcm/send/dev-1";
  const ep2 = "https://fcm.googleapis.com/fcm/send/dev-2";
  const sess = await signIn("half2@example.com");
  assert.equal((await call("PUT", "/push", { cookie: sess, body: { endpoint: ep1, p256dh: "k1", auth: "a1" } })).status, 200);
  assert.equal((await call("PUT", "/push", { cookie: sess, body: { endpoint: ep2, p256dh: "k2", auth: "a2" } })).status, 200);
  assert.equal((await call("POST", "/auth/out", { cookie: sess, body: { endpoint: ep1 } })).status, 200);
  const subs = (await db.query("SELECT endpoint FROM push_subscriptions WHERE endpoint = ANY($1)", [[ep1, ep2]])).rows.map((r) => r.endpoint);
  assert.deepEqual(subs, [ep2]);
});

test("4. sync: manual withdrawal kept, ARRIVED kept, email/name change creates pending decision", async () => {
  // Manual withdrawal is never overwritten by sync
  await register("FNDMAN", "manual@example.com", { name: "Manual Person" });
  await syncParticipants(db);
  await db.query("UPDATE participants SET state='WITHDRAWN', manual_withdrawal=true WHERE email='manual@example.com'");
  await syncParticipants(db);
  assert.equal((await db.query("SELECT state FROM participants WHERE email='manual@example.com'")).rows[0].state, "WITHDRAWN");

  // ARRIVED person is never withdrawn by sync even when registration is cancelled
  await register("FNDARR", "arrived@example.com", { name: "Arrived Person" });
  await syncParticipants(db);
  await db.query("UPDATE participants SET state='ARRIVED' WHERE email='arrived@example.com'");
  await site.query("UPDATE registrations SET status='CANCELLED' WHERE code='FNDARR'");
  await syncParticipants(db);
  assert.equal((await db.query("SELECT state FROM participants WHERE email='arrived@example.com'")).rows[0].state, "ARRIVED");

  // Email change creates pending decision: "same_person" keeps id, scans, groups, QR
  await register("FNDSAME", "same1@example.com", { name: "Same Person" });
  await syncParticipants(db);
  const pSame = (await db.query("SELECT id, pass_token FROM participants WHERE email='same1@example.com'")).rows[0];
  await db.query("INSERT INTO group_members VALUES ('track-a', $1, true)", [pSame.id]);
  await site.query("UPDATE registrations SET email='same2@example.com' WHERE code='FNDSAME'");
  const syncRes1 = await syncParticipants(db);
  assert.ok(syncRes1.pending >= 1);
  // Still old email until OC decides
  assert.equal((await db.query("SELECT email FROM participants WHERE id=$1", [pSame.id])).rows[0].email, "same1@example.com");
  const list1 = await call("GET", "/oc/sync/decisions", { cookie: deleOc });
  assert.equal(list1.status, 200);
  const dec1 = list1.body.decisions.find((d: any) => d.sourceCode === "FNDSAME");
  assert.ok(dec1);
  // fl does not have `people` duty -> 403
  assert.equal((await call("POST", `/oc/sync/decisions/${dec1.id}`, { cookie: flOc, body: { decision: "same_person" } })).status, 403);
  const ans1 = await call("POST", `/oc/sync/decisions/${dec1.id}`, { cookie: deleOc, body: { decision: "same_person" } });
  assert.equal(ans1.status, 200);
  const pSameAfter = (await db.query("SELECT id, email, pass_token FROM participants WHERE id=$1", [pSame.id])).rows[0];
  assert.equal(pSameAfter.email, "same2@example.com");
  assert.equal(pSameAfter.pass_token, pSame.pass_token);

  // Name change creates pending decision: "substitute" withdraws old, new inherits groups without leader, old session ends
  await register("FNDSUB", "sub1@example.com", { name: "Sub Old" });
  await syncParticipants(db);
  const oldCookie = await signIn("sub1@example.com");
  const pSub = (await db.query("SELECT id, pass_token FROM participants WHERE email='sub1@example.com'")).rows[0];
  await db.query("INSERT INTO group_members VALUES ('track-b', $1, true)", [pSub.id]);
  await site.query("UPDATE registrations SET email='sub2@example.com', name='Sub New' WHERE code='FNDSUB'");
  await site.query("UPDATE registration_forms SET email='sub2@example.com', data_json=$1 WHERE registration_code='FNDSUB'",
    [JSON.stringify({ full_name: "Sub New", email: "sub2@example.com", entity: "Danang", food_preference: "Vegetarian", members: [] })]);
  await syncParticipants(db);
  const list2 = await call("GET", "/oc/sync/decisions", { cookie: deleOc });
  const dec2 = list2.body.decisions.find((d: any) => d.sourceCode === "FNDSUB");
  assert.ok(dec2);
  const ans2 = await call("POST", `/oc/sync/decisions/${dec2.id}`, { cookie: deleOc, body: { decision: "substitute" } });
  assert.equal(ans2.status, 200);
  assert.equal((await call("GET", "/bootstrap", { cookie: oldCookie })).status, 401);
  const pNew = (await db.query("SELECT id, email, pass_token FROM participants WHERE email='sub2@example.com'")).rows[0];
  assert.notEqual(pNew.id, pSub.id);
  assert.notEqual(pNew.pass_token, pSub.pass_token);
  const grp = (await db.query("SELECT group_id, leader FROM group_members WHERE participant_id=$1", [pNew.id])).rows;
  assert.deepEqual(grp, [{ group_id: "track-b", leader: false }]);
});

test("5. team import: new group kinds, isolated per kind, code+position match, reject 2 rooms/capacity/collision", async () => {
  // Import bus_out and commission using code+position and email
  const imp1 = await call("POST", "/oc/import", {
    cookie: deleOc,
    body: {
      rows: [
        { code: "FND01", position: 1, kind: "bus_out", group: "Bus 1", capacity: 2 },
        { email: "full@example.com", kind: "commission", group: "Commission Alpha" }
      ]
    }
  });
  assert.equal(imp1.status, 200);
  // Import bus_return leaves bus_out intact
  const imp2 = await call("POST", "/oc/import", {
    cookie: deleOc,
    body: { rows: [{ code: "FND01", position: 1, kind: "bus_return", group: "Bus Return 1" }] }
  });
  assert.equal(imp2.status, 200);
  const kinds = (await boot(full)).groups.map((g) => g.kind);
  assert.ok(kinds.includes("bus_out"));
  assert.ok(kinds.includes("bus_return"));
  assert.ok(kinds.includes("commission"));

  // Reject two rooms for one person
  const twoRooms = await call("POST", "/oc/import", {
    cookie: deleOc,
    body: {
      rows: [
        { email: "full@example.com", kind: "room", group: "Room 501" },
        { email: "full@example.com", kind: "room", group: "Room 502" }
      ]
    }
  });
  assert.equal(twoRooms.status, 400);
  assert.ok(Array.isArray(twoRooms.body.errors) && twoRooms.body.errors.length >= 1);

  // Reject over-capacity group
  const overCap = await call("POST", "/oc/import", {
    cookie: deleOc,
    body: {
      rows: [
        { email: "full@example.com", kind: "room", group: "Room Cap", capacity: 2 },
        { email: "half1@example.com", kind: "room", group: "Room Cap", capacity: 2 },
        { email: "half2@example.com", kind: "room", group: "Room Cap", capacity: 2 }
      ]
    }
  });
  assert.equal(overCap.status, 400);
  assert.ok(Array.isArray(overCap.body.errors) && overCap.body.errors.length === 1);
  assert.equal(overCap.body.errors[0].row, 3);

  // Reject name collision (different names with same slug)
  const collide = await call("POST", "/oc/import", {
    cookie: deleOc,
    body: {
      rows: [
        { email: "full@example.com", kind: "tribe", group: "Sun Tribe" },
        { email: "half1@example.com", kind: "tribe", group: "Sun-Tribe" }
      ]
    }
  });
  assert.equal(collide.status, 400);
  assert.ok(Array.isArray(collide.body.errors) && collide.body.errors.length >= 1);
});

test("6. oc: notices only to expected & present, rollback notifies and handles empty agenda, dynamic late/onTime", async () => {
  await db.query("UPDATE participants SET state='LEFT' WHERE email='left@example.com'");
  // Before shift: full checked in at 08:40 (late for 08:30 + 5m = 08:35)
  const attBefore = (await call("GET", "/oc/attendance/session:open", { cookie: deleOc })).body;
  assert.equal(attBefore.late, 1);
  assert.equal(attBefore.onTime, 0);

  // Shift open by +15m -> starts 08:45, lateAt 08:50
  const pub = await call("POST", "/oc/agenda/publish", {
    cookie: deleOc,
    body: { itemId: "open", minutes: 15, following: false, reason: "Bus delay", version: 0 }
  });
  assert.equal(pub.status, 200);
  // Now 08:40 is ON TIME!
  const attAfter = (await call("GET", "/oc/attendance/session:open", { cookie: deleOc })).body;
  assert.equal(attAfter.onTime, 1);
  assert.equal(attAfter.late, 0);

  // Notice reached full & half1, NOT half2 (not present Day 2) and NOT left
  assert.ok((await boot(full)).messages.some((m) => /Bus delay/.test(m.body)));
  assert.ok((await boot(half1)).messages.some((m) => /Bus delay/.test(m.body)));
  assert.ok(!(await boot(half2)).messages.some((m) => /Bus delay/.test(m.body)));
  const leftId = (await db.query("SELECT id FROM participants WHERE email='left@example.com'")).rows[0].id;
  const msgs = (await db.query("SELECT audience FROM messages WHERE body LIKE '%Bus delay%'")).rows;
  assert.ok(!msgs[0].audience.includes(`person:${leftId}`));

  // Rollback notifies affected present people and does not fail on empty agenda
  await db.query("DELETE FROM agenda_items");
  const rb = await call("POST", "/oc/agenda/rollback", { cookie: deleOc, body: { version: 1, current: 1 } });
  assert.equal(rb.status, 200);
  assert.ok((await boot(full)).messages.some((m) => m.title === "Agenda restored"));
  assert.ok(!(await boot(half2)).messages.some((m) => m.title === "Agenda restored"));
});

test("7. OC identity & duties: oc_accounts, role mapping, delegate OC session, only admin changes duties", async () => {
  // Check oc_accounts rows created for owner, dele, fl
  const accs = (await db.query("SELECT a.oc_name, a.duties, p.kind FROM oc_accounts a JOIN participants p ON p.id=a.participant_id ORDER BY a.oc_name")).rows;
  const byName = new Map(accs.map((a) => [a.oc_name, a]));
  assert.equal(byName.get("owner")?.kind, "oc");
  assert.ok(byName.get("owner")?.duties.includes("admin"));
  assert.equal(byName.get("dele")?.kind, "oc");
  assert.ok(!byName.get("dele")?.duties.includes("admin"));
  assert.ok(byName.get("dele")?.duties.includes("people"));
  assert.deepEqual([...(byName.get("fl")?.duties ?? [])].sort(), ["finance", "merch", "scan"]);

  // fl can scan, cannot send messages
  assert.equal((await call("GET", "/oc/checkpoints", { cookie: flOc })).status, 200);
  assert.equal((await call("POST", "/oc/messages", { cookie: flOc, body: { audience: ["all"], preview: true } })).status, 403);

  // Create an OC participant who signs in via delegate flow (email code)
  const ocPartId = (await db.query(
    `INSERT INTO participants (name,email,committee,kind,duties,pass_token,hello_token)
     VALUES ('OC Delegate','ocdel@example.com','Hanoi','oc','{messages}','tok-ocdel-p-123456789012','tok-ocdel-h-123456789012') RETURNING id`
  )).rows[0].id;
  const ocDelCookie = await signIn("ocdel@example.com");
  assert.equal((await call("POST", "/oc/messages", { cookie: ocDelCookie, body: { audience: ["all"], preview: true } })).status, 200);
  assert.equal((await call("GET", "/oc/checkpoints", { cookie: ocDelCookie })).status, 403);

  // Only admin can change duties: dele -> 403, owner -> 200
  assert.equal((await call("PUT", `/oc/people/${ocPartId}/duties`, { cookie: deleOc, body: { duties: ["scan"] } })).status, 403);
  assert.equal((await call("PUT", `/oc/people/${ocPartId}/duties`, { cookie: ownerOc, body: { duties: ["scan"] } })).status, 200);
  assert.equal((await call("GET", "/oc/checkpoints", { cookie: ocDelCookie })).status, 200);
  assert.equal((await call("POST", "/oc/messages", { cookie: ocDelCookie, body: { audience: ["all"], preview: true } })).status, 403);
});

test("8. me: messages filtered in SQL before limit; roommates only when nights overlap", async () => {
  // Insert a message for full, then 120 newer messages for track-b
  await db.query("INSERT INTO messages (title,body,audience,at,author) VALUES ('Keep Me','Important','{all}',$1,'OC')", [new Date(T - 200_000)]);
  for (let i = 0; i < 120; i++) {
    await db.query("INSERT INTO messages (title,body,audience,at,author) VALUES ($1,'Noise','{track-b}',$2,'OC')", [`Noise ${i}`, new Date(T - 100_000 + i * 100)]);
  }
  assert.ok((await boot(full)).messages.some((m) => m.title === "Keep Me"));

  // Roommates only when nights overlap
  await db.query("INSERT INTO groups (id,kind,name) VALUES ('room-overlap','room','Room Overlap')");
  const ids = (await db.query("SELECT email, id FROM participants WHERE email IN ('full@example.com','half1@example.com','half2@example.com')")).rows;
  for (const r of ids) await db.query("INSERT INTO group_members VALUES ('room-overlap', $1, false)", [r.id]);
  const mates = async (c: string) => (await boot(c)).groups.find((g) => g.id === "room-overlap")!.members.map((m) => m.name).sort();
  assert.deepEqual(await mates(half1), ["Full Person", "Half One"]);
  assert.deepEqual(await mates(half2), ["Full Person", "Half Two"]);
  assert.deepEqual(await mates(full), ["Full Person", "Half One", "Half Two"]);
});

test("9. db: migrate does not run CREATE SCHEMA when schema already exists", async () => {
  const ran: string[] = [];
  const wrapped: Db = {
    ...db,
    query: (sql, params) => {
      ran.push(sql);
      return db.query(sql, params);
    }
  };
  await migrate(wrapped, process.env.MIGRATIONS_DIR || fileURLToPath(new URL("../migrations", import.meta.url)));
  assert.ok(!ran.some((s) => /CREATE\s+SCHEMA/i.test(s)), `Should not run CREATE SCHEMA when schema exists, ran: ${ran.join("; ")}`);
});
