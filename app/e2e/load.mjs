/* Many open chat lines from one address against one API process, on a good and on a weak shared connection. Development only, this computer only.
   node e2e/load.mjs <lines> [--weak] [--silent] [--rate 5] [--looking 1] [--down 1] [--up 0.5] [--delay 400] [--jitter 300] [--stall 0.08] [--stall-min 500] [--stall-max 3000] [--cut 60] [--cut-part 0.2]
   Makes the database ilead_load on the development server (LOAD_DATABASE_URL), fills it with invented people, starts its own API
   (in Docker with 0.5 CPU and 384 MB when Docker and node:24-slim are there; LOAD_PLAIN=1 for a plain process) and drops both again. Writes JSON to e2e/out.
   --weak: everything goes through weak-pipe.mjs (its profile WEAK, each value an option), 20% of the connections are cut while people write,
   then all of them for 60 s, and at the end 400 phones open the app at once. A weak run takes about 3 minutes or more. */
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { monitorEventLoopDelay } from "node:perf_hooks";
import pg from "pg";
import { fromArgs, weakPipe, WEAK as PROFILE } from "./weak-pipe.mjs";
import { AGENDA, TRACKS } from "../api/scripts/demo-agenda.ts";
import { unpackEvent } from "../shared/chat.ts";
import { streamWait } from "../web/src/lib/saved.ts";

const APP = new URL("..", import.meta.url).pathname, OUT = new URL("./out/", import.meta.url).pathname;
const N = Number(process.argv[2]), WEAK = process.argv.includes("--weak"), SILENT = process.argv.includes("--silent");
const opt = (flag, def) => { const i = process.argv.indexOf(flag); return i > 0 ? Number(process.argv[i + 1]) : def; };
const RATE = opt("--rate", 5), LOOKING = opt("--looking", 1);
const NET = fromArgs(PROFILE);
const DB = "ilead_load", MARK = "made by app/e2e/load.mjs";
const url = new URL(process.env.LOAD_DATABASE_URL || `postgres://ilead:ilead@127.0.0.1:5433/${DB}`);
if (!(N >= 1 && N <= 1500)) throw new Error("node e2e/load.mjs <lines 1-1500> [--weak] [--rate 5] [--looking 1]");
if (!(RATE > 0 && RATE <= 200)) throw new Error("--rate must be between 1 and 200");
if (!(LOOKING >= 0 && LOOKING <= 1)) throw new Error("--looking must be between 0 and 1");
/* pg also takes a host from the query, so none is allowed. */
if (!["127.0.0.1", "localhost"].includes(url.hostname) || url.search || url.pathname !== `/${DB}`) throw new Error(`Only the database ${DB} on this computer.`);

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)), now = () => performance.now();
const sha = (v) => crypto.createHash("sha256").update(v).digest("base64url");
const round = (x, d = 0) => (x === null || x === undefined ? null : Number(x.toFixed(d)));
const pct = (list, ...ps) => { const s = [...list].sort((a, b) => a - b); return Object.fromEntries(ps.map((p) => [p === 100 ? "max" : `p${p}`, s.length ? round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]) : null])); };
const sh = (cmd, args) => execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const errors = {}, miss = (what) => { errors[what] = (errors[what] || 0) + 1; };
const result = { lines: N, weak: WEAK, rate: RATE, looking: LOOKING, started: new Date().toISOString(), phases: {} };
const cleanup = [];
async function stop() { while (cleanup.length) { try { await cleanup.pop()(); } catch (e) { console.error("cleanup:", e.message); } } }
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => void stop().then(() => process.exit(130)));
setTimeout(() => { console.error("Took longer than 14 minutes."); void stop().then(() => process.exit(1)); }, 14 * 60_000).unref();

