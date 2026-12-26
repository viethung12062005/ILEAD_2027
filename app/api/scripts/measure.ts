/* Counts the database questions and the milliseconds of the calls a phone makes most. Development only: run it on seeded data.
   node api/scripts/measure.ts [calls] */
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { readConfig } from "../src/platform/config.ts";
import { createApp } from "../src/app.ts";
import { sha } from "../src/platform/auth.ts";
import { createDb, type Db, type Q } from "../src/platform/db.ts";

const cfg = readConfig(), calls = Number(process.argv[2] || 200);
if (process.env.NODE_ENV === "production") throw new Error("Not in production.");
const real = createDb(cfg.databaseUrl, "app", cfg.sourceSchema);
let asked = 0;
const count = (q: Q): Q => ({ query: (t, p) => { asked++; return q.query(t, p); } });
const db: Db = { ...real, ...count(real), tx: (fn) => { asked += 2; return real.tx((q) => fn(count(q))); } };
const app = createApp({ db, secureCookie: false, demoClock: true, sendCode: async () => {}, checkOc: async () => null });
await new Promise<void>((ok) => app.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${(app.address() as AddressInfo).port}/api/app`;
const me = (await real.query("SELECT m.participant_id AS id, m.group_id AS tribe FROM group_members m JOIN groups g ON g.id=m.group_id JOIN participants p ON p.id=m.participant_id WHERE g.kind='tribe' AND p.kind='delegate' AND p.state<>'WITHDRAWN' ORDER BY p.id LIMIT 1")).rows[0];
if (!me) throw new Error("Seed the database first.");
const token = crypto.randomBytes(24).toString("base64url"), sent: string[] = [];
await real.query("INSERT INTO sessions (token_hash, participant_id, duties, expires_at) VALUES ($1,$2,'{}',now() + interval '3650 days')", [sha(token), me.id]);
const headers = { cookie: `il_app=${token}`, "content-type": "application/json", "x-demo-now": String(Date.parse("2027-01-28T09:00:00+07:00")) };
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

async function run(name: string, n: number, call: (i: number) => Promise<Response>) {
  const each = async (i: number) => { const r = await call(i); const size = (await r.arrayBuffer()).byteLength; if (!r.ok && r.status !== 304) throw new Error(`${name}: ${r.status}`); return size; };
  for (let i = 0; i < Math.min(20, n); i++) await each(i);
  await pause(50);
  asked = 0;
  const times: number[] = []; let size = 0;
  for (let i = 0; i < n; i++) { const t = performance.now(); size = await each(i + 20); times.push(performance.now() - t); }
  await pause(50);
  times.sort((a, b) => a - b);
  console.log(`${name.padEnd(28)} ${(asked / n).toFixed(1).padStart(5)} queries  p50 ${times[n >> 1].toFixed(2).padStart(6)} ms  p95 ${times[Math.floor(n * 0.95)].toFixed(2).padStart(6)} ms  ${(size / 1024).toFixed(1).padStart(6)} KB`);
}
const get = (path: string, more = {}) => fetch(base + path, { headers: { ...headers, ...more } });
const chat = `/chats/${encodeURIComponent(me.tribe)}`;
try {
  const tag = (await get("/bootstrap")).headers.get("etag")!;
  await run("open the app", calls, () => get("/bootstrap"));
  await run("open the app, nothing new", calls, () => get("/bootstrap", { "if-none-match": tag }));
  await run("open a chat", calls, () => get(chat));
  await run("ask a chat, nothing new", calls, () => get(`${chat}?after=9007199254740000`));
  /* A person may write 30 messages in a minute. */
  await run("send a message", 14, () => { const id = crypto.randomUUID(); sent.push(id); return fetch(`${base}${chat}/${id}`, { method: "PUT", headers, body: JSON.stringify({ text: "measure" }) }); });
  await run("read the photos", calls, () => get("/photos"));
  await run("read live moments", calls, () => get("/live"));
} finally {
  await real.query("DELETE FROM chat_messages WHERE id = ANY($1::uuid[])", [sent]);
  await real.query("DELETE FROM sessions WHERE token_hash=$1", [sha(token)]);
  app.closeAllConnections(); app.close(); await real.close();
}
