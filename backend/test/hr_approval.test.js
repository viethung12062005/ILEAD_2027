import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createApp } from "../src/server.js";
import { createMemoryStorage } from "../src/storage.js";
import { detectType } from "../src/uploads.js";
import { FORM, IDG_FORM } from "../src/registration-validation.js";
import { HR_APPROVAL_ROLES, hrApprovalRequired } from "../src/hr-approval.js";
import { openDbForTest, makeDbForTest, closeTestDbs } from "./helpers.js";
import { SITE } from "../src/catalog.js";
SITE.roundsNowOverride = "2026-12-17T10:00:00+07:00";

const ADMIN = "admin-test-token-123";
const adminH = { Authorization: `Bearer ${ADMIN}` };
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(20, 1), Buffer.from("[Content_Types].xml"), Buffer.alloc(8), Buffer.from("word/document.xml"), Buffer.alloc(16, 2)]);
const XLSX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(20, 1), Buffer.from("[Content_Types].xml"), Buffer.alloc(8), Buffer.from("xl/workbook.xml"), Buffer.alloc(16, 2)]);
const PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.alloc(64, 4)]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 1)]);

let app, base;
before(async () => {
  app = createApp({
    env: { NODE_ENV: "test", ADMIN_TOKEN: ADMIN, ORDER_RATE_LIMIT: "500", LOOKUP_RATE_LIMIT: "500", UPLOAD_RATE_LIMIT: "500", ADMIN_RATE_LIMIT: "500" },
    db: await openDbForTest(), storage: createMemoryStorage()
  });
  await new Promise((r) => app.server.listen(0, r));
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => { app.server.close(); await closeTestDbs(); });

const json = async (method, path, body, headers = {}) => {
  const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json() };
};
const upload = async (code, token, kind, buf, type, extra = {}) => {
  const r = await fetch(`${base}/api/orders/${code}/files/${kind}`, { method: "POST", headers: { "Content-Type": type, ...(token ? { "X-Order-Token": token } : {}), ...extra }, body: buf });
  return { status: r.status, json: await r.json() };
};
const register = async (role, pkg = "full", extra = {}) => {
  const r = await json("POST", "/api/orders", { kind: "registration", customer: { name: "An", email: `u${Math.random().toString(36).slice(2, 9)}@example.org` }, registration: { package: pkg, role, ...extra } });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  return { code: r.json.order.code, token: r.json.pollToken };
};
const VN_NEWBIE = "Newbie (less than 3 months)";
const checklistItem = async ({ code, token }, kind) => (await json("GET", `/api/orders/${code}/documents`, null, { "X-Order-Token": token })).json.people[0].items.find((i) => i.kind === kind);

test("the rule: only the newbie option needs the letter, on each form", () => {
  assert.deepEqual(HR_APPROVAL_ROLES, { vn: [VN_NEWBIE], idg: ["Newbie"] });
  for (const role of HR_APPROVAL_ROLES.vn) assert.ok(FORM.roles.includes(role), `${role} must be a real Vietnam role option`);
  for (const role of HR_APPROVAL_ROLES.idg) { assert.ok(IDG_FORM.roles.includes(role), `${role} must be a real IDG role option`); assert.equal(role, IDG_FORM.newbieRole); }
  for (const role of FORM.roles) assert.equal(hrApprovalRequired(role, "vn"), role === VN_NEWBIE, `vn ${role}`);
  for (const role of IDG_FORM.roles) assert.equal(hrApprovalRequired(role, "idg"), role === "Newbie", `idg ${role}`);
  assert.equal(hrApprovalRequired(undefined, "vn"), false);
  assert.equal(hrApprovalRequired("Newbie", "vn"), false);
});

test("Vietnam, each role option: the checklist lists the letter, as optional, only for the newbie", async () => {
  for (const role of FORM.roles) {
    const item = await checklistItem(await register(role), "hr_approval");
    assert.equal(Boolean(item), role === VN_NEWBIE, role);
    if (item) { assert.equal(item.optional, true); assert.equal(item.have, false); }
  }
});

