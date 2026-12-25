/* Release support (design/app/RELEASE.md sections 2, 6, 7, 8): pages, health, errors, shutdown, flags, experiments, update rules. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { createDb, migrate, type Db } from "../src/platform/db.ts";
import { createServer, route, shutdown } from "../src/platform/http.ts";
import { loadStatic } from "../src/platform/static.ts";
import { releaseRoutes, scrub } from "../src/modules/release.ts";
import { assign, between, newcombe, paired, type Seen } from "../src/modules/experiments.ts";
import { syncParticipants } from "../src/modules/participants.ts";
import { addShown, older, parseSaved, reporter, type ErrorReport } from "../../web/src/lib/saved.ts";
import { at } from "../../shared/conference.ts";

const url = process.env.TEST_DATABASE_URL || "postgres://ilead:ilead@127.0.0.1:5433/ilead_test";
const tag = crypto.randomBytes(4).toString("hex"), site = createDb(url, `reltest_site_${tag}`, "public", 2), db: Db = createDb(url, `reltest_${tag}`, site.schema);
const codes = new Map<string, string>(), T = at("2027-01-28", "08:20");
let base = "", server: http.Server;

const listen = async (s: http.Server) => { await new Promise<void>((r) => s.listen(0, "127.0.0.1", r)); return `http://127.0.0.1:${(s.address() as AddressInfo).port}`; };
const close = (s: http.Server) => new Promise((r) => { s.close(r); s.closeAllConnections(); });
const call = async (method: string, p: string, o: { cookie?: string; body?: unknown; now?: number; etag?: string } = {}) => {
  const res = await fetch(`${base}/api/app${p}`, {
    method, headers: { "X-Demo-Now": String(o.now ?? T), ...(method === "GET" ? {} : { "Content-Type": "application/json" }), ...(o.cookie ? { Cookie: o.cookie } : {}), ...(o.etag ? { "If-None-Match": o.etag } : {}) },
    body: method === "GET" ? undefined : JSON.stringify(o.body ?? {})
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, cookie: res.headers.get("set-cookie")?.split(";")[0] ?? "", etag: res.headers.get("etag") ?? "" };
};
/* Collects what is written to the error log while `run` runs. */
const logged = async (run: () => Promise<unknown>) => {
  const lines: string[] = [], original = console.error;
  console.error = (...a: unknown[]) => void lines.push(a.join(" "));
  try { await run(); } finally { console.error = original; }
  return lines;
};

let full = "", other = "", ocCookie = "", owner = "", fullId = "";
before(async () => {
  await migrate(site, fileURLToPath(new URL("../../../backend/migrations", import.meta.url)));
  await migrate(db, process.env.MIGRATIONS_DIR || fileURLToPath(new URL("../migrations", import.meta.url)));
  for (let i = 0; i < 24; i++) {
    const code = `REL${i}`, email = `p${i}@x.test`;
    await site.query(`INSERT INTO registrations (code,email,name,phone,items_json,amount,status,created_at,expires_at,package_id,half_choice) VALUES ($1,$2,$3,'0900000000','[]',1,'PAID',now(),now(),'full',NULL)`, [code, email, `Person ${i}`]);
    await site.query("INSERT INTO registration_forms (registration_code,email,data_json,created_at) VALUES ($1,$2,$3,now())", [code, email, JSON.stringify({ full_name: `Person ${i}`, email, entity: "Danang" })]);
  }
  await syncParticipants(db);
  await db.query("INSERT INTO groups (id,kind,name) VALUES ('track-a','track','A'),('room-1','room','1')");
  server = createApp({ db, secureCookie: false, demoClock: true, appVersion: "1.2.0", minVersion: "1.1.0", sendCode: async (e, c) => void codes.set(e, c), checkOc: async (u) => ({ name: u, role: u === "owner" ? "owner" : "dele" }) });
  base = await listen(server);
  const signIn = async (email: string) => {
    await call("POST", "/auth/code", { body: { email } });
    for (let i = 0; i < 50 && !codes.has(email); i++) await new Promise((r) => setTimeout(r, 5));
    return (await call("POST", "/auth/verify", { body: { email, code: codes.get(email) } })).cookie;
  };
  full = await signIn("p0@x.test");
  other = await signIn("p1@x.test");
  ocCookie = (await call("POST", "/auth/oc", { body: { user: "dele", password: "x" } })).cookie;
  owner = (await call("POST", "/auth/oc", { body: { user: "owner", password: "x" } })).cookie;
  fullId = (await db.query("SELECT id FROM participants WHERE email='p0@x.test'")).rows[0].id;
});
after(async () => {
  if (server) await close(server);
  await db.query(`DROP SCHEMA ${db.schema} CASCADE`); await site.query(`DROP SCHEMA ${site.schema} CASCADE`);
  await db.close(); await site.close();
});

