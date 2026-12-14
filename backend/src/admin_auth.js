import crypto from "node:crypto";
import { HttpError } from "./service.js";
import { ts } from "./db.js";

/* Personal admin accounts. Passwords are hashed with scrypt (N=2^15, r=8, p=1, random 16-byte salt) and stored as
   scrypt$N$r$p$salt$hash (base64url). A session is a signed token: ils1.<payload>.<hmac>, payload = { u: user id, i: issued ms, e: expiry ms }.
   The user row is read on every request, so deactivating a user or changing their password ends their sessions at once. */
const SCRYPT = { N: 1 << 15, r: 8, p: 1 };
const KEYLEN = 32;
const MAXMEM = 256 * 1024 * 1024; // N=2^15, r=8 needs about 32 MiB; Node's default limit is exactly that, so raise it
export const MIN_PASSWORD = 12;
const MAX_PASSWORD = 200; // scrypt cost grows with input length only through the HMAC prefix, but keep the body bounded anyway
import { ROLES } from "./rbac.js";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/* An account is named by a short user name (letters, digits, dot, underscore, hyphen) or, as before, by an e-mail address. */
const USER_RE = /^[a-z0-9][a-z0-9._-]{2,39}$/;
export const validAdminLogin = (v) => USER_RE.test(v) || (EMAIL_RE.test(v) && v.length <= 254);
const TOKEN_PREFIX = "ils1";
const b64u = (buf) => Buffer.from(buf).toString("base64url");