test("IDG, each role option: the checklist asks only for HR Approval from the newbie (merged with newbie_letter)", async () => {
  for (const role of IDG_FORM.roles) {
    const reg = await register(role, "idg");
    assert.equal(Boolean(await checklistItem(reg, "hr_approval")), role === "Newbie", role);
    assert.equal(Boolean(await checklistItem(reg, "newbie_letter")), false, "newbie_letter is merged into hr_approval");
  }
});

test("a Vietnam newbie uploads the letter as .docx or PDF; stored under a random key; completes the checklist item", async () => {
  const { code, token } = await register(VN_NEWBIE);
  const a = await upload(code, token, "hr_approval", DOCX, DOCX_TYPE);
  assert.equal(a.status, 200, JSON.stringify(a.json));
  assert.equal(a.json.file.contentType, DOCX_TYPE);
  assert.equal((await upload(code, token, "hr_approval", PDF, "application/pdf")).status, 200);
  const list = await json("GET", `/api/admin/orders/${code}/files`, null, adminH);
  assert.equal(list.json.files.length, 2);
  assert.match(list.json.files[0].downloadName, / - HR Approval\.docx$/);
  assert.equal(list.json.files[0].label, "HR Approval letter");
  assert.match(list.json.files[0].url, /^memory:\/\/uploads\/uploads\/[0-9a-f]{48}\.docx\?/);
  assert.equal((await checklistItem({ code, token }, "hr_approval")).have, true);
});

test("an IDG newbie uploads the letter too, and the admin list names it", async () => {
  const reg = await register("Newbie", "idg");
  assert.equal((await upload(reg.code, reg.token, "hr_approval", DOCX, DOCX_TYPE)).status, 200);
  assert.equal((await checklistItem(reg, "hr_approval")).have, true);
  const list = await json("GET", `/api/admin/orders/${reg.code}/files`, null, adminH);
  assert.equal(list.json.files[0].label, "HR Approval letter");
  assert.match(list.json.files[0].downloadName, / - HR Approval\.docx$/);
});

test("non-newbies cannot add the letter, on either form", async () => {
  for (const [role, pkg] of [["Team Leader", "full"], ["Team Member", "full"], ["LC/OE President", "full"], ["Alumni", "full"], ["Newbie", "full"], ["Team Leader", "idg"], ["Junior", "idg"], [VN_NEWBIE, "idg"]]) {
    const { code, token } = await register(role, pkg);
    const r = await upload(code, token, "hr_approval", DOCX, DOCX_TYPE);
    assert.equal(r.status, 400, `${pkg} ${role}`);
    assert.equal(r.json.code, "kind_not_allowed");
  }
});

test("member kinds of the letter are Vietnam only", async () => {
  const reg = await register("Newbie", "idg");
  assert.equal((await upload(reg.code, reg.token, "hr_approval_2", DOCX, DOCX_TYPE)).json.code, "kind_not_allowed");
});

test("server-side sniffing: wrong signature, wrong Content-Type, xlsx and images are refused for the letter; docx is refused for other kinds", async () => {
  const { code, token } = await register(VN_NEWBIE);
  assert.equal(detectType(DOCX).ext, "docx");
  assert.equal(detectType(XLSX), null);
  assert.equal((await upload(code, token, "hr_approval", XLSX, DOCX_TYPE)).json.code, "unsupported_media_type");
  assert.equal((await upload(code, token, "hr_approval", JPEG, "image/jpeg")).json.code, "unsupported_media_type");
  assert.equal((await upload(code, token, "hr_approval", DOCX, "application/pdf")).json.code, "type_mismatch");
  assert.equal((await upload(code, token, "hr_approval", Buffer.from("not a zip at all, just text"), DOCX_TYPE)).json.code, "unsupported_media_type");
  assert.equal((await upload(code, token, "id_front", DOCX, DOCX_TYPE)).json.code, "unsupported_media_type");
  assert.equal((await upload(code, token, "portrait", DOCX, DOCX_TYPE)).json.code, "unsupported_media_type");
});

test("at most 3 files per registration for the letter", async () => {
  const { code, token } = await register(VN_NEWBIE);
  for (let i = 0; i < 3; i++) assert.equal((await upload(code, token, "hr_approval", PDF, "application/pdf")).status, 200);
  assert.equal((await upload(code, token, "hr_approval", PDF, "application/pdf")).json.code, "too_many_files");
});

