import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMemoryStorage, createStorage } from "../src/storage.js";
import { MAX_FILE_BYTES, MAX_FILES_PER_KIND } from "../src/uploads.js";
import { openDbForTest, closeTestDbs } from "./helpers.js";
import { SITE } from "../src/catalog.js";
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";

const ADMIN = "admin-test-token-123";
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 2)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(32, 3)]);
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(64, 4)]);

let app, base, storage;

before(async () => {
  storage = createMemoryStorage();
  app = createApp({
    env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "200", LOOKUP_RATE_LIMIT: "200", UPLOAD_RATE_LIMIT: "200", ADMIN_RATE_LIMIT: "200" },
    db: await openDbForTest(),
    storage
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const json = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
};
const upload = async (code, token, kind, buf, type) => {
  const r = await fetch(`${base}/api/orders/${code}/files/${kind}`, { method: "POST", headers: { "Content-Type": type, ...(token ? { "X-Order-Token": token } : {}) }, body: buf });
  return { status: r.status, json: await r.json() };
};
const newRegistration = async () => {
  const r = await json("POST", "/api/orders", { kind: "registration", customer: { name: "An", email: `u${Math.random().toString(36).slice(2, 9)}@example.org` }, registration: { package: "full" } });
  assert.equal(r.status, 200);
  return { code: r.json.order.code, token: r.json.pollToken };
};

test("happy path: stored privately under a random key, admin gets a short-lived link", async () => {
  const { code, token } = await newRegistration();
  const r = await upload(code, token, "id_photo", JPEG, "image/jpeg");
  assert.equal(r.status, 200);
  assert.deepEqual([r.json.file.kind, r.json.file.contentType, r.json.file.size], ["id_photo", "image/jpeg", JPEG.length]);
  const proof = await upload(code, token, "id_front", PDF, "application/pdf");
  assert.equal(proof.status, 200);
  const keys = [...storage.objects.keys()];
  assert.ok(keys.length >= 2);
  for (const k of keys) assert.match(k, /^uploads\/[0-9a-f]{48}\.(jpg|png|webp|pdf)$/);
  const list = await json("GET", `/api/admin/orders/${code}/files`, null, { Authorization: `Bearer ${ADMIN}` });
  assert.equal(list.status, 200);
  assert.equal(list.json.files.length, 2);
  for (const f of list.json.files) {
    assert.match(f.url, /^memory:\/\/uploads\/uploads\/[0-9a-f]{48}\./);
    assert.ok(f.expiresInSeconds <= 900);
    assert.match(f.url, /&disposition=inline&type=/);
    assert.ok(f.url.endsWith(`&disposition=inline&type=${encodeURIComponent(f.contentType)}`));
    assert.equal(f.objectKey, undefined);
  }
});

test("png and webp are accepted for the ID photo", async () => {
  const { code, token } = await newRegistration();
  assert.equal((await upload(code, token, "id_photo", PNG, "image/png")).status, 200);
  assert.equal((await upload(code, token, "id_photo", WEBP, "image/webp")).status, 200);
});

test("rejects empty files, oversize files, bad types and wrong magic bytes", async () => {
  const { code, token } = await newRegistration();
  assert.equal((await upload(code, token, "id_photo", Buffer.alloc(0), "image/jpeg")).json.code, "empty_file");
  const big = Buffer.concat([JPEG, Buffer.alloc(MAX_FILE_BYTES)]);
  const tooBig = await upload(code, token, "id_photo", big, "image/jpeg");
  assert.equal(tooBig.status, 413);
  const exact = Buffer.concat([JPEG, Buffer.alloc(MAX_FILE_BYTES - JPEG.length)]);
  assert.equal((await upload(code, token, "id_photo", exact, "image/jpeg")).status, 200);
  // a PDF is not allowed for the ID photo
  assert.equal((await upload(code, token, "id_photo", PDF, "application/pdf")).status, 415);
  // text claiming to be an image: right header, wrong bytes
  assert.equal((await upload(code, token, "id_photo", Buffer.from("<script>alert(1)</script>"), "image/jpeg")).status, 415);
  // real PNG bytes declared as JPEG
  assert.equal((await upload(code, token, "id_photo", PNG, "image/jpeg")).json.code, "type_mismatch");
  // a type outside the allow-list
  assert.equal((await upload(code, token, "id_photo", Buffer.from("GIF89a....."), "image/gif")).status, 415);
  assert.equal((await upload(code, token, "selfie", JPEG, "image/jpeg")).status, 400);
});

test("Vietnam portraits: JPG or PNG only, one slot per person", async () => {
  const { code, token } = await newRegistration();
  for (const kind of ["portrait", "portrait_2", "portrait_3"]) {
    assert.equal((await upload(code, token, kind, JPEG, "image/jpeg")).status, 200);
    assert.equal((await upload(code, token, kind, PNG, "image/png")).status, 200);
    assert.equal((await upload(code, token, kind, PDF, "application/pdf")).status, 415);
    assert.equal((await upload(code, token, kind, WEBP, "image/webp")).status, 415);
  }
  assert.equal((await upload(code, token, "portrait_4", JPEG, "image/jpeg")).status, 400);
  const list = await json("GET", `/api/admin/orders/${code}/files`, null, { Authorization: `Bearer ${ADMIN}` });
  assert.equal(list.json.files.filter((f) => f.kind.startsWith("portrait")).length, 6);
});

test("only the registration's owner can upload, and the number of files is capped", async () => {
  const a = await newRegistration();
  const b = await newRegistration();
  assert.equal((await upload(a.code, null, "id_photo", JPEG, "image/jpeg")).status, 404);
  assert.equal((await upload(a.code, b.token, "id_photo", JPEG, "image/jpeg")).status, 404);
  for (let i = 0; i < MAX_FILES_PER_KIND; i++) assert.equal((await upload(a.code, a.token, "id_photo", JPEG, "image/jpeg")).status, 200);
  assert.equal((await upload(a.code, a.token, "id_photo", JPEG, "image/jpeg")).json.code, "too_many_files");
});

test("admin-only access to files", async () => {
  const { code, token } = await newRegistration();
  await upload(code, token, "id_photo", JPEG, "image/jpeg");
  const path = `/api/admin/orders/${code}/files`;
  assert.equal((await json("GET", path)).status, 401);
  assert.equal((await json("GET", path, null, { Authorization: "Bearer wrong" })).status, 401);
  assert.equal((await json("GET", path, null, { "X-Order-Token": token })).status, 401);
  assert.equal((await json("GET", "/api/admin/orders/ILDNOPE0000/files", null, { Authorization: `Bearer ${ADMIN}` })).status, 404);
});

test("production without R2 answers 503; partial R2 config is refused; full config builds the adapter", async () => {
  assert.equal(createStorage({}, { prod: true }), null);
  assert.equal(createStorage({}).name, "memory");
  assert.throws(() => createStorage({ R2_BUCKET: "b" }), /Incomplete R2/);
  const r2 = createStorage({ R2_ACCOUNT_ID: "acc", R2_ACCESS_KEY_ID: "k", R2_SECRET_ACCESS_KEY: "s", R2_BUCKET: "b" });
  assert.equal(r2.name, "r2");
  const url = await r2.signedGetUrl("uploads/x.jpg", 99999);
  assert.match(url, /^https:\/\/acc\.r2\.cloudflarestorage\.com\/b\/uploads\/x\.jpg\?/);
  assert.match(url, /X-Amz-Expires=900/);
  const off = createApp({ env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN }, db: app.db, storage: null });
  await new Promise((r) => off.server.listen(0, r));
  try {
    const r = await fetch(`http://127.0.0.1:${off.server.address().port}/api/admin/orders/ILDNOPE0000/files`, { headers: { Authorization: `Bearer ${ADMIN}` } });
    assert.equal(r.status, 503);
  } finally { off.server.close(); }
});