/* ---- database ---- */
async function makeDatabase() {
  const admin = new pg.Client({ connectionString: Object.assign(new URL(url), { pathname: "/postgres" }).href });
  await admin.connect(); cleanup.push(() => admin.end());
  if (!(await admin.query("SELECT pg_try_advisory_lock(hashtext($1)) AS ok", [MARK])).rows[0].ok) throw new Error("Another load run is going on.");
  const drop = async () => {
    const had = (await admin.query("SELECT shobj_description(oid,'pg_database') AS mark FROM pg_database WHERE datname=$1", [DB])).rows[0];
    if (!had) return;
    if (had.mark !== MARK) throw new Error(`A database ${DB} exists that this script did not make. Not touching it.`);
    await admin.query(`DROP DATABASE ${DB} WITH (FORCE)`);
  };
  await drop();
  await admin.query(`CREATE DATABASE ${DB}`); await admin.query(`COMMENT ON DATABASE ${DB} IS '${MARK}'`);
  cleanup.push(drop);
}
const SURNAMES = ["Nguyen", "Tran", "Le", "Pham", "Hoang", "Vu", "Vo", "Dang", "Bui", "Do", "Emma", "David", "Liam", "Hannah"];
const GIVEN = ["Minh Anh", "Quoc Bao", "Thu Ha", "Gia Huy", "Khanh Linh", "Duc Manh", "Ngoc Mai", "Thanh Tung", "Phuong Nhi", "Hai Nam", "Chen", "Park", "Kim", "Patel"];
const TEXTS = [
  "On my way downstairs!",
  "Mọi người tập trung chưa?",
  "Where do we meet after dinner? At the back door.",
  "Ai đang ở sảnh chính thì giữ chỗ gần sân khấu giúp mình nhé!",
  "Anyone has a spare USB-C charger in room 204? Battery is at 5%.",
  "Nhớ mang áo khoác nhé cả nhà, điều hoà trong hội trường bật lạnh lắm luôn á.",
  "Just finished checking in at the lobby, heading up to drop my bag and will join the caravan in 5 minutes.",
  "Sáng mai 7h30 ăn sáng ở tầng 2 xong 8h15 di chuyển ra xe bus số 3 nha mọi người ơi, đừng quên thẻ đeo và bình nước!",
  "Can someone share the link to our group slides? I want to review my part before the afternoon workshop starts at 2 PM.",
  "Hôm nay phiên thảo luận chiều hay quá trời, tối nay cả đội mình chụp tấm hình kỷ niệm trước giờ gala dinner ở khu vực sân vườn ngoài trời nhé mọi người, nhớ mặc đúng dress code luôn nha!"
];
async function fill() {
  const db = new pg.Client({ connectionString: url.href, options: "-c search_path=app" });
  await db.connect();
  const nn = (i) => String(i + 1).padStart(4, "0"), ids = Array.from({ length: N }, () => crypto.randomUUID()), tokens = ids.map(() => crypto.randomBytes(24).toString("base64url"));
  const nameOf = (i) => `${SURNAMES[i % SURNAMES.length]} ${GIVEN[Math.floor(i / SURNAMES.length) % GIVEN.length]}`;
  await db.query(`INSERT INTO participants (id,name,email,committee,kind,state,pass_token,hello_token)
    SELECT id, name, mail, 'Load', 'delegate', 'ACTIVE', 'p-' || code, 'h-' || code FROM unnest($1::uuid[], $2::text[], $3::text[], $4::text[]) AS x(id,name,mail,code)`,
    [ids, ids.map((_, i) => nameOf(i)), ids.map((_, i) => `load${nn(i)}@example.com`), ids.map((_, i) => nn(i))]);
  const tribes = Math.max(1, Math.round(N / 30)), groups = new Map(), member = [[], []];
  const join = (group, kind, id) => { groups.set(group, kind); member[0].push(group); member[1].push(id); };
  const tribeOf = ids.map((_, i) => `tribe-load-${nn(i % tribes)}`);
  ids.forEach((id, i) => { join(tribeOf[i], "tribe", id); join(`room-load-${nn(i >> 2)}`, "room", id); join(TRACKS[i % TRACKS.length][0], "track", id); });
  await db.query("INSERT INTO groups (id,kind,name) SELECT id, kind, id FROM unnest($1::text[], $2::text[]) AS x(id,kind)", [[...groups.keys()], [...groups.values()]]);
  await db.query("INSERT INTO group_members (group_id,participant_id) SELECT * FROM unnest($1::text[], $2::uuid[])", member);
  await db.query("INSERT INTO sessions (token_hash,participant_id,expires_at) SELECT hash, id, now() + interval '1 day' FROM unnest($1::text[], $2::uuid[]) AS x(hash,id)", [tokens.map(sha), ids]);
  /* So that opening the app has about the size it has with a real agenda. */
  for (const a of AGENDA) await db.query("INSERT INTO agenda_items (id,starts_at,ends_at,title,about,place,kind,audience,wear,bring,late_after_min) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
    [a.id, new Date(a.start), new Date(a.end), a.title, a.about ?? null, a.place, a.kind, a.audience, a.wear ?? null, a.bring ?? null, a.late]);
  await db.end();
  return ids.map((id, i) => ({ id, cookie: `il_app=${tokens[i]}`, group: tribeOf[i] }));
}