test("the public config carries the rule, the template link and the upload limits", async () => {
  const r = await json("GET", "/api/registration/config", null, { "X-Region": "vn" });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.form.hrApproval.roles, [VN_NEWBIE]);
  const idg = await json("GET", "/api/registration/config", null, { "X-Region": "intl" });
  assert.deepEqual(idg.json.idgForm.hrApproval.roles, ["Newbie"]);
  assert.equal(idg.json.uploads.hrApproval.maxFiles, 1);
  assert.match(r.json.form.hrApproval.templateUrl, /^https:\/\/docs\.google\.com\/document\/d\/1CLxkgNwstoKXk0jVV868TLyE6r8VthkSF2wo133XbOI/);
  assert.equal(r.json.uploads.hrApproval.maxBytes, 10 * 1024 * 1024);
  assert.equal(r.json.uploads.hrApproval.maxFiles, 1);
  assert.ok(r.json.uploads.hrApproval.types.includes(DOCX_TYPE));
});

test("the migration starts production in preview; the test fixture runs in open", async () => {
  const db = makeDbForTest();
  await db.migrate();
  assert.equal((await db.query("SELECT value FROM app_settings WHERE key='registration_ui_mode'")).rows[0].value, "preview");
  assert.equal((await db.query("SELECT count(*)::int AS n FROM app_settings_log")).rows[0].n, 0);
  const r = await json("GET", "/api/registration/config", null, { "X-Region": "vn" });
  assert.equal(r.json.uiMode, "open");
});

test("admin Add a file: every kind a registration can hold is offered, accepted and labelled", async () => {
  const sample = (kind) => (/^(hr_approval)/.test(kind) ? [DOCX, DOCX_TYPE] : /^(portrait|id_photo)/.test(kind) ? [JPEG, "image/jpeg"] : [PDF, "application/pdf"]);
  for (const [pkg, role] of [["full", "Alumni"], ["idg", "Junior"]]) {
    const { code } = await register(role, pkg);
    const kinds = (await json("GET", `/api/admin/orders/${code}/files`, null, adminH)).json.uploadKinds;
    const names = kinds.map((k) => k.kind);
    assert.ok(names.includes("hr_approval") && !names.includes("payment_proof") && names.includes("id_front") && names.includes("portrait"), pkg);
    assert.equal(names.includes("passport"), pkg === "idg");
    assert.equal(names.includes("newbie_letter"), false, "the old name of hr_approval is not offered twice");
    assert.equal(names.includes("id_back"), pkg === "full");
    for (const k of kinds) assert.ok(k.label && k.label !== k.kind, `${k.kind} has a label`);
    for (const { kind } of kinds) {
      const [buf, type] = sample(kind);
      const r = await fetch(`${base}/api/admin/orders/${code}/files/${kind}`, { method: "POST", headers: { ...adminH, "Content-Type": type }, body: buf });
      assert.equal(r.status, 200, `${pkg} ${kind}: ${await r.text()}`);
    }
    const list = (await json("GET", `/api/admin/orders/${code}/files`, null, adminH)).json.files;
    for (const k of kinds) assert.equal(list.find((f) => f.kind === k.kind)?.label, k.label, k.kind);
    const hr = (await json("GET", `/api/admin/orders/${code}/files`, null, adminH)).json.files.find((f) => f.kind === "hr_approval");
    assert.ok(hr, "admin may add the letter even for a non-newbie");
  }
});

test("admin Add a file offers the member kinds only for a group, and the server still refuses kinds of the other delegate type", async () => {
  const idgReg = await register("Junior", "idg");
  const r = await fetch(`${base}/api/admin/orders/${idgReg.code}/files/id_back`, { method: "POST", headers: { ...adminH, "Content-Type": "application/pdf" }, body: PDF });
  assert.equal(r.status, 400);
  const vn = await register("Alumni");
  const names = (await json("GET", `/api/admin/orders/${vn.code}/files`, null, adminH)).json.uploadKinds.map((k) => k.kind);
  assert.ok(!names.some((k) => /_[23]$/.test(k)));
});
