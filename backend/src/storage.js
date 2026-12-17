import { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

/* Storage interface: put(key, body, contentType), delete(key), signedGetUrl(key, ttlSeconds). Objects are always private. */

export const MAX_SIGNED_TTL = 900; // seconds; links stay short-lived whatever the caller asks for

export const INLINE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

const clampTtl = (s) => Math.min(Math.max(Math.floor(Number(s) || 0), 1), MAX_SIGNED_TTL);

/* Cloudflare R2 through its S3-compatible API. */
export function createR2Storage({ accountId, accessKeyId, secretAccessKey, bucket, client = null }) {
  const s3 = client ?? new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey }
  });
  return {
    name: "r2",
    async put(key, body, contentType) {
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
    },
    async delete(key) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
    /* downloadName (optional) becomes the file name the browser saves under, through Content-Disposition on the signed response.
       { inline: true, contentType } opens the file in the browser instead (PDF and images only, from an allow-list): the signed response then
       carries Content-Disposition inline and the stored content type, so an uploaded file can never be served as HTML. */
    signedGetUrl(key, ttlSeconds = 300, downloadName = null, { inline = false, contentType = null } = {}) {
      const showInline = inline && INLINE_TYPES.includes(contentType);
      const cmd = new GetObjectCommand({
        Bucket: bucket, Key: key,
        ...(showInline
          ? { ResponseContentDisposition: `inline${downloadName ? `; filename*=UTF-8''${encodeURIComponent(downloadName)}` : ""}`, ResponseContentType: contentType }
          : downloadName ? { ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}` } : {})
      });
      return getSignedUrl(s3, cmd, { expiresIn: clampTtl(ttlSeconds) });
    }
  };
}

/* In-memory fake for tests and local development. */
export function createMemoryStorage({ now = () => Date.now() } = {}) {
  const objects = new Map();
  return {
    name: "memory",
    objects,
    async put(key, body, contentType) { objects.set(key, { body: Buffer.from(body), contentType }); },
    async delete(key) { objects.delete(key); },
    async signedGetUrl(key, ttlSeconds = 300, _downloadName = null, { inline = false, contentType = null } = {}) {
      if (!objects.has(key)) throw new Error("No such object.");
      const show = inline && INLINE_TYPES.includes(contentType);
      return `memory://uploads/${key}?expires=${now() + clampTtl(ttlSeconds) * 1000}${show ? `&disposition=inline&type=${encodeURIComponent(contentType)}` : ""}`;
    }
  };
}

/* R2 when all four R2_* variables are set; nothing when only some are (misconfiguration); the in-memory fake outside production.
   In production without R2 it returns null and the upload routes answer 503. */
export function createStorage(env, { prod = false } = {}) {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = env;
  const set = [R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET].filter(Boolean).length;
  if (set === 4) {
    return createR2Storage({ accountId: R2_ACCOUNT_ID, accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY, bucket: R2_BUCKET });
  }
  if (set > 0) throw new Error("Incomplete R2 configuration: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET are all required.");
  return prod ? null : createMemoryStorage();
}