/* ---- the API and what it uses ---- */
const freePort = () => new Promise((ok) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const samples = [];
async function startApi() {
  let docker = null;
  if (!process.env.LOAD_PLAIN) try {
    sh("docker", ["image", "inspect", "node:24-slim"]);
    const [server, network] = sh("docker", ["ps", "--filter", `publish=${url.port}`, "--format", "{{.Names}} {{.Networks}}"]).split("\n")[0].split(" ");
    if (server && network) docker = { server, network: network.split(",")[0] };
  } catch { /* no Docker: a plain process */ }
  const env = { NODE_ENV: "production", WEBSITE_API_URL: "http://127.0.0.1:9", ...(process.env.STREAM_GZIP ? { STREAM_GZIP: process.env.STREAM_GZIP } : {}) };
  let port, log = "";
  const sample = (mem, anon, cpuUs, throttled, throttledUs) => samples.push({ t: now(), mem, anon, cpuUs, throttled, throttledUs });
  if (docker) {
    const name = `ilead-load-api-${process.pid}`, inside = Object.assign(new URL(url), { hostname: docker.server, port: "5432" }).href;
    const mounts = ["package.json", "node_modules", "api/package.json", "api/src", "api/migrations", "shared"].flatMap((p) => ["-v", `${APP}${p}:/app/${p}:ro`]);
    cleanup.push(() => sh("docker", ["rm", "-f", name]));
    sh("docker", ["run", "-d", "--name", name, "--cpus", "0.5", "--memory", "384m", "--memory-swap", "384m", "--user", "1000:1000", "--network", docker.network, "-p", "127.0.0.1::8090", ...mounts, "-w", "/app",
      ...Object.entries({ ...env, PORT: "8090", APP_DATABASE_URL: inside }).flatMap(([k, v]) => ["-e", `${k}=${v}`]), "node:24-slim", "node", "api/src/main.ts"]);
    port = Number(sh("docker", ["port", name, "8090/tcp"]).split("\n")[0].split(":").pop());
    const loop = `while true; do echo $(cat /sys/fs/cgroup/memory.current) $(grep '^anon ' /sys/fs/cgroup/memory.stat | cut -d' ' -f2) $(grep -E '^(usage_usec|nr_throttled|throttled_usec) ' /sys/fs/cgroup/cpu.stat | cut -d' ' -f2); sleep 1; done`;
    const watch = spawn("docker", ["exec", name, "sh", "-c", loop], { stdio: ["ignore", "pipe", "ignore"] });
    watch.stdout.on("data", (d) => { for (const l of String(d).trim().split("\n")) { const v = l.split(" ").map(Number); if (v.length === 5) sample(...v); } });
    cleanup.push(() => watch.kill());
    result.api = { how: "docker node:24-slim, --cpus 0.5 --memory 384m, working-tree sources mounted, port published through the Docker proxy" };
    result.apiState = () => {
      const [oom, running, code] = sh("docker", ["inspect", name, "--format", "{{.State.OOMKilled}} {{.State.Running}} {{.State.ExitCode}}"]).split(" ");
      const logs = execFileSync("sh", ["-c", `docker logs ${name} 2>&1`], { encoding: "utf8", maxBuffer: 1 << 26 });
      return { oomKilled: oom === "true", running: running === "true", exit: Number(code), logs };
    };
  } else {
    port = await freePort();
    const child = spawn(process.execPath, [`${APP}api/src/main.ts`], { env: { PATH: process.env.PATH, ...env, PORT: String(port), APP_DATABASE_URL: url.href }, stdio: ["ignore", "pipe", "pipe"] });
    for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { log += d; });
    const read = () => { try {
      const stat = fs.readFileSync(`/proc/${child.pid}/stat`, "utf8").split(") ")[1].split(" "), rss = Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${child.pid}/status`, "utf8"))[1]) * 1024;
      sample(rss, rss, (Number(stat[11]) + Number(stat[12])) * 10_000, 0, 0);
    } catch { /* gone */ } };
    const timer = setInterval(read, 1000);
    cleanup.push(async () => { clearInterval(timer); if (child.exitCode === null) { child.kill("SIGKILL"); await new Promise((ok) => child.once("exit", ok)); } });
    result.api = { how: "plain node process, no CPU or memory limit" };
    result.apiState = () => ({ oomKilled: false, running: child.exitCode === null, exit: child.exitCode, logs: log });
  }
  for (let i = 0; i < 150; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/api/app/ready`)).ok) return port; } catch { /* not yet */ } await sleep(200); }
  throw new Error(`The API did not start: ${result.apiState().logs.slice(-1500)}`);
}

