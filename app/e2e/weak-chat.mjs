/* Chat over the real weak shared connection using the built app (service worker present).
   Only the API (/api/app/*) goes through the weak pipe; static files come from vite preview on 5191 and the service worker.
   Localhost and demo people only. Same environment as chat.mjs: API_LOG, CHROME. The API on 8090 must already run with fresh demo data. */
import fs from "node:fs";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";
import { weakPipe, WEAK } from "./weak-pipe.mjs";

const WEB = new URL("../web/", import.meta.url).pathname;
const VITE = new URL("../node_modules/vite/bin/vite.js", import.meta.url).pathname;
const LOG = process.env.API_LOG || new URL("./out/api.log", import.meta.url).pathname;
const BASE = "http://localhost:5191", API = "http://127.0.0.1:8090";
const ROOM = "/chat/room-401", OTHER = "/chat/tribe-coral", box = ".composer textarea";
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
let failed = 0;
const check = (name, ok, more = "") => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${more}`}`); };

if (!(await fetch(`${API}/api/app/ready`).then((r) => r.ok).catch(() => false))) {
  console.log("FAIL API on 8090 is not running. Seed and start it first."); process.exit(1);
}
const pipe = await weakPipe({ ...WEAK, target: { port: 8090 } });
let previewLog = "";
const preview = spawn(process.execPath, [VITE, "preview", "--port", "5191", "--strictPort", "--host", "127.0.0.1"], {
  cwd: WEB, env: { ...process.env, APP_API_URL: `http://127.0.0.1:${pipe.port}` }, stdio: ["ignore", "pipe", "pipe"]
});
for (const s of [preview.stdout, preview.stderr]) s.on("data", (d) => { previewLog += d; });
let browser = null;
async function stop() {
  if (browser) { try { await browser.close(); } catch { /* gone */ } browser = null; }
  if (preview.exitCode === null) { preview.kill("SIGTERM"); await new Promise((ok) => preview.once("exit", ok)); }
  await pipe.close();
}
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => void stop().then(() => process.exit(130)));

