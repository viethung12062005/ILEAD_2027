import crypto from "node:crypto";
import { ts, ms } from "./db.js";
import { HttpError } from "./service.js";
import { detectType, MAX_UPLOAD_BYTES } from "./uploads.js";

/* Finance documents on a registration, or on one of its ledger rows: the VAT invoice, the signed VAT adjustment record, proof of a refund and
   other documents. An attachment is a stored file (PDF, JPG, PNG or WebP, up to 10 MB) or an https link that is only stored and shown, never
   fetched by the server. Removal is soft: the row stays with deleted_at / deleted_by (a stored file is kept in the bucket too).
   "VAT attached" is registrations.vat_document_at IS NOT NULL: set when a vat_document is added to a PAID registration, recomputed on removal. */
export const ATTACHMENT_KINDS = ["vat_document", "vat_adjustment_record", "refund_proof", "other_document"];
export const MAX_ATTACHMENTS = 30;
export const ATTACHMENT_URL_TTL = 300;
const ID_RE = /^att_[0-9a-f]{32}$/;
const CODE_RE = /^ILD[23456789A-HJ-NP-Z]{8}$/;
const ALLOWED = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

export function createAttachments({ db, storage, now }) {
  const bad = (m, code = "bad_request") => new HttpError(400, m, code);
  const notFound = () => new HttpError(404, "Not found.", "not_found");
  const one = async (q, text, params) => (await q.query(text, params)).rows[0];
  const vCode = (c) => { const code = String(c || "").toUpperCase(); if (!CODE_RE.test(code)) throw notFound(); return code; };
  const vKind = (k) => { if (!ATTACHMENT_KINDS.includes(k)) throw bad(`"kind" must be one of ${ATTACHMENT_KINDS.join(", ")}.`); return k; };
  const vName = (v) => {
    if (v === undefined || v === null || v === "") return null;
    // eslint-disable-next-line no-control-regex -- Reject control characters in names.
    if (typeof v !== "string" || v.trim().length > 200 || /[\x00-\x1f\x7f]/.test(v)) throw bad("\"name\" must be text of at most 200 characters.");
    return v.trim() || null;
  };
  const view = (r) => ({ id: r.id, orderCode: r.registration_code, adjustmentId: r.adjustment_id, kind: r.kind, name: r.name, isLink: r.url != null, url: r.url, contentType: r.content_type, size: r.size_bytes == null ? null : Number(r.size_bytes), createdAt: r.created_at, createdBy: r.created_by });
  const COLS = `id, registration_code, adjustment_id, kind, name, url, content_type, size_bytes, ${ms("created_at")} AS created_at, created_by`;

  async function context(q, codeRaw, { kind, adjustmentId }) {
    const code = vCode(codeRaw);
    const o = await one(q, "SELECT code, status FROM registrations WHERE code=$1 FOR UPDATE", [code]);
    if (!o) throw new HttpError(404, "Registration not found.", "not_found");
    if (kind === "vat_document" && o.status !== "PAID") throw new HttpError(409, "A VAT document can only be attached to a paid registration.", "not_paid");
    if (adjustmentId) {
      if (!/^adj_[0-9a-f]{32}$/.test(adjustmentId) || !(await one(q, "SELECT 1 FROM registration_adjustments WHERE id=$1 AND registration_code=$2", [adjustmentId, code]))) throw bad("\"adjustmentId\" is not a ledger row of this registration.", "bad_adjustment");
    }
    if (Number((await one(q, "SELECT count(*)::int AS n FROM registration_attachments WHERE registration_code=$1 AND deleted_at IS NULL", [code])).n) >= MAX_ATTACHMENTS) throw new HttpError(409, "Too many attachments for this registration.", "too_many_attachments");
    return o;
  }

  async function markVat(q, code, by) {
    const latest = await one(q, "SELECT created_by, created_at FROM registration_attachments WHERE registration_code=$1 AND kind='vat_document' AND deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1", [code]);
    if (latest) await q.query("UPDATE registrations SET vat_document_at=$2, vat_document_by=$3 WHERE code=$1", [code, latest.created_at, latest.created_by]);
    else await q.query("UPDATE registrations SET vat_document_at=NULL, vat_document_by=NULL WHERE code=$1", [code]);
    void by;
  }

  async function insert(q, { id, code, adjustmentId, kind, name, key, url, type, size, by }) {
    await q.query(
      `INSERT INTO registration_attachments (id, registration_code, adjustment_id, kind, name, storage_key, url, content_type, size_bytes, created_at, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,${ts(10)},$11)`,
      [id, code, adjustmentId || null, kind, name, key, url, type, size, now(), by]
    );
    if (kind === "vat_document") await markVat(q, code, by);
  }
  const newId = () => "att_" + crypto.randomBytes(16).toString("hex");

  /* A link: https only, at most 2000 characters, stored as given and never fetched. */
  async function addLink(codeRaw, body, by) {
    if (!body || typeof body !== "object" || Array.isArray(body)) throw bad("Send a JSON object.");
    for (const k of Object.keys(body)) if (!["kind", "url", "name", "adjustmentId"].includes(k)) throw bad(`Unknown field "${k.slice(0, 40)}".`);
    const kind = vKind(body.kind), name = vName(body.name);
    const url = typeof body.url === "string" ? body.url.trim() : "";
    let parsed = null;
    try { parsed = new URL(url); } catch { /* checked below */ }
    if (!url || url.length > 2000 || !parsed || parsed.protocol !== "https:" || !parsed.hostname || parsed.username || parsed.password) throw bad("\"url\" must be an https link of at most 2000 characters.", "bad_url");
    const id = newId(), code = vCode(codeRaw);
    await db.tx(async (q) => {
      await context(q, code, { kind, adjustmentId: body.adjustmentId });
      await insert(q, { id, code, adjustmentId: body.adjustmentId, kind, name, key: null, url, type: null, size: null, by });
    });
    return view(await one(db, `SELECT ${COLS} FROM registration_attachments WHERE id=$1`, [id]));
  }

  /* A file sent as raw bytes; the type is detected from the content and must match the Content-Type header. */
  async function addFile(codeRaw, kindRaw, buf, declaredType, fileNameHeader, adjustmentId, by) {
    if (!storage) throw new HttpError(503, "File storage not configured.", "unconfigured");
    const kind = vKind(kindRaw), code = vCode(codeRaw);
    let name = null;
    if (fileNameHeader !== undefined) { try { name = vName(decodeURIComponent(fileNameHeader)); } catch (e) { if (e instanceof HttpError) throw e; throw bad("Invalid X-File-Name."); } }
    if (!buf.length) throw new HttpError(400, "The file is empty.", "empty_file");
    if (buf.length > MAX_UPLOAD_BYTES) throw new HttpError(413, "File too large (10 MB maximum).", "file_too_large");
    const found = detectType(buf);
    if (!found || !ALLOWED.includes(found.type)) throw new HttpError(415, "Unsupported file type.", "unsupported_media_type");
    if (String(declaredType || "").split(";")[0].trim().toLowerCase() !== found.type) throw new HttpError(415, "File content does not match its Content-Type.", "type_mismatch");
    const id = newId(), key = `attachments/${crypto.randomBytes(24).toString("hex")}.${found.ext}`;
    /* Checks first (a rejected request stores nothing), then the object, then the row. */
    await db.tx((q) => context(q, code, { kind, adjustmentId: adjustmentId || undefined }));
    await storage.put(key, buf, found.type);
    try {
      await db.tx(async (q) => {
        await context(q, code, { kind, adjustmentId: adjustmentId || undefined });
        await insert(q, { id, code, adjustmentId: adjustmentId || undefined, kind, name, key, url: null, type: found.type, size: buf.length, by });
      });
    } catch (e) { await storage.delete(key).catch(() => {}); throw e; }
    return view(await one(db, `SELECT ${COLS} FROM registration_attachments WHERE id=$1`, [id]));
  }

  /* Every live attachment with a short-lived signed link for files; the link opens PDFs and images inline in the browser. */
  async function list(codeRaw) {
    const code = vCode(codeRaw);
    if (!(await one(db, "SELECT 1 FROM registrations WHERE code=$1", [code]))) throw new HttpError(404, "Registration not found.", "not_found");
    const rows = (await db.query(`SELECT ${COLS}, storage_key FROM registration_attachments WHERE registration_code=$1 AND deleted_at IS NULL ORDER BY created_at, id`, [code])).rows;
    return Promise.all(rows.map(async (r) => ({
      ...view(r),
      ...(r.storage_key ? { downloadUrl: await storage.signedGetUrl(r.storage_key, ATTACHMENT_URL_TTL, r.name ? r.name.replace(/[\\/:*?"<>|\r\n]+/g, " ") : null, { inline: true, contentType: r.content_type }), expiresInSeconds: ATTACHMENT_URL_TTL } : {})
    })));
  }

  async function remove(idRaw, by) {
    if (!ID_RE.test(String(idRaw || ""))) throw notFound();
    await db.tx(async (q) => {
      const a = await one(q, "SELECT id, registration_code, kind, deleted_at FROM registration_attachments WHERE id=$1 FOR UPDATE", [idRaw]);
      if (!a) throw notFound();
      if (a.deleted_at) throw new HttpError(409, "This attachment was already removed.", "already_removed");
      await q.query(`UPDATE registration_attachments SET deleted_at=${ts(1)}, deleted_by=$2 WHERE id=$3`, [now(), by, a.id]);
      if (a.kind === "vat_document") await markVat(q, a.registration_code, by);
    });
    return { id: idRaw, removed: true };
  }

  return { addLink, addFile, list, remove };
}
