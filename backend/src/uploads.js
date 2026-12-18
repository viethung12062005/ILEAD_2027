import crypto from "node:crypto";
import { ts } from "./db.js";
import { liveSql } from "./registration-live.js";
import { HttpError } from "./service.js";
import { packageById } from "./catalog.js";
import { canonicalIdName } from "./filename.js";
import { HR_KINDS, hrApprovalRequired, hrKindOf } from "./hr-approval.js";

export const MAX_FILE_BYTES = 5 * 1024 * 1024; // the older ID photo kind
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // largest per-kind limit (ID card photos); the route reads at most this much
export const MAX_FILES_PER_KIND = 3;
export const SIGNED_URL_TTL = 300; // seconds

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
/* A .docx is a ZIP (PK\x03\x04) whose entry names include [Content_Types].xml and word/. The names are stored in plain text in the ZIP headers. */
const isDocx = (b) => b.length > 30 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04 && b.includes("[Content_Types].xml", 0, "latin1") && b.includes("word/", 0, "latin1");

/* Detected from the first bytes, never from the client. */
const SIGNATURES = [
  { type: "image/jpeg", ext: "jpg", test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: "image/png", ext: "png", test: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { type: "image/webp", ext: "webp", test: (b) => b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP" },
  { type: "application/pdf", ext: "pdf", test: (b) => b.length > 5 && b.toString("latin1", 0, 5) === "%PDF-" },
  { type: DOCX, ext: "docx", test: isDocx }
];
const IMAGES = ["image/jpeg", "image/png", "image/webp"];
export const KINDS = {
  id_photo: IMAGES,
  /* National ID card, front and back (design/REGISTRATION.md): JPG, PNG or PDF, up to 5 files of 10 MB each per side. */
  id_front: ["image/jpeg", "image/png", "application/pdf"],
  id_back: ["image/jpeg", "image/png", "application/pdf"]
};
/* Group of 3: the ID card photos of members 2 and 3 (member 1 uses id_front / id_back). */
for (const n of [2, 3]) for (const side of ["front", "back"]) KINDS[`id_${side}_${n}`] = KINDS.id_front;
/* International delegates (IDG form): passport, namecard portrait and newbie_letter (the old name of the HR Approval letter). The identity card photo is id_front (one file). */
for (const k of ["passport", "portrait", "newbie_letter"]) KINDS[k] = KINDS.id_front;
/* Vietnam delegates also upload a portrait for the namecard (one per person: portrait, portrait_2, portrait_3), as JPG or PNG only. */
for (const k of ["portrait_2", "portrait_3"]) KINDS[k] = KINDS.id_front;
/* Signed HR Approval letter (Vietnam, Team Leader or Member of a local entity): Word document or PDF. One kind per person of a group. */
for (const k of HR_KINDS) KINDS[k] = ["application/pdf", DOCX];
export const VN_PORTRAIT_TYPES = ["image/jpeg", "image/png"];
export const IDG_ONLY_KINDS = ["passport", "newbie_letter"];
export const LIMITS = {
  id_photo: { maxBytes: 5 * 1024 * 1024, maxFiles: 3 },
  id_front: { maxBytes: 10 * 1024 * 1024, maxFiles: 5 },
  id_back: { maxBytes: 10 * 1024 * 1024, maxFiles: 5 }
};
for (const n of [2, 3]) for (const side of ["front", "back"]) LIMITS[`id_${side}_${n}`] = LIMITS.id_front;
for (const k of [...IDG_ONLY_KINDS, "portrait", "portrait_2", "portrait_3", ...HR_KINDS]) LIMITS[k] = { maxBytes: 10 * 1024 * 1024, maxFiles: 3 };
LIMITS.passport = { maxBytes: 10 * 1024 * 1024, maxFiles: 3 }; /* Passport 1 through Passport 3 */

/* Labels of every upload kind, in the order the admin "Add a file" select shows them. The single list the admin page reads (nothing is repeated in the website). */
const KIND_LABEL = { payment_proof: "Payment proof", id_photo: "ID photo (older form)", id_front: "ID card, front", id_back: "ID card, back", passport: "Passport", portrait: "Portrait", newbie_letter: "HR Approval letter", hr_approval: "HR Approval letter" };
const IDG_KIND_LABEL = { id_front: "Identity card" };
const IDG_KINDS = ["payment_proof", "id_front", "passport", "portrait", "newbie_letter", "hr_approval"];
export function kindLabel(kind, idg = false) {
  const m = /^(.+?)_([23])$/.exec(kind);
  const base = m ? m[1] : kind;
  const label = (idg && IDG_KIND_LABEL[base]) || KIND_LABEL[base] || kind.replace(/_/g, " ");
  return m ? `${label} (member ${m[2]})` : label;
}
/* Kinds a registration can hold: IDG has no members and no ID card back; Vietnam has no passport or newbie_letter; member kinds only for a group.
   newbie_letter is not offered: it is the old name of hr_approval. */
export function uploadKindsFor(idg, memberCount = 0) {
  const out = [];
  for (const k of Object.keys(KINDS)) {
    if (k === "newbie_letter") continue;
    const m = /^(.+?)_([23])$/.exec(k);
    const base = m ? m[1] : k;
    if (idg ? (m || !IDG_KINDS.includes(base)) : IDG_ONLY_KINDS.includes(base)) continue;
    if (m && Number(m[2]) > memberCount + 1) continue;
    out.push({ kind: k, label: kindLabel(k, idg) });
  }
  return out;
}

export function detectType(buf) {
  return SIGNATURES.find((s) => s.test(buf)) || null;
}

export function createUploads({ db, storage, svc, now }) {
  const need = () => { if (!storage) throw new HttpError(503, "File storage not configured.", "unconfigured"); return storage; };

  /* Customer side: the registration's poll token (X-Order-Token) proves ownership, as for status. */
  async function attach(code, pollToken, kind, buf, declaredType, fileNameHeader, { admin = null } = {}) {
    const store = need();
    if (!Object.hasOwn(KINDS, kind)) throw new HttpError(400, "Unknown file kind.", "bad_request");
    /* Admin route: the signed-in admin stands in for the registration token, but only a live registration takes files. */
    const registration = admin
      ? (await db.query(`SELECT code, name, package_id FROM registrations WHERE code=$1 AND ${liveSql()}`, [String(code || "").toUpperCase()])).rows[0]
        || (() => { throw new HttpError(404, "Registration not found.", "not_found"); })()
      : await svc.registrationByUploadToken(code, pollToken);
    /* Delegate type decides the kinds: IDG has passport, portrait, newbie_letter (older pages) and one identity card photo (id_front); Vietnam has front/back (and the member kinds). */
    const idg = packageById(registration.package_id)?.delegateType === "idg";
    if (IDG_ONLY_KINDS.includes(kind) ? !idg : idg && /^(id_(back|front_|back_)|portrait_)/.test(kind)) throw new HttpError(400, "This file kind is not used for your delegate type.", "kind_not_allowed");
    if (idg && /^hr_approval_/.test(kind)) throw new HttpError(400, "This file kind is not used for your delegate type.", "kind_not_allowed");
    let originalName = null;
    if (fileNameHeader !== undefined) {
      try { originalName = decodeURIComponent(fileNameHeader); } catch { throw new HttpError(400, "Invalid X-File-Name.", "bad_request"); }
      // eslint-disable-next-line no-control-regex -- Reject control characters in file names.
      if (originalName.length > 200 || /[\x00-\x1f\x7f]/.test(originalName)) throw new HttpError(400, "Invalid X-File-Name.", "bad_request");
    }
    const regRow = (await db.query("SELECT data_json FROM registration_forms WHERE registration_code=$1", [registration.code])).rows[0];
    const data = regRow?.data_json ? JSON.parse(regRow.data_json) : {};
    if (HR_KINDS.includes(kind) && !admin) {
      /* Delegates: only newbies may add the letter (src/hr-approval.js); person 2 and 3 are the members of a Vietnam group. An admin may add it for anyone. */
      const person = kind === "hr_approval" ? data : (data.members || [])[Number(kind.slice(-1)) - 2];
      if (!hrApprovalRequired(person?.role, idg ? "idg" : "vn")) throw new HttpError(400, "An HR Approval letter is only needed for newbies.", "kind_not_allowed");
    }
    if (!buf.length) throw new HttpError(400, "The file is empty.", "empty_file");
    const lim = LIMITS[kind];
    if (buf.length > lim.maxBytes) throw new HttpError(413, `File too large (${lim.maxBytes / 1048576} MB maximum).`, "file_too_large");
    const found = detectType(buf);
    if (!found || !(!idg && kind.startsWith("portrait") ? VN_PORTRAIT_TYPES : KINDS[kind]).includes(found.type)) throw new HttpError(415, "Unsupported file type.", "unsupported_media_type");
    if (String(declaredType || "").split(";")[0].trim().toLowerCase() !== found.type) {
      throw new HttpError(415, "File content does not match its Content-Type.", "type_mismatch");
    }
    const n = (await db.query("SELECT count(*)::int AS n FROM registration_files WHERE registration_code=$1 AND kind=$2", [registration.code, kind])).rows[0].n;
    if (n >= lim.maxFiles) throw new HttpError(409, "Too many files for this registration.", "too_many_files");
    /* Every upload, public or admin, gets a server-made name; registrants never rename anything. */
    originalName = canonicalIdName(kind, originalName, registration, data, found.ext, n + 1) ?? originalName;
    const nameOk = null, expectedName = null;
    const id = crypto.randomBytes(12).toString("hex");
    const key = `uploads/${crypto.randomBytes(24).toString("hex")}.${found.ext}`; // random: no user-supplied name ever reaches the key
    await store.put(key, buf, found.type);
    try {
      await db.query(
        `INSERT INTO registration_files (id, registration_code, kind, object_key, content_type, size_bytes, created_at, original_name, name_ok) VALUES ($1,$2,$3,$4,$5,$6,${ts(7)},$8,$9)`,
        [id, registration.code, kind, key, found.type, buf.length, now(), originalName, nameOk]
      );
    } catch (e) {
      await store.delete(key).catch(() => {});
      throw e;
    }
    if (admin) {
      await db.query(`INSERT INTO registration_edits (registration_code, at, by_user, kind, changes) VALUES ($1,${ts(2)},$3,'file',$4)`,
        [registration.code, now(), String(admin).slice(0, 80), JSON.stringify({ added: kind, size: buf.length, type: found.type })]);
    }
    return { id, kind, contentType: found.type, size: buf.length, nameOk, expectedName };
  }

  /* Admin side (the route checks admin auth first): metadata plus a short-lived signed link per file. */
  async function listForAdmin(code, withUrls = true) {
    const store = withUrls ? need() : null;
    const c = String(code || "").toUpperCase();
    if (!(await db.query("SELECT 1 FROM registrations WHERE code=$1", [c])).rows.length) throw new HttpError(404, "Registration not found.", "not_found");
    const rows = (await db.query("SELECT id, kind, object_key, content_type, size_bytes, original_name, name_ok FROM registration_files WHERE registration_code=$1 ORDER BY created_at, id", [c])).rows;
    const reg = (await db.query("SELECT o.name, o.package_id, r.data_json FROM registrations o LEFT JOIN registration_forms r ON r.registration_code=o.code WHERE o.code=$1", [c])).rows[0];
    const data = reg?.data_json ? JSON.parse(reg.data_json) : {};
    const leadWho = [data.full_name || reg?.name, data.lc_oe_ig || data.entity || data.nation].filter(Boolean).join(" - ");
    const idgRegistration = packageById(reg?.package_id)?.delegateType === "idg";
    const IDG_LABEL = { id_front: "Identity card", passport: "Passport", portrait: "Portrait", newbie_letter: "HR Approval letter" };
    const members = Array.isArray(data.members) ? data.members : [];
    const seen = {};
    return Promise.all(rows.map(async (r) => {
      /* Download name by the rule "[full name] - [LC/OE] - Front/Back" (a counter when a side has several files). Built from stored data, never from the upload. */
      let downloadName = null;
      const stored = canonicalIdName(r.kind, r.original_name, { name: reg?.name }, data, { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "application/pdf": "pdf", [DOCX]: "docx" }[r.content_type] || "bin", (seen[`n:${r.kind}`] = (seen[`n:${r.kind}`] || 0) + 1));
      const km = /^id_(front|back)(?:_([23]))?$/.exec(r.kind);
      if (idgRegistration && IDG_LABEL[r.kind]) {
        const i = (seen[r.kind] = (seen[r.kind] || 0) + 1);
        const ext = { "image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf" }[r.content_type] || "bin";
        downloadName = `${[leadWho, IDG_LABEL[r.kind]].filter(Boolean).join(" - ").replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim()}${i > 1 ? ` (${i})` : ""}.${ext}`;
      } else if (!idgRegistration && /^portrait(?:_[23])?$/.test(r.kind)) {
        const n = r.kind === "portrait" ? null : Number(r.kind.slice(-1));
        const person = n ? members[n - 2] : null;
        const who = n ? [person?.full_name || `Member ${n}`, person?.entity || person?.nation].filter(Boolean).join(" - ") : leadWho;
        const i = (seen[r.kind] = (seen[r.kind] || 0) + 1);
        const ext = { "image/jpeg": "jpg", "image/png": "png" }[r.content_type] || "bin";
        downloadName = `${[who, "Portrait"].filter(Boolean).join(" - ").replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim()}${i > 1 ? ` (${i})` : ""}.${ext}`;
      } else if (HR_KINDS.includes(r.kind)) {
        const n = r.kind === "hr_approval" ? null : Number(r.kind.slice(-1));
        const person = n ? members[n - 2] : null;
        const who = n ? [person?.full_name || `Member ${n}`, person?.entity || person?.nation].filter(Boolean).join(" - ") : leadWho;
        const i = (seen[r.kind] = (seen[r.kind] || 0) + 1);
        const ext = { "application/pdf": "pdf", [DOCX]: "docx" }[r.content_type] || "bin";
        downloadName = `${[who, "HR Approval letter"].filter(Boolean).join(" - ").replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim()}${i > 1 ? ` (${i})` : ""}.${ext}`;
      } else if (km) {
        const side = km[1] === "front" ? "Front" : "Back";
        const person = km[2] ? members[Number(km[2]) - 2] : null;
        const who = km[2] ? [person?.full_name || `Member ${km[2]}`, person?.entity || person?.nation].filter(Boolean).join(" - ") : leadWho;
        const i = (seen[r.kind] = (seen[r.kind] || 0) + 1);
        const ext = { "image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf" }[r.content_type] || "bin";
        downloadName = `${[who, side].filter(Boolean).join(" - ").replace(/[\\/:*?"<>|\r\n]+/g, " ").replace(/\s+/g, " ").trim()}${i > 1 ? ` (${i})` : ""}.${ext}`;
      }
      /* The server-made name of the file (same rule as at upload; rebuilt from the stored data, so older files get it too). */
      if (stored && !(idgRegistration && r.kind === "id_front")) { const i = seen[`n:${r.kind}`]; downloadName = i > 1 && r.kind !== "passport" ? stored.replace(/(\.[a-z0-9]+)$/i, ` (${i})$1`) : stored; }
      return {
        id: r.id, kind: r.kind, label: kindLabel(r.kind, idgRegistration), contentType: r.content_type, size: r.size_bytes, downloadName,
        originalName: r.original_name, nameOk: r.name_ok, expectedName: null,
        ...(store ? { url: await store.signedGetUrl(r.object_key, SIGNED_URL_TTL, downloadName, { inline: true, contentType: r.content_type }), expiresInSeconds: SIGNED_URL_TTL } : {})
      };
    }));
  }

  /* The kinds the admin "Add a file" select offers for this registration (the single list; see uploadKindsFor). */
  async function kindsForAdmin(code) {
    const c = String(code || "").toUpperCase();
    const reg = (await db.query("SELECT o.package_id, r.data_json FROM registrations o LEFT JOIN registration_forms r ON r.registration_code=o.code WHERE o.code=$1", [c])).rows[0];
    if (!reg) throw new HttpError(404, "Registration not found.", "not_found");
    const data = reg.data_json ? JSON.parse(reg.data_json) : {};
    return uploadKindsFor(packageById(reg.package_id)?.delegateType === "idg", Array.isArray(data.members) ? data.members.length : 0);
  }

  /* What the registration still needs, one block per person: `have` is true once at least one file of that kind exists. The registration's poll token or an upload ticket opens it. */
  async function checklist(code, token) {
    const registration = await svc.registrationByUploadToken(code, token);
    const idg = packageById(registration.package_id)?.delegateType === "idg";
    const d = JSON.parse((await db.query("SELECT data_json FROM registration_forms WHERE registration_code=$1", [registration.code])).rows[0]?.data_json || "{}");
    const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
    let names = [d.full_name, ...(Array.isArray(d.members) ? d.members.map((m) => m?.full_name) : [])].map(clean).filter(Boolean);
    if (names.length === 1 && Array.isArray(d.group_members) && d.group_members.length) names = d.group_members.map(clean).filter(Boolean);
    names = (names.length ? names : [clean(registration.name)]).slice(0, 3);
    const have = new Set((await db.query("SELECT DISTINCT kind FROM registration_files WHERE registration_code=$1", [registration.code])).rows.map((r) => r.kind));
    const item = (kind, label, optional = false) => ({ kind, label, optional, have: have.has(kind) });
    const people = idg
      ? [{ no: 1, name: names[0], items: [item("id_front", "Identity card"), item("passport", "Passport"), item("portrait", "Portrait photo"), ...(hrApprovalRequired(d.role, "idg") ? [{ kind: "hr_approval", label: "HR Approval letter (signed)", optional: false, have: have.has("hr_approval") || have.has("newbie_letter") }] : [])] }]
      : names.map((name, i) => {
        const s = i ? `_${i + 1}` : "";
        const role = i === 0 ? d.role : (Array.isArray(d.members) ? d.members[i - 1]?.role : undefined);
        const items = [item(`id_front${s}`, "ID card, front"), item(`id_back${s}`, "ID card, back"), item(`portrait${s}`, "Portrait photo")];
        if (hrApprovalRequired(role, idg ? "idg" : "vn")) items.push(item(hrKindOf(i + 1), "HR Approval letter (signed)", !idg));
        return { no: i + 1, name, items };
      });
    return { ok: true, code: registration.code, idg, people, complete: people.every((p) => p.items.every((it) => it.optional || it.have)) };
  }

  return { attach, listForAdmin, kindsForAdmin, checklist };
}