test("static: types, caching, ETag, HEAD, fallback, security headers, no traversal", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "il27-web-")), dir = path.join(root, "dist");
  await fs.mkdir(path.join(dir, "assets"), { recursive: true });
  await fs.writeFile(path.join(root, "secret.txt"), "TOP-SECRET");
  for (const [f, body] of [["index.html", "<!doctype html><p>app</p>"], ["sw.js", "//sw"], ["manifest.webmanifest", "{}"], ["icon.png", "png"], ["assets/a-1.js", "let a"]]) await fs.writeFile(path.join(dir, f), body);
  const s = createServer([], { demoClock: false, trustProxy: false, web: await loadStatic(dir, { secure: true }) });
  const at0 = await listen(s);
  try {
    const page = await fetch(`${at0}/agenda`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /app/);
    assert.equal(page.headers.get("content-type"), "text/html; charset=utf-8");
    assert.equal(page.headers.get("cache-control"), "no-cache");
    const csp = page.headers.get("content-security-policy")!;
    assert.match(csp, /default-src 'self'/); assert.match(csp, /frame-ancestors 'none'/); assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/);
    assert.equal(page.headers.get("referrer-policy"), "same-origin");
    assert.match(page.headers.get("permissions-policy")!, /camera=\(self\)/);
    assert.match(page.headers.get("strict-transport-security")!, /max-age=\d+/);
    assert.match(page.headers.get("x-robots-tag")!, /noindex/);
    assert.equal(page.headers.get("x-content-type-options"), "nosniff");
    assert.equal((await fetch(`${at0}/`, { headers: { "If-None-Match": page.headers.get("etag")! } })).status, 304);
    const asset = await fetch(`${at0}/assets/a-1.js`);
    assert.match(asset.headers.get("cache-control")!, /max-age=31536000.*immutable/);
    assert.match(asset.headers.get("content-type")!, /javascript/);
    for (const f of ["/sw.js", "/manifest.webmanifest"]) assert.equal((await fetch(at0 + f)).headers.get("cache-control"), "no-cache");
    assert.match((await fetch(`${at0}/icon.png`)).headers.get("cache-control")!, /max-age=86400/);
    const head = await fetch(`${at0}/assets/a-1.js`, { method: "HEAD" });
    assert.equal(head.status, 200); assert.equal(await head.text(), ""); assert.equal(head.headers.get("content-length"), "5");
    assert.equal((await fetch(`${at0}/assets/gone.js`)).status, 404);
    assert.equal((await fetch(`${at0}/`, { method: "POST" })).status, 405);
    for (const bad of ["/../secret.txt", "/%2e%2e/secret.txt", "/assets/..%2f..%2fsecret.txt", "/..%5csecret.txt"]) {
      const answer = await new Promise<string>((ok, fail) => {
        const parts: Buffer[] = [], sock = net.connect((s.address() as AddressInfo).port, "127.0.0.1", () => sock.write(`GET ${bad} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
        sock.on("data", (c) => parts.push(c)); sock.on("end", () => ok(Buffer.concat(parts).toString())); sock.on("error", fail);
      });
      assert.doesNotMatch(answer, /TOP-SECRET/, bad);
    }
  } finally { await close(s); await fs.rm(root, { recursive: true }); }
});

test("health works without the database, ready needs it, and logs carry no personal data", async () => {
  const broken = { query: async () => { throw new Error("password of nam@example.com failed"); } } as unknown as Db;
  const s = createServer([...releaseRoutes(broken, "9.9"), route("POST", "/boom/:id", async () => { throw new TypeError("Nam nam@example.com tok_123"); })], { demoClock: false, trustProxy: false, version: "9.9" });
  const at0 = await listen(s);
  try {
    assert.deepEqual(await (await fetch(`${at0}/api/app/health`)).json(), { ok: true, version: "9.9" });
    const lines = await logged(async () => {
      assert.equal((await fetch(`${at0}/api/app/ready`)).status, 503);
      const r = await fetch(`${at0}/api/app/boom/SECRETID?email=nam@example.com`, { method: "POST", headers: { "Content-Type": "application/json", "X-Request-Id": "req-12345678" }, body: '{"name":"Nam"}' });
      assert.equal(r.status, 500); assert.equal(r.headers.get("x-request-id"), "req-12345678");
    });
    assert.equal(lines.length, 2);
    const line = JSON.parse(lines[1]);
    assert.deepEqual([line.event, line.requestId, line.method, line.route, line.version, line.error], ["request_failed", "req-12345678", "POST", "/api/app/boom/:id", "9.9", "TypeError"]);
    assert.doesNotMatch(lines.join(), /nam@|Nam|SECRETID|tok_123/);
    const odd = await fetch(`${at0}/api/app/health`, { headers: { "X-Request-Id": "bad id!" } });
    assert.notEqual(odd.headers.get("x-request-id"), "bad id!");
  } finally { await close(s); }
  assert.deepEqual((await call("GET", "/ready")).body, { ok: true, version: "1.2.0" });
});

test("client errors: signed out, strict, scrubbed, limited", async () => {
  assert.equal(scrub("fail for nam.a@example.com at /x?token=abc#frag"), "fail for [email] at /x");
  assert.equal(scrub("t=Zk3_9aQx7LmP0vR5tY2wB8nC and +84 912 345 678"), "[token] and [number]");
  assert.doesNotMatch(scrub('Unexpected token in "my private note" id 3f2b8c1e-9d4a-4e6b-8a7c-1f2e3d4c5b6a nam%40x.vn'), /private note|3f2b8c1e|nam/);
  const good = { version: "1.2.0", kind: "error", message: "TypeError: x for a@b.co", where: "/assets/a.js:1:2" };
  const lines = await logged(async () => assert.equal((await call("POST", "/client-errors", { body: good })).status, 204));
  const line = JSON.parse(lines[0]);
  assert.deepEqual([line.event, line.version, line.kind, line.message], ["client_error", "1.2.0", "error", "TypeError: x for [email]"]);
  for (const body of [{ ...good, extra: 1 }, { ...good, kind: "other" }, { ...good, message: "x".repeat(301) }, { ...good, version: "a b" }]) assert.equal((await call("POST", "/client-errors", { body })).status, 400);
  assert.equal((await call("POST", "/client-errors", { body: { ...good, where: "x".repeat(5000) } })).status, 413);
  const s = createServer(releaseRoutes(db, "1", { perIp: 2, total: 3 }), { demoClock: false, trustProxy: true });
  const at0 = await listen(s);
  try {
    const send = async (ip: string) => (await fetch(`${at0}/api/app/client-errors`, { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: JSON.stringify(good) })).status;
    await logged(async () => assert.deepEqual([await send("10.0.0.1"), await send("10.0.0.1"), await send("10.0.0.1"), await send("10.0.0.2"), await send("10.0.0.3")], [204, 204, 429, 204, 429]));
  } finally { await close(s); }
});

test("a raw answer is a download with a safe name, no cache and no ETag", async () => {
  const s = createServer([route("GET", "/file", async () => ({ raw: { type: "text/csv; charset=utf-8", text: "a,b\n", filename: 'đơn"\r\nX-Evil: 1.csv' } }))], { demoClock: false, trustProxy: false });
  const at0 = await listen(s);
  try {
    const r = await fetch(`${at0}/api/app/file`);
    assert.deepEqual([r.status, await r.text(), r.headers.get("content-type")], [200, "a,b\n", "text/csv; charset=utf-8"]);
    assert.equal(r.headers.get("content-disposition"), 'attachment; filename="__n___X-Evil_ 1.csv"');
    assert.deepEqual([r.headers.get("cache-control"), r.headers.get("x-content-type-options"), r.headers.get("etag"), r.headers.get("x-evil")], ["no-store", "nosniff", null, null]);
  } finally { await close(s); }
});

test("shutdown lets a running request finish and cuts one that outlives the grace time", async () => {
  const slow = (ms: number) => createServer([route("GET", "/slow", async () => { await new Promise((r) => setTimeout(r, ms)); return { body: { ok: true } }; })], { demoClock: false, trustProxy: false });
  const a = slow(200), atA = await listen(a);
  const running = fetch(`${atA}/api/app/slow`);
  await new Promise((r) => setTimeout(r, 50));
  const done = new Promise<void>((r) => shutdown(a, r, 5000));
  assert.equal((await running).status, 200);
  await done;
  const b = slow(1500), atB = await listen(b);
  const stuck = assert.rejects(fetch(`${atB}/api/app/slow`));
  await new Promise((r) => setTimeout(r, 50));
  const started = Date.now();
  await new Promise<void>((r) => shutdown(b, r, 200));
  assert.ok(Date.now() - started < 1200);
  await stuck;
});

test("flags: defaults, admin only, reason and version, closed routes, bootstrap and its ETag", async () => {
  const first = await call("GET", "/bootstrap", { cookie: full });
  assert.deepEqual(first.body.flags, { weave: true, hello: true, live: true, lanterns: true, feedback: true, merch: true, photos: true, chat: true });
  assert.deepEqual([first.body.experiments, first.body.minVersion], [{}, "1.1.0"]);
  assert.equal((await call("GET", "/oc/flags", { cookie: ocCookie })).status, 403);
  assert.equal((await call("POST", "/oc/flags/weave", { cookie: ocCookie, body: { level: "off", version: 0, reason: "test" } })).status, 403);
  assert.equal((await call("GET", "/oc/flags", { cookie: owner })).body.flags.length, 8);
  const set = (name: string, body: Record<string, unknown>) => call("POST", `/oc/flags/${name}`, { cookie: owner, body: { reason: "test reason", ...body } });
  assert.equal((await set("nothing", { level: "off", version: 0 })).status, 404);
  assert.equal((await set("weave", { level: "off", version: 0, reason: "" })).status, 400);
  assert.equal((await set("weave", { level: "groups", version: 0, groups: ["nope"] })).status, 400);
  assert.deepEqual((await set("weave", { level: "off", version: 0 })).body, { ok: true, version: 1 });
  const stale = await set("weave", { level: "on", version: 0 });
  assert.deepEqual([stale.status, stale.body.error], [409, "stale"]);
  const note = () => call("PUT", `/notes/${crypto.randomUUID()}`, { cookie: full, body: { kind: "reflection", text: "hello there" } });
  const closed = await note();
  assert.deepEqual([closed.status, closed.body.error], [404, "closed"]);
  const next = await call("GET", "/bootstrap", { cookie: full, etag: first.etag });
  assert.deepEqual([next.status, next.body.flags.weave], [200, false]);
  assert.equal((await db.query("SELECT count(*) AS n FROM audit WHERE action='flag_set' AND target='weave'")).rows[0].n, 1);
  await db.query("INSERT INTO group_members VALUES ('track-a',$1)", [fullId]);
  await set("weave", { level: "groups", version: 1, groups: ["track-a"] });
  assert.equal((await note()).status, 200);
  assert.equal((await call("GET", "/bootstrap", { cookie: other })).body.flags.weave, false);
  await set("weave", { level: "oc", version: 2 });
  assert.equal((await note()).status, 404);
  await set("weave", { level: "on", version: 3 });
  assert.equal((await note()).status, 200);
  for (const [name, method, p] of [["hello", "POST", "/hello"], ["live", "GET", "/live"], ["feedback", "PUT", "/feedback/2027-01-28"], ["merch", "GET", "/me/merch"]]) {
    await set(name, { level: "off", version: 0 });
    assert.equal((await call(method, p, { cookie: full })).body.error, "closed", name);
    await set(name, { level: "on", version: 1 });
  }
  await db.query("INSERT INTO live_moments (kind,title,audience,state,author,started_at) VALUES ('lanterns','Lanterns','{all}','live','t',now())");
  assert.equal((await call("GET", "/live", { cookie: full })).body.live[0].kind, "lanterns");
  await set("lanterns", { level: "off", version: 0 });
  assert.deepEqual((await call("GET", "/live", { cookie: full })).body.live, []);
  assert.equal((await call("GET", "/bootstrap", { cookie: full })).body.live, null);
});

test("assignment is stable and balanced; a crossover changes each day", () => {
  const ids = Array.from({ length: 2000 }, (_, i) => `person-${i}`);
  const share = (day: string, design: "between" | "crossover") => ids.filter((id) => assign("X1", id, design, day) === "a").length / ids.length;
  for (const d of ["2027-01-28", "2027-01-29"]) for (const design of ["between", "crossover"] as const) assert.ok(Math.abs(share(d, design) - 0.5) < 0.04);
  for (const id of ids.slice(0, 100)) {
    assert.equal(assign("X2", id, "between", "2027-01-28"), assign("X2", id, "between", "2027-01-30"));
    assert.notEqual(assign("X1", id, "crossover", "2027-01-28"), assign("X1", id, "crossover", "2027-01-29"));
    assert.equal(assign("X1", id, "crossover", "2027-01-28"), assign("X1", id, "crossover", "2027-01-30"));
  }
});

test("intervals match known values and small groups give nothing", () => {
  const near = (x: number, y: number) => assert.ok(Math.abs(x - y) < 0.0005, `${x} is not ${y}`);
  /* Newcombe 1998, table II, method 10: 56/70 against 48/80. */
  const [lo, hi] = newcombe(48, 80, 56, 70);
  near(lo, 0.0524); near(hi, 0.3339);
  const rows = (v: "a" | "b", n: number, k: number): Seen[] => Array.from({ length: n }, (_, i) => ({ person: `${v}${i}`, variant: v, hit: i < k }));
  assert.equal(between([...rows("a", 9, 5), ...rows("b", 20, 5)]), null);
  near(between([...rows("a", 80, 48), ...rows("b", 70, 56)])!.diff, 0.2);
  /* Ten people, b is hit for six of them and a never: mean 0.6, sd 0.5164, half width 0.3201. */
  const both: Seen[] = Array.from({ length: 10 }, (_, i) => [{ person: `p${i}`, variant: "a" as const, hit: false }, { person: `p${i}`, variant: "b" as const, hit: i < 6 }]).flat();
  const p = paired(both)!;
  assert.equal(p.paired, 10); near(p.diff, 0.6); near(p.ci[0], 0.2799); near(p.ci[1], 0.9201);
  assert.equal(paired(both.slice(2)), null);
});

test("experiments: drafts, start rules, locked fields, exposure once, result, stop", async () => {
  const oc = (id: string, body: Record<string, unknown>) => call("POST", `/oc/experiments/${id}`, { cookie: owner, body });
  assert.equal((await call("GET", "/oc/experiments", { cookie: ocCookie })).status, 403);
  const list = (await call("GET", "/oc/experiments", { cookie: owner })).body;
  assert.deepEqual(list.experiments.map((e: any) => [e.id, e.state]), [["X1", "draft"], ["X2", "draft"]]);
  assert.equal((await oc("X2", { action: "start" })).body.error, "no_owner");
  assert.equal((await oc("X2", { action: "save", mainMeasure: "made_up" })).status, 400);
  assert.equal((await oc("X2", { action: "save", owner: "Content lead", target: 20 })).status, 200);
  assert.equal((await oc("X1", { action: "save", owner: "Content lead" })).status, 200);
  assert.equal((await oc("X2", { action: "start" })).status, 200);
  assert.equal((await oc("X1", { action: "start" })).body.error, "busy");
  assert.equal((await oc("X2", { action: "save", question: "Another question" })).body.error, "locked");

  const mine = (await call("GET", "/bootstrap", { cookie: full })).body.experiments;
  assert.deepEqual(Object.keys(mine), ["X2"]);
  const variant = mine.X2 as "a" | "b", wrong = variant === "a" ? "b" : "a";
  assert.equal((await call("POST", "/experiments/X2/exposure", { cookie: full, body: { variant: wrong } })).body.counted, false);
  assert.equal((await call("POST", "/experiments/X2/exposure", { cookie: full, body: { variant } })).body.counted, true);
  await call("POST", "/experiments/X2/exposure", { cookie: full, body: { variant } });
  assert.equal((await db.query("SELECT count(*) AS n FROM experiment_exposures WHERE participant_id=$1", [fullId])).rows[0].n, 1);
  await db.query("INSERT INTO push_subscriptions (endpoint, participant_id, p256dh, auth) VALUES ('https://fcm.googleapis.com/x',$1,'k','a')", [fullId]);
  await call("DELETE", "/push", { cookie: full, body: { endpoint: "https://fcm.googleapis.com/x" } });
  assert.equal((await db.query("SELECT push_off FROM experiment_exposures WHERE participant_id=$1", [fullId])).rows[0].push_off, true);

  const few = (await call("GET", "/oc/experiments/X2", { cookie: owner })).body;
  assert.deepEqual([few.status, few.totalPeople, few.main, few.guardrail], ["not_enough_data", 1, null, null]);
  /* 23 more people, split over the two versions; everyone with B writes a commitment. */
  const people = (await db.query("SELECT id FROM participants WHERE kind<>'oc' AND id<>$1 ORDER BY email", [fullId])).rows;
  for (const [i, p] of people.entries()) {
    const v = i % 2 ? "b" : "a";
    await db.query("INSERT INTO experiment_exposures (experiment_id, participant_id, day, variant, at) VALUES ('X2',$1,'2027-01-28',$2,$3)", [p.id, v, new Date(T)]);
    if (v === "b") await db.query("INSERT INTO notes VALUES ($1,$2,'commitment','c',$3)", [crypto.randomUUID(), p.id, new Date(T + 60_000)]);
  }
  const ready = (await call("GET", "/oc/experiments/X2", { cookie: owner })).body;
  assert.deepEqual([ready.status, ready.totalPeople], ["ready", 24]);
  assert.ok(ready.main.diff > 0.8 && ready.main.ci[0] > 0);
  assert.doesNotMatch(JSON.stringify(ready), new RegExp(`${fullId}|Person |@x\\.test`));

  assert.equal((await oc("X2", { action: "stop", reason: "" })).status, 400);
  assert.equal((await oc("X2", { action: "stop", reason: "test stop" })).status, 200);
  assert.deepEqual((await call("GET", "/bootstrap", { cookie: full })).body.experiments, {});
  assert.equal((await call("POST", "/experiments/X2/exposure", { cookie: other, body: { variant: "a" } })).body.counted, false);
  assert.equal((await db.query("SELECT count(*) AS n FROM audit WHERE action IN ('experiment_save','experiment_start','experiment_stop')")).rows[0].n, 4);
});

test("phone rules: saved copy, shown versions, minimum version, report limits", () => {
  const outbox = [{ id: "1", key: "k", method: "PUT", path: "/notes/x", body: {}, label: "Note" }];
  const old = parseSaved(JSON.stringify({ boot: { person: { id: "p" }, items: [], newThing: 1 }, etag: "e", at: 5, outbox: [...outbox, null, { id: 2 }] }), "2")!;
  assert.deepEqual([old.outbox, old.etag, old.person, old.boot!.messages, old.boot!.flags.weave, (old.boot as any).newThing], [outbox, null, "p", [], true, 1]);
  const broken = parseSaved(JSON.stringify({ boot: { items: 3 }, outbox }), "2")!;
  assert.deepEqual([broken.boot, broken.outbox], [null, outbox]);
  assert.equal(parseSaved("{not json", "2"), null);
  const once = addShown([], "X2", "a", T);
  assert.equal(addShown(once, "X2", "a", T + 1000), once);
  assert.equal(addShown(once, "X2", "a", T + 86_400_000).length, 2);
  assert.deepEqual([older("1.2", "1.10"), older("1.10", "1.2"), older("1.0", "1.0.0"), older("dev", "2"), older("1", null), older("a1b2", "2")], [true, false, false, false, false, false]);
  const sent: ErrorReport[] = [], report = reporter("1.0", (r) => sent.push(r));
  for (const m of ["a", "a", "b", "c", "d", "e", "f", ""]) report("error", m);
  assert.deepEqual(sent.map((r) => r.message), ["a", "b", "c", "d", "e"]);
});

test("service worker: full precache, no takeover until asked, old cache removed only after control", async () => {
  const source = (await fs.readFile(new URL("../../web/public/sw.js", import.meta.url), "utf8")).replace('const BUILD = { id: "dev", files: [] };', 'const BUILD = { id: "v2", files: ["/assets/a.js", "/assets/lazy.js"] };');
  const handlers: Record<string, (e: any) => void> = {}, order: string[] = [], stored: string[] = [];
  const caches = {
    open: async () => ({ addAll: async (list: { url: string }[]) => void stored.push(...list.map((r) => r.url)), put: async (k: string) => void stored.push(k) }),
    keys: async () => ["il27-v1", "il27-v2", "unrelated"], delete: async (n: string) => void order.push(`delete ${n}`)
  };
  const self = { addEventListener: (n: string, f: (e: any) => void) => { handlers[n] = f; }, skipWaiting: async () => void order.push("skip"), clients: { claim: async () => void order.push("claim") } };
  vm.runInNewContext(source, {
    self, caches, URL, location: { origin: "http://app" }, Request: class { url: string; constructor(u: string) { this.url = u; } },
    fetch: async () => ({ ok: true, clone: () => ({ text: async () => '<script src="/assets/a.js"></script>' }) })
  });
  const run = async (name: string, data?: unknown) => { let work: Promise<unknown> | undefined; handlers[name]({ data, waitUntil: (p: Promise<unknown>) => { work = p; } }); await work; };
  await run("install");
  assert.deepEqual([stored, order], [["/assets/a.js", "/assets/lazy.js", "/"], []]);
  await run("message", { type: "other" });
  assert.deepEqual(order, []);
  await run("message", { type: "activate" });
  await run("activate");
  assert.deepEqual(order, ["skip", "claim", "delete il27-v1"]);
});