const scrypt = (password, salt, { N, r, p }, keylen = KEYLEN) =>
  new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, keylen, { N, r, p, maxmem: MAXMEM }, (err, key) => (err ? reject(err) : resolve(key)));
  });

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${b64u(salt)}$${b64u(key)}`;
}

/* Constant-time compare; a malformed stored hash simply does not match. */
export async function verifyPassword(password, stored) {
  const parts = String(stored || "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [N, r, p] = parts.slice(1, 4).map(Number);
  if (![N, r, p].every((x) => Number.isInteger(x) && x > 0) || N > 1 << 20) return false;
  const salt = Buffer.from(parts[4], "base64url");
  const want = Buffer.from(parts[5], "base64url");
  if (!want.length) return false;
  const got = await scrypt(password, salt, { N, r, p }, want.length);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

export const normAdminEmail = (v) => String(v ?? "").trim().toLowerCase();

const pub = (r) => ({
  id: Number(r.id), email: r.email, name: r.name, role: r.role, active: r.active,
  createdAt: r.created_at ? new Date(r.created_at).toISOString() : null, createdBy: r.created_by || null,
  lastLoginAt: r.last_login_at ? new Date(r.last_login_at).toISOString() : null
});
const COLS = "id, email, name, password_hash, role, active, created_at, created_by, last_login_at, (extract(epoch from password_changed_at) * 1000)::bigint AS password_changed_ms";
const bad = (m) => new HttpError(400, m, "bad_request");

export function createAdminAuth({ db, secret, now, sessionHours = 12 }) {
  const ttlMs = Math.max(1, Number(sessionHours) || 12) * 3600 * 1000;
  const sign = (body) => crypto.createHmac("sha256", secret).update(body).digest();
  /* A hash of a throwaway password: an unknown user still pays for one scrypt, so response time does not reveal accounts. */
  let dummyHash = null;
  const dummy = async () => (dummyHash ||= await hashPassword(crypto.randomBytes(12).toString("hex")));

  const issue = (id) => {
    const iat = now();
    const body = `${TOKEN_PREFIX}.${b64u(JSON.stringify({ u: Number(id), i: iat, e: iat + ttlMs }))}`;
    return { token: `${body}.${b64u(sign(body))}`, expiresAt: new Date(iat + ttlMs).toISOString() };
  };

  const byId = async (id) => (await db.query(`SELECT ${COLS} FROM admin_users WHERE id=$1`, [id])).rows[0];

  /* Bearer value -> active user row, or null for anything wrong (format, signature, expiry, unknown or inactive user, stale password). */
  async function userFromToken(token) {
    const parts = String(token || "").split(".");
    if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return null;
    const want = sign(`${parts[0]}.${parts[1]}`);
    const got = Buffer.from(parts[2], "base64url");
    if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
    let p;
    try { p = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")); } catch { return null; }
    if (!p || !Number.isSafeInteger(p.u) || !Number.isFinite(p.i) || !Number.isFinite(p.e)) return null;
    if (now() >= p.e) return null;
    const row = await byId(p.u);
    if (!row || !row.active || p.i < Number(row.password_changed_ms)) return null;
    return pub(row);
  }

  async function login(emailRaw, password) {
    const email = normAdminEmail(emailRaw);
    if (typeof password !== "string" || !email || email.length > 254 || password.length > MAX_PASSWORD) {
      throw new HttpError(401, "Wrong user or password.", "invalid_credentials");
    }
    const row = (await db.query(`SELECT ${COLS} FROM admin_users WHERE lower(email)=$1`, [email])).rows[0];
    const ok = await verifyPassword(password, row ? row.password_hash : await dummy());
    if (!row || !ok || !row.active) throw new HttpError(401, "Wrong user or password.", "invalid_credentials");
    await db.query(`UPDATE admin_users SET last_login_at=${ts(1)} WHERE id=$2`, [now(), row.id]);
    return { ...issue(row.id), user: pub(row) };
  }

  const vName = (v) => {
    if (typeof v !== "string" || !v.trim() || v.trim().length > 80) throw bad("\"name\" must be text of 1 to 80 characters.");
    return v.trim();
  };
  const vRole = (v) => { if (!ROLES.includes(v)) throw bad("\"role\" must be owner, promo, dele or fl."); return v; };
  const vPassword = (v) => {
    if (typeof v !== "string" || v.length < MIN_PASSWORD || v.length > MAX_PASSWORD) throw bad(`"password" must be ${MIN_PASSWORD} to ${MAX_PASSWORD} characters.`);
    return v;
  };
  const checkKeys = (b, allowed) => {
    if (!b || typeof b !== "object" || Array.isArray(b)) throw bad("Send a JSON object.");
    for (const k of Object.keys(b)) if (!allowed.includes(k)) throw bad(`Unknown field "${k.slice(0, 40)}".`);
  };

  async function list() {
    return (await db.query(`SELECT ${COLS} FROM admin_users ORDER BY id`)).rows.map(pub);
  }

  async function create(body, by) {
    checkKeys(body, ["email", "name", "role", "password"]);
    const email = normAdminEmail(body.email);
    if (!validAdminLogin(email)) throw bad("\"email\" must be a user name (3 to 40 letters, digits, dots, underscores or hyphens) or an e-mail address.");
    const name = vName(body.name), role = vRole(body.role), password = vPassword(body.password);
    const hash = await hashPassword(password);
    try {
      const r = await db.query(
        `INSERT INTO admin_users (email, name, password_hash, role, created_at, created_by, password_changed_at) VALUES ($1,$2,$3,$4,${ts(5)},$6,${ts(5)}) RETURNING ${COLS}`,
        [email, name, hash, role, now(), by]
      );
      return pub(r.rows[0]);
    } catch (e) {
      if (e?.code === "23505") throw new HttpError(409, "An account with this user name already exists.", "email_taken");
      throw e;
    }
  }

  async function update(idRaw, body) {
    if (!/^[0-9]{1,15}$/.test(String(idRaw))) throw new HttpError(404, "Not found.", "not_found");
    checkKeys(body, ["name", "role", "active", "password"]);
    if (!Object.keys(body).length) throw bad("Nothing to change.");
    const name = body.name === undefined ? undefined : vName(body.name);
    const role = body.role === undefined ? undefined : vRole(body.role);
    if (body.active !== undefined && typeof body.active !== "boolean") throw bad("\"active\" must be true or false.");
    const hash = body.password === undefined ? undefined : await hashPassword(vPassword(body.password));
    return db.tx(async (q) => {
      /* Lock every owner row so two concurrent demotions cannot both pass the last-owner check. */
      await q.query("SELECT id FROM admin_users WHERE role='owner' ORDER BY id FOR UPDATE");
      const cur = (await q.query(`SELECT ${COLS} FROM admin_users WHERE id=$1 FOR UPDATE`, [idRaw])).rows[0];
      if (!cur) throw new HttpError(404, "Not found.", "not_found");
      const nextRole = role ?? cur.role, nextActive = body.active ?? cur.active;
      if (cur.role === "owner" && cur.active && (nextRole !== "owner" || !nextActive)) {
        const others = (await q.query("SELECT count(*)::int AS n FROM admin_users WHERE role='owner' AND active AND id<>$1", [cur.id])).rows[0].n;
        if (!others) throw new HttpError(409, "The last active owner cannot be deactivated or demoted.", "last_owner");
      }
      const r = await q.query(
        `UPDATE admin_users SET name=$2, role=$3, active=$4, password_hash=coalesce($5, password_hash),
           password_changed_at=CASE WHEN $5::text IS NULL THEN password_changed_at ELSE ${ts(6)} END WHERE id=$1 RETURNING ${COLS}`,
        [cur.id, name ?? cur.name, nextRole, nextActive, hash ?? null, now()]
      );
      return pub(r.rows[0]);
    });
  }

  return { login, userFromToken, list, create, update };
}
