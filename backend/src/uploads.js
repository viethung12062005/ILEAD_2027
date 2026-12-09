import crypto from "node:crypto";
import { ts } from "./db.js";
import { HttpError } from "./service.js";

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_FILES_PER_KIND = 3;
export const SIGNED_URL_TTL = 300; // seconds

/* Detected from the first bytes, never from the client. */
const SIGNATURES = [
  { type: "image/jpeg", ext: "jpg", test: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: "image/png", ext: "png", test: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { type: "image/webp", ext: "webp", test: (b) => b.length > 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP" },
  { type: "application/pdf", ext: "pdf", test: (b) => b.length > 5 && b.toString("latin1", 0, 5) === "%PDF-" }
];
const IMAGES = ["image/jpeg", "image/png", "image/webp"];
export const KINDS = { id_photo: IMAGES, payment_proof: [...IMAGES, "application/pdf"] };

export function detectType(buf) {
  return SIGNATURES.find((s) => s.test(buf)) || null;
}

export function createUploads({ db, storage, svc, now }) {
  const need = () => { if (!storage) throw new HttpError(503, "File storage not configured.", "unconfigured"); return storage; };

  /* Customer side: the order's poll token (X-Order-Token) proves ownership, as for cancel and status. */
  async function attach(code, pollToken, kind, buf, declaredType) {
    const store = need();
    if (!Object.hasOwn(KINDS, kind)) throw new HttpError(400, "Unknown file kind.", "bad_request");
    const order = await svc.orderByPollToken(code, pollToken);
    if (!buf.length) throw new HttpError(400, "The file is empty.", "empty_file");
    if (buf.length > MAX_FILE_BYTES) throw new HttpError(413, "File too large (5 MB maximum).", "file_too_large");
    const found = detectType(buf);
    if (!found || !KINDS[kind].includes(found.type)) throw new HttpError(415, "Unsupported file type.", "unsupported_media_type");
    if (String(declaredType || "").split(";")[0].trim().toLowerCase() !== found.type) {
      throw new HttpError(415, "File content does not match its Content-Type.", "type_mismatch");
    }
    const n = (await db.query("SELECT count(*)::int AS n FROM order_files WHERE order_code=$1 AND kind=$2", [order.code, kind])).rows[0].n;
    if (n >= MAX_FILES_PER_KIND) throw new HttpError(409, "Too many files for this order.", "too_many_files");
    const id = crypto.randomBytes(12).toString("hex");
    const key = `uploads/${crypto.randomBytes(24).toString("hex")}.${found.ext}`; // random: no user-supplied name ever reaches the key
    await store.put(key, buf, found.type);
    try {
      await db.query(
        `INSERT INTO order_files (id, order_code, kind, object_key, content_type, size_bytes, created_at) VALUES ($1,$2,$3,$4,$5,$6,${ts(7)})`,
        [id, order.code, kind, key, found.type, buf.length, now()]
      );
    } catch (e) {
      await store.delete(key).catch(() => {});
      throw e;
    }
    return { id, kind, contentType: found.type, size: buf.length };
  }

  /* Admin side (the route checks admin auth first): metadata plus a short-lived signed link per file. */
  async function listForAdmin(code) {
    const store = need();
    const c = String(code || "").toUpperCase();
    if (!(await db.query("SELECT 1 FROM orders WHERE code=$1", [c])).rows.length) throw new HttpError(404, "Order not found.", "not_found");
    const rows = (await db.query("SELECT id, kind, object_key, content_type, size_bytes FROM order_files WHERE order_code=$1 ORDER BY created_at, id", [c])).rows;
    return Promise.all(rows.map(async (r) => ({
      id: r.id, kind: r.kind, contentType: r.content_type, size: r.size_bytes,
      url: await store.signedGetUrl(r.object_key, SIGNED_URL_TTL), expiresInSeconds: SIGNED_URL_TTL
    })));
  }

  return { attach, listForAdmin };
}