try {
  let ready = false;
  for (let i = 0; i < 60; i++) {
    if (await fetch(`${BASE}/`).then((r) => r.ok).catch(() => false)) { ready = true; break; }
    await sleep(200);
  }
  if (!ready) throw new Error(`vite preview did not start: ${previewLog.slice(-400)}`);

  browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
  async function person(who, vw = 390, vh = 844) {
    const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1.5 });
    const sizeBefore = fs.existsSync(LOG) ? fs.statSync(LOG).size : 0;
    const codeReq = await ctx.request.post(BASE + "/api/app/auth/code", { data: { email: who }, timeout: 25_000 });
    if (!codeReq.ok()) throw new Error(`${who} /auth/code failed: ${codeReq.status()}`);
    let code = null;
    for (let i = 0; i < 50 && !code; i++) {
      const tail = fs.readFileSync(LOG, "utf8").slice(sizeBefore);
      code = [...tail.matchAll(/\b(\d{6})\b/g)].at(-1)?.[1] ?? null;
      if (!code) await sleep(200);
    }
    if (!code) throw new Error(`No 6-digit code for ${who} in ${LOG}`);
    const r = await ctx.request.post(BASE + "/api/app/auth/verify", { data: { email: who, code }, timeout: 25_000 });
    if (!r.ok()) throw new Error(`${who} cannot sign in: ${await r.text()}. Seed the demo data again.`);
    const attach = (page) => { page.on("pageerror", (e) => check(`${who} without script errors`, false, e.message)); page.setDefaultTimeout(20_000); return page; };
    const p = { ctx, page: attach(await ctx.newPage()), reopen: async (path) => { await p.page.close(); p.page = attach(await ctx.newPage()); await p.page.goto(BASE + path, { waitUntil: "domcontentloaded" }); }, open: async (path) => { await p.page.goto(BASE + path, { waitUntil: "domcontentloaded" }); } };
    return p;
  }

  /* Aiko (idg@example.com) shares Room 401 with Linh (full@example.com) and also has Tribe Coral. */
  const a = await person("idg@example.com"), b = await person("full@example.com");
  const tag = `${Date.now() % 100000}`;
  const send = async (p, t) => { await p.page.fill(box, t); await p.page.click(".composer-go"); };
  const count = (p, sel) => p.page.locator(sel).count();
  const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await sleep(250); } return false; };

  await a.open(ROOM); await b.open(ROOM);
  await a.page.waitForSelector(box, { timeout: 25_000 });
  await b.page.waitForSelector(box, { timeout: 25_000 });
  /* Wait for the built service worker to install and take control, and for localStorage boot to flush. */
  await a.page.evaluate(() => navigator.serviceWorker.ready);
  await a.page.reload({ waitUntil: "domcontentloaded" });
  await a.page.waitForSelector(box, { timeout: 25_000 });
  const swReady = await a.page.evaluate(() => !!navigator.serviceWorker.controller);
  check("service worker controls the built app", swReady);
  const bootSaved = await until(() => a.page.evaluate(() => !!localStorage.getItem("il27.me")), 5000);
  check("app state saved on phone before cut", bootSaved);
  await b.page.locator(".words").first().waitFor({ state: "visible", timeout: 25_000 });

  /* 1. Cut the network for 60 s; Aiko writes 5 messages, closes and reopens the page while still cut. */
  const cutStart = Date.now(), cutEnd = cutStart + 60_000;
  pipe.cut(60);
  const msgs = Array.from({ length: 5 }, (_, i) => `Weak ${tag} #${i + 1}`);
  for (const m of msgs) await send(a, m);
  await until(async () => await count(a, ".waits") === 5, 5000);
  await a.reopen(ROOM);
  await a.page.waitForSelector(box, { timeout: 15_000 });
  const duringCut = Date.now() < cutEnd;
  check("reopened while still cut", duringCut, `${((Date.now() - cutStart) / 1000).toFixed(1)} s`);
  const waitingTexts = await a.page.locator(".waits .words", { hasText: `Weak ${tag}` }).allInnerTexts();
  check("app opens from the phone with 5 waiting messages", waitingTexts.length === 5 && msgs.every((m, i) => waitingTexts[i].includes(`#${i + 1}`)), waitingTexts.join(" | "));
  check("nobody is signed out during the cut", await count(a, box) === 1 && await count(b, box) === 1);

  /* 2. After the network returns: all 5 arrive at the other phone within 60 s, in order, once each. */
  await sleep(Math.max(0, cutEnd - Date.now()));
  const delivered = await until(async () => {
    const got = await b.page.locator(".words", { hasText: `Weak ${tag}` }).count();
    const left = await count(a, ".waits, .failed");
    return got >= 5 && left === 0;
  }, 60_000);
  const backSec = (Date.now() - cutEnd) / 1000;
  console.log(`recovery: ${backSec.toFixed(2)} s after cut ended`);
  const gotB = await b.page.locator(".words", { hasText: `Weak ${tag}` }).allInnerTexts();
  check(`all 5 arrive at the other phone within 60 s (${backSec.toFixed(2)} s)`, delivered && backSec <= 60, `got=${gotB.length} waits=${await count(a, ".waits, .failed")}`);
  check("in order, once each", gotB.length === 5 && msgs.every((m, i) => gotB[i].includes(`#${i + 1}`)), gotB.join(" | "));
  check("nothing waits any more", await count(a, ".waits, .failed") === 0);

  /* 3. A 403 HTML page on one chat PUT does not hold back another chat, and the message goes once the block is gone. */
  let blockPut = true, blockedHits = 0;
  const blockRoute = async (route) => {
    if (blockPut && route.request().method() === "PUT") {
      blockedHits++;
      return route.fulfill({ status: 403, contentType: "text/html", body: "<html><body>Blocked by proxy</body></html>" });
    }
    return route.continue();
  };
  await a.ctx.route("**/api/app/chats/room-401/*", blockRoute);
  const blockedMsg = `Blocked ${tag}`;
  await send(a, blockedMsg);
  await until(() => blockedHits >= 1, 10_000);
  await sleep(800);
  check("403 HTML keeps the message waiting", await a.page.locator(".waits .words", { hasText: blockedMsg }).count() === 1);
  check("blocked message did not arrive at the other phone", await b.page.locator(".words", { hasText: blockedMsg }).count() === 0);

  await a.open(OTHER);
  await a.page.waitForSelector(box, { timeout: 20_000 });
  const otherMsg = `Other ${tag}`;
  await send(a, otherMsg);
  const otherSent = await until(async () => await a.page.locator(".words", { hasText: otherMsg }).count() === 1 && await a.page.locator(".waits .words", { hasText: otherMsg }).count() === 0, 25_000);
  check("blocked chat does not hold back another chat", otherSent);

  await a.open(ROOM);
  await a.page.waitForSelector(box, { timeout: 20_000 });
  check("blocked message is still waiting in its chat", await a.page.locator(".waits .words", { hasText: blockedMsg }).count() === 1);
  blockPut = false;
  await a.ctx.unroute("**/api/app/chats/room-401/*", blockRoute);
  const unblocked = await until(async () => await b.page.locator(".words", { hasText: blockedMsg }).count() === 1 && await count(a, ".waits, .failed") === 0, 45_000);
  check("blocked message goes once the block is gone", unblocked, `b=${await b.page.locator(".words", { hasText: blockedMsg }).count()} waits=${await count(a, ".waits, .failed")}`);

  /* 4. A login page (200 HTML) in place of /bootstrap does not sign the person out. */
  let portalHits = 0;
  const portalRoute = async (route) => {
    portalHits++;
    await route.fulfill({ status: 200, contentType: "text/html", body: "<html><body><h1>Wi-Fi Login</h1></body></html>" });
  };
  await a.ctx.route("**/api/app/bootstrap", portalRoute);
  await a.page.reload({ waitUntil: "domcontentloaded" });
  await a.page.waitForSelector(box, { timeout: 15_000 });
  await until(() => portalHits >= 1, 15_000);
  await sleep(1000);
  const stillIn = await count(a, box) === 1 && await a.page.evaluate(() => !!localStorage.getItem("il27.me"));
  check("login page in place of /bootstrap does not sign out", portalHits >= 1 && stillIn, `hits=${portalHits}`);
  await a.ctx.unroute("**/api/app/bootstrap", portalRoute);

  /* 5. Both phones have the same messages in the same order at the end. */
  await a.page.reload({ waitUntil: "domcontentloaded" });
  await a.page.waitForSelector(box, { timeout: 25_000 });
  const synced = await until(async () => {
    const aAll = await a.page.locator(".words").allInnerTexts();
    const bAll = await b.page.locator(".words").allInnerTexts();
    return aAll.length > 0 && aAll.length === bAll.length && aAll.every((t, i) => t === bAll[i]);
  }, 25_000);
  const aAll = await a.page.locator(".words").allInnerTexts(), bAll = await b.page.locator(".words").allInnerTexts();
  check("both phones have the same messages in the same order", synced, `a=${aAll.length} b=${bAll.length}`);
} catch (e) {
  check("the whole flow runs", false, e.stack?.slice(0, 500) || e.message);
} finally {
  await stop();
}
process.exitCode = failed ? 1 : 0;