/* ---- the phones ---- */
let target = 0, pipe = null;
const agent = new http.Agent({ keepAlive: true, maxSockets: Infinity, maxFreeSockets: 64 });
let answerBytes = 0;
/* What uses the shared connection: payload and HTTP headers, without TCP and TLS. */
const use = {};
const count = (what, down, up = 0, n = 1) => { const u = (use[what] ??= { n: 0, down: 0, up: 0 }); u.n += n; u.down += down; u.up += up; };
const headSize = (res) => res.rawHeaders.join("  ").length + 19;
function call(person, method, path, body, port = target, more = {}, what = "other", wait = 20_000) {
  return new Promise((ok) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request({ host: "127.0.0.1", port, method, path: `/api/app${path}`, agent, timeout: wait,
      headers: { cookie: person.cookie, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}), ...more } }, (res) => {
      const parts = [];
      res.on("data", (d) => parts.push(d));
      res.on("error", () => ok({ status: 0, error: "aborted" }));
      res.on("end", () => {
        const raw = Buffer.concat(parts), size = raw.length + headSize(res);
        answerBytes += size; count(what, size, 0, 0);
        if (res.statusCode >= 300) miss(`${method} ${res.statusCode}`);
        ok({ status: res.statusCode, raw, headers: res.headers });
      });
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", (e) => { miss(`${method} ${e.code || e.message}`); ok({ status: 0, error: e.code || e.message }); });
    req.end(data);
    count(what, 0, (req._header?.length ?? 0) + (data ? Buffer.byteLength(data) : 0));
  });
}

