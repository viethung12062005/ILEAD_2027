/* Moments, album links and the photo of a room problem, against a real PostgreSQL. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/app.ts";
import { createDb, migrate, type Db } from "../src/platform/db.ts";
import { sha } from "../src/platform/auth.ts";
import { deleteOldPhotos } from "../src/modules/photos.ts";
import { cleanJpeg } from "../src/platform/jpeg.ts";
import { at, PHOTOS_DELETED } from "../../shared/conference.ts";
import type { Photo } from "../../shared/photos.ts";

const url = process.env.TEST_DATABASE_URL || "postgres://ilead:ilead@127.0.0.1:5433/ilead_test";
const tag = crypto.randomBytes(4).toString("hex"), site = createDb(url, `phototest_site_${tag}`, "public", 2), db: Db = createDb(url, `phototest_${tag}`, site.schema);
let base = "", server: ReturnType<typeof createApp>;
const T = at("2027-01-28", "08:20"), HOUR = 3600_000;
const big = fs.readFileSync(new URL("../scripts/demo-photos/lake.jpg", import.meta.url)), small = fs.readFileSync(new URL("../scripts/demo-photos/lake-s.jpg", import.meta.url));
const raw = (method: string, path: string, cookie = "", body?: unknown, now = T) => fetch(`${base}/api/app${path}`, {
  method, headers: { "X-Demo-Now": String(now), ...(method === "GET" ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) }, body: method === "GET" ? undefined : JSON.stringify(body ?? {})
});
const call = async (...a: Parameters<typeof raw>) => { const r = await raw(...a); return { status: r.status, body: await r.json() as any }; };
const people: Record<string, { id: string; cookie: string }> = {};
const person = async (name: string, kind = "delegate", duties: string[] = []) => {
  const id = (await db.query("INSERT INTO participants (id, name, email, committee, kind, duties, state, pass_token, hello_token) VALUES (gen_random_uuid(),$1,$2,'Danang',$3,$4,'ACTIVE',$5,$6) RETURNING id",
    [name, `${name}@x.test`, kind, duties, `p-${name}`, `h-${name}`])).rows[0].id;
  const token = crypto.randomBytes(24).toString("base64url");
  await db.query("INSERT INTO sessions (token_hash, participant_id, expires_at) VALUES ($1,$2,$3)", [sha(token), id, new Date("2099-01-01")]);
  people[name] = { id, cookie: `il_app=${token}` };
};
const photo = (o: Record<string, unknown> = {}) => ({ image: big.toString("base64"), thumb: small.toString("base64"), caption: "Hello", takenAt: T - HOUR, ...o });
const post = async (who: string, o = {}, now = T) => { const id = crypto.randomUUID(), r = await call("PUT", `/photos/${id}`, people[who].cookie, photo(o), now); return { id, ...r }; };
const feed = async (who: string, q = ""): Promise<Photo[]> => (await call("GET", `/photos${q}`, people[who].cookie)).body.photos;

before(async () => {
  await migrate(site, fileURLToPath(new URL("../../../backend/migrations", import.meta.url)));
  await migrate(db, process.env.MIGRATIONS_DIR || fileURLToPath(new URL("../migrations", import.meta.url)));
  await person("ann"); await person("ben"); await person("cam"); await person("oc", "oc", ["care"]); await person("desk", "oc", ["people"]);
  await db.query("INSERT INTO groups (id,kind,name) VALUES ('room-1','room','Room 1')");
  await db.query("INSERT INTO group_members (group_id, participant_id, leader) VALUES ('room-1',$1,true),('room-1',$2,false)", [people.ann.id, people.ben.id]);
  server = createApp({ db, secureCookie: false, demoClock: true, sendCode: async () => {}, checkOc: async () => null });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
  await new Promise((r) => server?.close(r));
  await db.query(`DROP SCHEMA ${db.schema} CASCADE`); await site.query(`DROP SCHEMA ${site.schema} CASCADE`);
  await db.close(); await site.close();
});

test("a shared photo is seen by everybody at once, and only by people who are signed in", async () => {
  const p = await post("ann");
  assert.equal(p.status, 200);
  assert.equal((await call("PUT", `/photos/${p.id}`, people.ann.cookie, photo({ caption: "Again" }))).status, 200, "sending again is fine");
  assert.equal((await call("PUT", `/photos/${p.id}`, people.ben.cookie, photo())).status, 400, "an id belongs to one person");
  const [seen] = await feed("ben");
  assert.deepEqual([seen.id, seen.caption, seen.mine, seen.person, seen.takenAt, seen.day], [p.id, "Hello", false, { name: "ann", committee: "Danang" }, T - HOUR, "2027-01-28"]);
  assert.ok(!JSON.stringify(seen).includes(people.ann.id));
  const img = await raw("GET", `/photos/${p.id}/image`, people.cam.cookie);
  assert.deepEqual([img.status, img.headers.get("content-type"), img.headers.get("cache-control"), img.headers.get("vary")], [200, "image/jpeg", "private, max-age=86400", "Cookie"]);
  assert.ok((await img.arrayBuffer()).byteLength > 10_000);
  for (const path of ["/photos", `/photos/${p.id}/image`, `/photos/${p.id}/thumb`]) assert.equal((await call("GET", path)).status, 401);
});

test("the place and the phone model never reach the server's copy; other files are refused", async () => {
  const exif = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 20]), Buffer.from("Exif\0\0SECRET-PLACE")]), tail = Buffer.from("SECRET-TAIL");
  const clean = cleanJpeg(Buffer.concat([big.subarray(0, 2), exif, big.subarray(2), tail]).toString("base64"), "image", 700_000, 1200);
  assert.ok(!clean.includes("SECRET")); assert.equal(clean.length, big.length);
  const bads = { image: ["", "<svg/>", Buffer.from("<html>").toString("base64"), big.subarray(0, 5000).toString("base64"), 5] , thumb: [big.toString("base64"), null] };
  for (const [k, list] of Object.entries(bads)) for (const v of list) assert.equal((await post("ann", { [k]: v })).status, 400, `${k} ${String(v).slice(0, 10)}`);
  assert.equal((await post("ann", { caption: "x".repeat(81) })).status, 400);
  assert.equal((await post("ann", { image: "A".repeat(1_200_000) })).status, 413);
});

test("a photo that waited keeps its time; a wrong clock gets ours", async () => {
  const late = await post("ben", { takenAt: at("2027-01-27", "20:00"), caption: "" }), future = await post("ben", { takenAt: T + HOUR });
  const all = await feed("ann");
  assert.deepEqual([all.find((x) => x.id === late.id)!.day, all.find((x) => x.id === late.id)!.caption], ["2027-01-27", ""]);
  assert.equal(all.find((x) => x.id === future.id)!.takenAt, T);
});

test("reactions: one for each person, changed and taken back", async () => {
  const { id } = await post("ann"), react = (who: string, kind: unknown) => call("PUT", `/photos/${id}/reaction`, people[who].cookie, { kind });
  await react("ben", "heart"); await react("cam", "heart"); await react("ben", "star");
  let mine = (await feed("ben")).find((x) => x.id === id)!;
  assert.deepEqual([mine.counts, mine.myReaction], [{ heart: 1, star: 1 }, "star"]);
  await react("ben", null);
  mine = (await feed("ben")).find((x) => x.id === id)!;
  assert.deepEqual([mine.counts, mine.myReaction], [{ heart: 1 }, null]);
  assert.equal((await react("ben", "angry")).status, 400);
  assert.equal((await call("PUT", `/photos/${crypto.randomUUID()}/reaction`, people.ben.cookie, { kind: "heart" })).status, 404);
});

test("the owner is told once for a photo, not again within three hours, and never at night", async () => {
  const told = async (id: string) => !!(await db.query("SELECT told_at FROM photos WHERE id=$1", [id])).rows[0].told_at;
  await db.query("UPDATE photos SET told_at=NULL");
  const a = await post("cam"), b = await post("cam"), react = (id: string, now: number, who = "ben") => call("PUT", `/photos/${id}/reaction`, people[who].cookie, { kind: "smile" }, now);
  await react(a.id, T, "cam"); assert.equal(await told(a.id), false, "not for the own reaction");
  await react(a.id, at("2027-01-28", "23:10")); assert.equal(await told(a.id), false);
  await react(a.id, T); assert.equal(await told(a.id), true);
  await react(b.id, T + HOUR); assert.equal(await told(b.id), false);
  await react(b.id, T + 4 * HOUR); assert.equal(await told(b.id), true);
});

test("own photos can be deleted, the OC can delete any, and a deleted photo stays away", async () => {
  const p = await post("ann"), q = await post("ann");
  assert.equal((await call("DELETE", `/photos/${p.id}`, people.ben.cookie)).status, 403);
  assert.equal((await call("DELETE", `/photos/${p.id}`, people.desk.cookie)).status, 403, "only care, messages and admin");
  assert.equal((await call("DELETE", `/photos/${p.id}`, people.ann.cookie)).status, 200);
  assert.equal((await call("DELETE", `/photos/${q.id}`, people.oc.cookie)).status, 200);
  assert.equal((await db.query("SELECT count(*) AS n FROM audit WHERE action='photo_delete'")).rows[0].n, 1);
  assert.equal((await call("PUT", `/photos/${p.id}`, people.ann.cookie, photo())).status, 200);
  assert.ok(!(await feed("ann")).some((x) => x.id === p.id || x.id === q.id));
  assert.equal((await call("GET", `/photos/${p.id}/image`, people.ann.cookie)).status, 404);
});

test("pages, own photos, the daily limit and what Today shows", async () => {
  await db.query("DELETE FROM photos");
  for (let i = 0; i < 20; i++) assert.equal((await post("ann", { caption: `n${i}` }, T + Math.floor(i / 2))).status, 200);
  const over = await post("ann"); assert.deepEqual([over.status, over.body.error], [409, "limit"]);
  const one = (await call("GET", "/photos", people.ben.cookie)).body, two = (await call("GET", `/photos?before=${one.more}`, people.ben.cookie)).body;
  assert.deepEqual([one.photos.length, two.photos.length, two.more], [12, 8, null]);
  assert.equal(new Set([...one.photos, ...two.photos].map((x) => x.id)).size, 20);
  assert.equal((await call("GET", "/photos?before=1;drop", people.ben.cookie)).status, 400);
  assert.equal((await feed("ben", "?mine=1")).length, 0); assert.equal((await feed("ann", "?mine=1")).length, 20);
  const boot = async (who: string) => (await call("GET", "/bootstrap", people[who].cookie, undefined, T + 60_000)).body.photos;
  assert.deepEqual([(await boot("ben")).fresh, (await boot("ben")).latest.name, (await boot("ann")).fresh], [20, "ann", 0]);
  await call("POST", "/photos/seen", people.ben.cookie, {}, T + 60_000);
  assert.equal((await boot("ben")).fresh, 0);
});

test("closing the feature closes its routes; the album links stay", async () => {
  await db.query("INSERT INTO flags (name, level, groups, version, reason, updated_by, updated_at) VALUES ('photos','off','{}',1,'test','test',now())");
  assert.equal((await call("GET", "/photos", people.ann.cookie)).status, 404);
  const b = (await call("GET", "/bootstrap", people.ann.cookie)).body;
  assert.deepEqual([b.photos, b.albums, b.flags.photos], [undefined, [], false]);
  await db.query("DELETE FROM flags");
});

test("album links: a duty, a conference day and an https address", async () => {
  const put = (who: string, day: string, link: unknown) => call("PUT", `/oc/albums/${day}`, people[who].cookie, { url: link });
  assert.equal((await put("ann", "2027-01-27", "https://example.com/a")).status, 403);
  assert.equal((await put("oc", "2027-02-27", "https://example.com/a")).status, 400);
  for (const x of ["http://example.com", "javascript:alert(1)", "https://a:b@example.com", "nothing"]) assert.equal((await put("oc", "2027-01-27", x)).status, 400, x);
  assert.equal((await put("oc", "2027-01-27", "https://example.com/a")).status, 200);
  assert.deepEqual((await call("GET", "/bootstrap", people.ben.cookie)).body.albums, [{ day: "2027-01-27", url: "https://example.com/a" }]);
  assert.deepEqual((await call("GET", "/oc/albums", people.oc.cookie)).body.albums, [{ day: "2027-01-27", url: "https://example.com/a" }]);
  assert.equal((await call("GET", "/oc/albums", people.ann.cookie)).status, 403);
  await put("oc", "2027-01-27", null);
  assert.deepEqual((await call("GET", "/bootstrap", people.ben.cookie)).body.albums, []);
});

test("a room problem may carry a photo that only the OC sees and that goes when the room is fine", async () => {
  const check = (body: object, who = "ann") => call("POST", "/me/room-check", people[who].cookie, body), image = big.toString("base64");
  const room = async () => (await call("GET", "/oc/rooms", people.desk.cookie)).body.rooms[0].check.photoAt;
  assert.equal((await check({ status: "problem", note: "Window", photo: image }, "ben")).status, 403);
  assert.equal((await check({ status: "problem", note: "Window", photo: "nope" })).status, 400);
  assert.equal((await check({ status: "problem", note: "Window", photo: image })).status, 200);
  assert.equal(await room(), T);
  assert.equal((await raw("GET", "/oc/rooms/room-1/photo", people.desk.cookie)).headers.get("cache-control"), "private, no-store");
  assert.equal((await call("GET", "/oc/rooms/room-1/photo", people.ann.cookie)).status, 403);
  await check({ status: "problem", note: "Window, still open" }); assert.equal(await room(), T, "more words keep the photo");
  await check({ status: "fine" }); assert.equal(await room(), null);
  assert.equal((await call("GET", "/oc/rooms/room-1/photo", people.desk.cookie)).status, 404);
});

test("the photos are deleted thirty days after the conference", async () => {
  await deleteOldPhotos(db, PHOTOS_DELETED - 1);
  assert.ok((await db.query("SELECT 1 FROM photos")).rowCount);
  await deleteOldPhotos(db, PHOTOS_DELETED);
  assert.equal((await db.query("SELECT 1 FROM photos")).rowCount, 0);
});
