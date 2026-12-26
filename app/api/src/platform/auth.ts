import crypto from "node:crypto";
import type { Db } from "./db.ts";
import { logError } from "./log.ts";
import { COOKIE, HttpError, route, text, type Req, type Route } from "./http.ts";
import { ALL_DUTIES, type Duty } from "../../../shared/types.ts";
import { APP_CLOSES } from "../../../shared/conference.ts";

export const sha = (v: string) => crypto.createHash("sha256").update(v).digest("base64url");
export const newToken = () => crypto.randomBytes(24).toString("base64url");
const CODE_TTL = 10 * 60_000, MAX_TRIES = 5, OC_TTL = 18 * 3600_000;

export function dutiesForWebsiteRole(role: string): Duty[] {
  if (role === "owner") return [...ALL_DUTIES];
  if (role === "dele") return ALL_DUTIES.filter((d) => d !== "admin");
  if (role === "fl") return ["finance", "merch", "scan"];
  return [];
}

export interface Who { participantId: string | null; actor: string; duties: Duty[] }
export interface AuthDeps {
  db: Db; secureCookie: boolean;
  sendCode(email: string, code: string): Promise<void>;
  /* Checks an OC member with the website backend. Null = wrong login. */
  checkOc(user: string, password: string): Promise<{ name: string; role: string } | null>;
}

/* Fixed-window limiter in memory: one API process, and a restart only makes it kinder. The whole venue can share one IP, so per-IP limits are wide. */
export function limiter(max: number, windowMs: number) {
  const seen = new Map<string, { n: number; until: number }>();
  let swept = 0;
  return (key: string) => {
    const now = Date.now();
    if (seen.size > 5000 && now - swept > 5000) { swept = now; for (const [k, v] of seen) if (v.until < now) seen.delete(k); }
    const e = seen.get(key);
    if (!e || e.until < now) { seen.set(key, { n: 1, until: now + windowMs }); return; }
    if (++e.n > max) throw new HttpError(429, "Too many tries. Please wait a few minutes.", "too_many");
  };
}

/* Failure-only limiter so hundreds of legitimate people behind one NAT IP can sign in without hitting the limit. */
function failLimiter(max: number, windowMs: number) {
  const seen = new Map<string, { n: number; until: number }>();
  return {
    check(key: string) {
      const now = Date.now();
      const e = seen.get(key);
      if (e && e.until >= now && e.n >= max) throw new HttpError(429, "Too many tries. Please wait a few minutes.", "too_many");
    },
    fail(key: string) {
      const now = Date.now();
      if (seen.size > 5000) for (const [k, v] of seen) if (v.until < now) seen.delete(k);
      const e = seen.get(key);
      if (!e || e.until < now) { seen.set(key, { n: 1, until: now + windowMs }); return; }
      e.n++;
    }
  };
}