const sent = new Map(), latencies = [];
let lineBytes = 0, catching = false;
const sockets = new Set();
const downBytes = () => { let n = lineBytes + answerBytes; for (const s of sockets) n += s.bytesRead; return n; };
/* One phone's line, coming back the way web/src/lib/stream.ts does. */
function line(person, index) {
  const looking = LOOKING >= 1 ? true : LOOKING <= 0 ? false : (index % 100) < Math.round(LOOKING * 100);
  const me = { person, group: person.group, looking, briefs: 0, events: new Map(), got: new Map(), synced: true, rev: 0, req: null, up: false, heard: 0, tries: 0, timer: null, wanted: false, readyAt: 0, backAt: 0 };
  const close = () => { clearTimeout(me.timer); me.timer = null; const r = me.req; me.req = null; me.up = false; r?.destroy(); };
  const later = () => { const wait = streamWait(me.tries++, Math.random()); close(); if (me.wanted) me.timer = setTimeout(open, wait); };
  /* The first time this phone has a message, however it came. */
  const have = (id) => { if (me.got.has(id)) return; const t = now(), m = sent.get(id); me.got.set(id, t); if (m) latencies.push({ phase: m.phase, ms: t - m.at }); };
  /* Until this is done, a new event must not move rev past what was missed, also when the line breaks in between. */
  async function catchUp(req) {
    if (!me.looking) { me.synced = true; me.backAt = now(); return; }
    while (req === me.req) {
      const r = await call(person, "GET", `/chats/${me.group}?after=${me.rev}`, undefined, target, {}, "catchUp");
      if (req !== me.req) return;
      if (r.status !== 200) { await sleep(2000); continue; }
      const page = JSON.parse(r.raw);
      for (const m of page.messages) have(m.id);
      me.rev = Math.max(me.rev, page.rev);
      if (!page.more) { me.synced = true; me.backAt = now(); return; }
    }
  }
  function open() {
    close();
    if (!me.wanted) return;
    me.heard = now();
    const path = me.looking ? `/api/app/stream?v=2&at=${me.group}` : "/api/app/stream?v=2";
    const req = me.req = http.request({ host: "127.0.0.1", port: target, path, agent: false, headers: { cookie: person.cookie, "accept-encoding": "gzip" } });
    me.timer = setTimeout(() => { if (req === me.req && !me.up) { miss("stream open 20 s"); later(); } }, 20_000);
    req.on("socket", (s) => { sockets.add(s); s.once("close", () => { sockets.delete(s); lineBytes += s.bytesRead; }); });
    req.on("error", (e) => { if (req !== me.req) return; miss(`stream ${e.code || e.message}`); later(); });
    req.on("response", (res) => {
      if (res.statusCode !== 200) { miss(`stream ${res.statusCode}`); res.resume(); if (req === me.req) later(); return; }
      count("openings", headSize(res), 0, 0);
      let buf = "";
      const body = res.headers["content-encoding"] === "gzip" ? res.pipe(zlib.createGunzip()) : res;
      body.setEncoding("utf8");
      res.on("error", () => {});
      body.on("error", () => {});
      res.on("close", () => { if (req === me.req) { miss("stream ended"); later(); } });
      body.on("data", (d) => {
        if (req !== me.req) return;
        me.heard = now(); buf += d;
        for (let end; (end = buf.indexOf("\n\n")) >= 0; ) {
          const text = buf.slice(0, end), [, type, data] = /^event: (\w+)\ndata: (.*)$/.exec(text) ?? [];
          buf = buf.slice(end + 2);
          /* With the frame of the chunked answer around it. */
          count(type === "chat" ? "events" : type === "beat" ? "beats" : "openings", Buffer.byteLength(text) + 9, 0, type === "ready" ? 0 : 1);
          if (type === "ready") { clearTimeout(me.timer); me.timer = null; me.up = true; me.tries = 0; me.readyAt = now(); me.synced = !catching; if (catching) void catchUp(req); }
          else if (type === "chat") {
            const e = unpackEvent(JSON.parse(data));
            if (e.kind === "brief") { me.briefs++; continue; }
            if (me.synced) me.rev = Math.max(me.rev, e.rev);
            for (const m of e.messages) { me.events.set(m.id, (me.events.get(m.id) ?? 0) + 1); have(m.id); }
          }
        }
      });
    });
    req.end();
    count("openings", 0, req._header?.length ?? 0);
  }
  me.start = () => { me.wanted = true; me.tries = 0; me.readyAt = 0; open(); };
  me.stop = () => { me.wanted = false; close(); };
  me.cut = () => { if (me.req) later(); };
  me.quiet = () => { if (me.req && now() - me.heard > 45_000) { miss("stream silent 45 s"); later(); } };
  return me;
}

/* Sends one message of a phone. On the weak connection a failed one goes again with the same id after 2, 4 and 8 s. */
const puts = [];
let textIdx = 0;
async function say(person, phase) {
  const id = crypto.randomUUID(), at = now(), text = TEXTS[textIdx++ % TEXTS.length], m = { id, at, phase, group: person.group, ok: false, ms: null, attempts: 0 };
  sent.set(id, m); puts.push(m);
  for (const wait of [0, ...(WEAK ? [2000, 4000, 8000] : [])]) {
    await sleep(wait); m.attempts++;
    const r = await call(person, "PUT", `/chats/${person.group}/${id}`, { text }, target, {}, "puts");
    if (r.status === 200) { m.ok = true; m.ms = now() - at; return; }
  }
}

/* CPU, memory, bytes and the answer time of /health between two moments. */
const health = [];
async function phase(name, run) {
  const from = now(), bytes = downBytes(), before = structuredClone(use), wire = pipe?.bytes;
  const extra = (await run()) ?? {};
  const to = now(), s = samples.filter((x) => x.t >= from - 500 && x.t <= to + 500), secs = (to - from) / 1000;
  const a = s[0], b = s.at(-1), span = a && b && b.t > a.t ? (b.t - a.t) * 1000 : 0;
  const cpu = s.slice(1).map((x, i) => (x.cpuUs - s[i].cpuUs) / ((x.t - s[i].t) * 10));
  const down = (downBytes() - bytes) / secs;
  const p = result.phases[name] = { seconds: round(secs, 1), cpuPercentAvg: span ? round((b.cpuUs - a.cpuUs) / span * 100, 1) : null, cpuPercentPeak1s: cpu.length ? round(Math.max(...cpu)) : null,
    throttledPeriods: span ? b.throttled - a.throttled : null, throttledSeconds: span ? round((b.throttledUs - a.throttledUs) / 1e6, 1) : null,
    memMBPeak: s.length ? round(Math.max(...s.map((x) => x.mem)) / 1048576) : null, anonMBPeak: s.length ? round(Math.max(...s.map((x) => x.anon)) / 1048576) : null,
    downBytesPerSec: round(down), downBytesPerSecPerPhone: round(down / N, 1), healthMs: pct(health.filter((h) => h.t >= from && h.t <= to).map((h) => h.ms), 50, 95, 100), ...extra };
  p.use = Object.fromEntries(Object.entries(use).map(([k, v]) => [k, { n: v.n - (before[k]?.n ?? 0), down: v.down - (before[k]?.down ?? 0), up: v.up - (before[k]?.up ?? 0) }]).filter(([, v]) => v.down || v.up));
  if (pipe) p.link = usage(pipe.bytes.down - wire.down, pipe.bytes.up - wire.up, secs);
  const delivered = (extra.expected ?? 0) - (extra.lost ?? 0);
  if (delivered > 0) p.bytesPerDelivered = round((p.link ? p.link.downBytes : downBytes() - bytes) / delivered, 1);
  console.log(name.padEnd(10), JSON.stringify(p));
}
const usage = (down, up, secs) => ({ downBytes: down, upBytes: up, downPercent: round((down * 8) / (secs * NET.down * 1e6) * 100), upPercent: round((up * 8) / (secs * NET.up * 1e6) * 100) });

async function until(test, ms) { const end = now() + ms; while (!test() && now() < end) await sleep(50); }
/* Seconds after `from` until this share of the phones was there. A time of 0 is never; null: the share was not reached. */
const reached = (times, from, share) => { const t = times.map((x) => (x > from ? x - from : Infinity)).sort((a, b) => a - b)[Math.ceil(share * times.length) - 1]; return t === Infinity ? null : round(t / 1000, 2); };

/* Stands where Cloudflare stands in production: the same answer, compressed. */
async function gzipEdge(apiPort) {
  const edge = http.createServer((req, res) => {
    const to = http.request({ host: "127.0.0.1", port: apiPort, path: req.url, headers: { cookie: req.headers.cookie ?? "" } }, (from) => {
      const parts = [];
      from.on("data", (d) => parts.push(d));
      from.on("end", () => { const body = zlib.gzipSync(Buffer.concat(parts)); res.writeHead(from.statusCode, { "content-type": "application/json", "content-encoding": "gzip", "content-length": body.length }).end(body); });
    });
    to.on("error", () => res.destroy()); to.end();
  });
  await new Promise((ok) => edge.listen({ port: 0, host: "127.0.0.1", backlog: 2048 }, ok));
  cleanup.push(() => { edge.closeAllConnections(); edge.close(); });
  return edge.address().port;
}
/* Phones open the app within 10 s. */
async function openApp(people, port) {
  const from = now(), times = [];
  let bytes = 0;
  await Promise.all(people.map(async (p, i) => {
    await sleep((i / people.length) * 10_000);
    const r = await call(p, "GET", "/bootstrap", undefined, port, { connection: "close" }, "bootstrap", 180_000);
    if (r.status === 200) { bytes += r.raw.length; times.push(now()); } else times.push(0);
  }));
  return { phones: people.length, have: times.filter(Boolean).length, s50: reached(times, from, 0.5), s95: reached(times, from, 0.95), s100: reached(times, from, 1), bodyBytes: bytes };
}