export function createAuth({ db, secureCookie, sendCode, checkOc }: AuthDeps) {
  const perEmail = limiter(5, 15 * 60_000), perIp = limiter(1000, 15 * 60_000), ocTries = limiter(10, 15 * 60_000);
  const tries = failLimiter(20, 15 * 60_000), activations = failLimiter(200, 15 * 60_000);
  const cookie = (value: string, maxAge: number) =>
    `${COOKIE}=${value}; Path=/api/app; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(maxAge)}${secureCookie ? "; Secure" : ""}`;

  async function open(now: number, who: { participantId?: string; ocName?: string; duties?: Duty[]; until: number }) {
    const token = newToken();
    await db.query("INSERT INTO sessions (token_hash, participant_id, oc_name, duties, expires_at) VALUES ($1,$2,$3,$4,$5)",
      [sha(token), who.participantId ?? null, who.ocName ?? null, who.duties ?? [], new Date(who.until)]);
    return { body: { ok: true }, setCookie: cookie(token, (who.until - now) / 1000) };
  }

  /* The guard and the handler of one request ask once. */
  const asked = new WeakMap<Req, Promise<Who>>();
  function who(r: Req): Promise<Who> {
    let w = asked.get(r);
    if (!w) asked.set(r, w = find(r));
    return w;
  }
  async function find(r: Req): Promise<Who> {
    const row = r.cookie && (await db.query(
      `SELECT s.participant_id, s.oc_name, s.duties, p.duties AS own, p.kind, p.name, p.state
       FROM sessions s LEFT JOIN participants p ON p.id = s.participant_id
       WHERE s.token_hash = $1 AND s.expires_at > $2`, [sha(r.cookie), new Date(r.now)])).rows[0];
    if (!row || row.state === "WITHDRAWN") throw new HttpError(401, "Please sign in.", "signed_out");
    const duties: Duty[] = row.participant_id
      ? (row.kind === "oc" ? (row.own as Duty[]) : [])
      : (row.duties as Duty[]);
    return { participantId: row.participant_id, actor: row.oc_name ?? row.name, duties };
  }
  const participant = async (r: Req): Promise<string> => {
    const w = await who(r);
    if (!w.participantId) throw new HttpError(403, "This account has no delegate profile.", "no_profile");
    /* Another person signed in on this phone before the work was sent. */
    if (r.wrote && r.wrote !== w.participantId) throw new HttpError(409, "Another person is signed in on this phone.", "other_person");
    return w.participantId;
  };
  const duty = async (r: Req, d: Duty): Promise<Who> => {
    const w = await who(r);
    if (!w.duties.includes(d)) throw new HttpError(403, "You do not have access to this.", "forbidden");
    return w;
  };

  const activate = (now: number, id: string) =>
    db.query("UPDATE participants SET state='ACTIVE' WHERE id=$1 AND state IN ('READY','INVITED')", [id]).then(() => open(now, { participantId: id, until: APP_CLOSES }));

  const routes: Route[] = [
    /* The answer is the same for a known and an unknown e-mail. */
    route("POST", "/auth/code", async (r) => {
      const email = text(r.body.email, "email", 254, 3).toLowerCase();
      perIp(r.ip); perEmail(email);
      const p = (await db.query("SELECT id FROM participants WHERE lower(email)=$1 AND state<>'WITHDRAWN' ORDER BY (kind='night'), created_at LIMIT 1", [email])).rows[0];
      if (p) {
        const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
        await db.tx(async (q) => {
          await q.query("SELECT pg_advisory_xact_lock(hashtext('app:code:' || $1))", [p.id]);
          await q.query("DELETE FROM login_codes WHERE participant_id=$1 AND kind='email'", [p.id]);
          await q.query("INSERT INTO login_codes (participant_id, kind, code_hash, expires_at) VALUES ($1,'email',$2,$3)", [p.id, sha(`${p.id}:${code}`), new Date(r.now + CODE_TTL)]);
        });
        void sendCode(email, code).catch((e) => logError("code_mail_failed", e));
      }
      return { body: { ok: true } };
    }),
    route("POST", "/auth/verify", async (r) => {
      const email = text(r.body.email, "email", 254, 3).toLowerCase(), code = text(r.body.code, "code", 6, 6);
      const key = `${r.ip}:${email}`;
      tries.check(key);
      const wrong = new HttpError(401, "That code does not match or has expired. Ask for a new one.", "wrong_code");
      /* Count the try first, in one statement, so parallel guesses cannot pass the limit. */
      const row = (await db.query(
        `UPDATE login_codes c SET attempts = attempts + 1 FROM participants p
         WHERE p.id = c.participant_id AND lower(p.email) = $1 AND p.state <> 'WITHDRAWN' AND c.kind='email' AND c.used_at IS NULL AND c.expires_at > $2 AND c.attempts < $3
         RETURNING c.id, c.code_hash, p.id AS person`, [email, new Date(r.now), MAX_TRIES])).rows[0];
      if (!row || row.code_hash !== sha(`${row.person}:${code}`)) { tries.fail(key); throw wrong; }
      if (!(await db.query("UPDATE login_codes SET used_at=$2 WHERE id=$1 AND used_at IS NULL", [row.id, new Date(r.now)])).rowCount) { tries.fail(key); throw wrong; }
      return activate(r.now, row.person);
    }),
    /* Issued by the OC in person when e-mail does not arrive. */
    route("POST", "/auth/activate", async (r) => {
      activations.check(r.ip);
      const code = text(r.body.code, "code", 20, 8).toUpperCase().replace(/[^A-Z0-9]/g, "");
      const row = (await db.query(
        `UPDATE login_codes c SET used_at=$2 FROM participants p WHERE p.id = c.participant_id AND p.state <> 'WITHDRAWN'
         AND c.kind='activation' AND c.code_hash=$1 AND c.used_at IS NULL AND c.expires_at > $2 RETURNING p.id`, [sha(code), new Date(r.now)])).rows[0];
      if (!row) { activations.fail(r.ip); throw new HttpError(401, "That code does not match or was already used.", "wrong_code"); }
      return activate(r.now, row.id);
    }),
    route("POST", "/auth/oc", async (r) => {
      const user = text(r.body.user, "user", 254), password = text(r.body.password, "password", 200);
      ocTries(`${r.ip}:${user.toLowerCase()}`);
      const oc = await checkOc(user, password);
      if (!oc) throw new HttpError(401, "Wrong user or password.", "wrong_login");
      const roleDuties = dutiesForWebsiteRole(oc.role);
      if (!roleDuties.length) throw new HttpError(403, "This admin account has no onsite duty.", "forbidden");
      const acc = await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:oc:' || $1))", [oc.name]);
        const existing = (await q.query(
          `SELECT a.participant_id, p.duties, p.state FROM oc_accounts a JOIN participants p ON p.id = a.participant_id WHERE a.oc_name = $1`,
          [oc.name]
        )).rows[0];
        if (existing) {
          if (existing.state === "WITHDRAWN") throw new HttpError(403, "This account is withdrawn.", "forbidden");
          return { participantId: existing.participant_id as string, duties: existing.duties as Duty[] };
        }
        const safeSlug = oc.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "oc";
        const email = user.includes("@") ? user.toLowerCase() : `${safeSlug}-${crypto.randomBytes(4).toString("hex")}@oc.example.com`;
        const p = (await q.query(
          `INSERT INTO participants (name, email, committee, kind, duties, state, pass_token, hello_token)
           VALUES ($1, $2, 'OC', 'oc', $3, 'ACTIVE', $4, $5) RETURNING id`,
          [oc.name, email, roleDuties, newToken(), newToken()]
        )).rows[0];
        await q.query("INSERT INTO oc_accounts (oc_name, participant_id, duties) VALUES ($1, $2, $3)", [oc.name, p.id, roleDuties]);
        return { participantId: p.id as string, duties: roleDuties };
      });
      return open(r.now, { participantId: acc.participantId, ocName: oc.name, duties: acc.duties, until: r.now + OC_TTL });
    }),
    route("POST", "/auth/out", async (r) => {
      const endpoint = typeof r.body.endpoint === "string" && r.body.endpoint.trim() ? text(r.body.endpoint, "endpoint", 1000) : null;
      if (r.cookie) {
        const row = (await db.query("DELETE FROM sessions WHERE token_hash=$1 RETURNING participant_id", [sha(r.cookie)])).rows[0];
        /* Every copy of the server ends the open lines of this sign-in (modules/chat.ts). */
        await db.query("SELECT pg_notify(current_schema() || '_chat', 'out ' || $1)", [sha(r.cookie)]);
        if (endpoint && row?.participant_id) {
          await db.query("DELETE FROM push_subscriptions WHERE endpoint=$1 AND participant_id=$2", [endpoint, row.participant_id]);
        }
      }
      return { body: { ok: true }, setCookie: cookie("", 0) };
    }),
    route("GET", "/auth/me", async (r) => { const w = await who(r); return { body: { name: w.actor, duties: w.duties, delegate: !!w.participantId } }; }),
    route("POST", "/oc/activation", async (r) => {
      const w = await who(r);
      if (!w.duties.includes("people") && !w.duties.includes("admin")) throw new HttpError(403, "You do not have access to this.", "forbidden");
      const id = text(r.body.personId, "personId", 36, 36);
      /* A code opens the whole account, so nobody can use one to gain duties. */
      const target = (await db.query("SELECT duties FROM participants WHERE id::text=$1", [id])).rows[0];
      if (target?.duties.length && !w.duties.includes("admin")) throw new HttpError(403, "Only an admin can do this for somebody with duties.", "forbidden");
      const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
      const code = Array.from({ length: 10 }, () => alphabet[crypto.randomInt(alphabet.length)]).join("");
      const ok = await db.query("INSERT INTO login_codes (participant_id, kind, code_hash, expires_at) SELECT id,'activation',$2,$3 FROM participants WHERE id::text=$1 AND state<>'WITHDRAWN'",
        [id, sha(code), new Date(r.now + 24 * 3600_000)]);
      if (!ok.rowCount) throw new HttpError(404, "Not found.", "not_found");
      await db.query("INSERT INTO audit (actor, action, target, at) VALUES ($1,'activation_code',$2,$3)", [w.actor, id, new Date(r.now)]);
      return { body: { code: `${code.slice(0, 5)}-${code.slice(5)}` } };
    })
  ];
  return { routes, who, participant, duty };
}
export type Auth = ReturnType<typeof createAuth>;