async function main() {
  await makeDatabase();
  const apiPort = await startApi();
  const people = await fill();
  target = apiPort;
  if (WEAK) {
    pipe = await weakPipe({ ...NET, target: { port: apiPort } });
    cleanup.push(() => pipe.close()); target = pipe.port; result.network = NET;
  }
  const lines = people.map(line), groups = Map.groupBy(lines, (l) => l.group), names = [...groups.keys()];
  const guard = setInterval(() => lines.forEach((l) => l.quiet()), 10_000);
  const probe = setInterval(async () => { const t = now(); try { await (await fetch(`http://127.0.0.1:${apiPort}/api/app/health`, { signal: AbortSignal.timeout(10_000) })).arrayBuffer(); health.push({ t, ms: now() - t }); } catch { health.push({ t, ms: 10_000 }); } }, 500);
  cleanup.push(() => { clearInterval(guard); clearInterval(probe); for (const l of lines) l.stop(); agent.destroy(); });
  const loop = monitorEventLoopDelay({ resolution: 10 }); loop.enable();
  await sleep(2500);

  const diff = (before) => Object.fromEntries(Object.entries(errors).map(([k, v]) => [k, v - (before[k] ?? 0)]).filter(([, v]) => v));
  const openAll = (spread) => async () => {
    const from = now(), before = { ...errors };
    lines.forEach((l, i) => { l.readyAt = 0; if (spread) l.timer = setTimeout(l.start, (i / N) * spread); else l.start(); });
    await until(() => lines.every((l) => l.up), 90_000);
    const times = lines.map((l) => l.readyAt);
    return { ready: lines.filter((l) => l.up).length, s95: reached(times, from, 0.95), s100: reached(times, from, 1), errors: diff(before) };
  };
  await phase("open-5s", openAll(5000));
  lines.forEach((l) => l.stop()); await sleep(2000);
  await phase("open-once", openAll(0));

  /* One beat of each line falls into this. */
  await sleep(2000);
  await phase("quiet", () => sleep(21_000));

  let turn = 0;
  const next = () => { const g = groups.get(names[turn % names.length]), l = g[Math.floor(turn / names.length) % g.length]; turn++; return l.person; };
  const talk = async (name, seconds, perSecond) => {
    const all = [], from = now();
    for (let i = 0; i < seconds * perSecond; i++) { await sleep(Math.max(0, from + (i * 1000) / perSecond - now())); all.push(say(next(), name)); }
    return all;
  };
  const delivery = (name) => {
    const mine = puts.filter((m) => m.phase === name), ok = mine.filter((m) => m.ok);
    let expected = 0, lost = 0, doubled = 0;
    for (const m of ok) for (const l of groups.get(m.group)) if (l.looking) { expected++; if (!l.got.has(m.id)) lost++; const n = l.events.get(m.id) ?? 0; if (n > 1) doubled += n - 1; }
    return { puts: mine.length, accepted: ok.length, gaveUp: mine.length - ok.length, retried: mine.filter((m) => m.attempts > 1).length, putMs: pct(ok.map((m) => m.ms), 50, 95, 100),
      arrivalMs: pct(latencies.filter((x) => x.phase === name).map((x) => x.ms), 50, 95, 99, 100), expected, lost, doubled };
  };
  const complete = (name) => () => puts.filter((m) => m.phase === name && m.ok).every((m) => groups.get(m.group).every((l) => !l.looking || l.got.has(m.id)));

  await phase("busy-30s", async () => {
    const before = { ...errors };
    let cut = 0;
    /* On the weak connection a part of all connections breaks while people write; from here on a line that comes back asks for what it missed. */
    catching = WEAK;
    const part = pipe && NET.cutPart ? setTimeout(() => { cut = pipe.cutSome(NET.cutPart); }, 15_000) : null;
    await Promise.all(await talk("busy", 30, RATE));
    await until(complete("busy"), WEAK ? 60_000 : 15_000);
    clearTimeout(part);
    return { connectionsCut: cut, ...delivery("busy"), errors: diff(before) };
  });

  /* One answer of opening the app, straight from the API. */
  const boot = await call(people[0], "GET", "/bootstrap", undefined, apiPort, { "accept-encoding": "gzip" });
  result.bootstrap = { status: boot.status, sentEncoding: boot.headers?.["content-encoding"] ?? "none", bytes: boot.raw?.length, gzipBytes: boot.raw ? zlib.gzipSync(boot.raw).length : null };

  /* Cuts every line, talks while they are away, and waits until they are back and have asked for what they missed. */
  const storm = async (name, away, seconds, perSecond, silent = false) => {
    const before = { ...errors };
    catching = true; lines.forEach((l) => { l.backAt = 0; });
    const from = now(), network = from + away * 1000;
    if (pipe) pipe.cut(away, silent);
    if (!silent) lines.forEach((l) => l.cut());
    const all = await talk(name, seconds, perSecond);
    await sleep(Math.max(0, network - now()));
    await until(() => lines.every((l) => l.backAt), 120_000);
    await Promise.all(all); await until(complete(name), 30_000);
    /* A phone is done when its line is back and it has every accepted message of its group. */
    const done = lines.map((l) => {
      let t = l.backAt;
      if (l.looking) for (const m of puts) if (t && m.ok && m.group === l.group) t = l.got.has(m.id) ? Math.max(t, l.got.get(m.id)) : 0;
      return t;
    });
    catching = WEAK;
    /* The seconds count from the moment the network is there again. */
    return { cutSeconds: away, back: lines.filter((l) => l.backAt).length, complete: done.filter(Boolean).length,
      s50: reached(done, network, 0.5), s95: reached(done, network, 0.95), s100: reached(done, network, 1), ...delivery(name), errors: diff(before) };
  };
  await phase("storm", () => storm("storm", 0, 3, 5));
  if (WEAK && NET.cut) await phase("cut", () => storm("cut", NET.cut, NET.cut, 2, SILENT));

  /* Over the whole run: every accepted message is on every looking line of its group. */
  let missing = 0;
  for (const m of puts) if (m.ok) for (const l of groups.get(m.group)) if (l.looking && !l.got.has(m.id)) missing++;

  if (WEAK) {
    lines.forEach((l) => l.stop()); await sleep(3000);
    const some = people.slice(0, 400);
    await phase("app-plain", () => openApp(some, pipe.port));
    const small = await weakPipe({ ...NET, target: { port: await gzipEdge(apiPort) } });
    cleanup.push(() => small.close());
    await phase("app-gzip", () => openApp(some, small.port));
    /* This one went over a second pipe with the same values. */
    result.phases["app-gzip"].link = usage(small.bytes.down, small.bytes.up, result.phases["app-gzip"].seconds);
    console.log("app-gzip link", JSON.stringify(result.phases["app-gzip"].link));
  }
  loop.disable();
  const all = Object.values(result.phases), sum = (k) => all.reduce((n, p) => n + (p[k] ?? 0), 0), status = (re) => Object.entries(errors).filter(([k]) => re.test(k)).reduce((n, [, v]) => n + v, 0);
  /* Messages a phone gave up on are counted apart: after 2, 4 and 8 s the retries end, long before a cut of 60 s does. */
  result.marks = { noLost: missing === 0, noDouble: sum("doubled") === 0, nobodySignedOut: status(/ 401$/) === 0, no429or5xx: status(/ (429|5\d\d)$/) === 0,
    gaveUp: puts.filter((m) => !m.ok).length, ...(result.phases.cut ? { completeWithin60s: result.phases.cut.s100 !== null && result.phases.cut.s100 <= 60 } : {}) };
  Object.assign(result, { missing, errors, http429: status(/ 429$/), generatorLoopDelayMs: { p99: round(loop.percentile(99) / 1e6), max: round(loop.max / 1e6) } });
}

try { await main(); }
catch (e) { result.failed = e.stack; console.error(e); process.exitCode = 1; }
finally {
  if (result.apiState) {
    try {
      const { logs, ...state } = result.apiState(), bad = logs.split("\n").filter((l) => /error|fail|FATAL|heap/i.test(l));
      const kinds = {};
      for (const l of bad) { const k = l.replace(/"(requestId|at|time|ts|timestamp)":"?[^",}]+"?,?/g, "").slice(0, 220); kinds[k] = (kinds[k] || 0) + 1; }
      result.apiState = { ...state, errorLines: bad.length, errorKinds: Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 8) };
    } catch (e) { result.apiState = { unreadable: e.message }; }
  }
  await stop();
  fs.mkdirSync(OUT, { recursive: true });
  const file = `${OUT}load-${N}${WEAK ? "-weak" : ""}-${Date.now()}.json`;
  fs.writeFileSync(file, JSON.stringify(result, null, 1));
  console.log(JSON.stringify({ api: result.api, apiState: result.apiState, bootstrap: result.bootstrap, marks: result.marks, missing: result.missing, http429: result.http429, errors: result.errors, generatorLoopDelayMs: result.generatorLoopDelayMs }));
  console.log(`Written ${file}`);
  process.exit();
}
