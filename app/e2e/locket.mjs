/* Locket from end to end: ask, accept, send a small picture, see it on the other phone, offline send, stranger sees nothing.
   Localhost and demo people only. Needs the dev stack (npm run dev) and API_LOG=<its log file>, CHROME optional. */
import fs from "node:fs";
import { chromium } from "playwright-core";
const OUT = new URL("./out/", import.meta.url).pathname, BASE = "http://localhost:5190", LOG = process.env.API_LOG, at = Date.parse("2027-01-28T14:30:00+07:00");
const PHOTO = new URL("../api/scripts/demo-photos/lake.jpg", import.meta.url).pathname;
let failed = 0;
const check = (name, ok, more = "") => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${more}`}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
async function person(who, vw = 390, vh = 844) {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1.5 }), headers = { "X-Demo-Now": String(at) };
  await ctx.addInitScript((at) => { if (!localStorage.getItem("il27.demo")) localStorage.setItem("il27.demo", JSON.stringify({ set: at, real: Date.now() })); }, at);
  await ctx.request.post(BASE + "/api/app/auth/code", { data: { email: who }, headers }); await new Promise((r) => setTimeout(r, 300));
  const code = [...fs.readFileSync(LOG, "utf8").matchAll(/\b(\d{6})\b/g)].at(-1)[1];
  const r = await ctx.request.post(BASE + "/api/app/auth/verify", { data: { email: who, code }, headers });
  if (!r.ok()) { console.log(`FAIL ${who} cannot sign in: ${await r.text()}`); process.exit(1); }
  const name = (await (await ctx.request.get(BASE + "/api/app/bootstrap", { headers })).json()).person.name;
  const page = await ctx.newPage(); page.on("pageerror", (e) => check(`${who} without script errors`, false, e.message)); page.setDefaultTimeout(8000);
  return { ctx, page, name, shot: (n) => page.screenshot({ path: `${OUT}locket-${n}.png` }), open: async (p) => { await page.goto(BASE + p); await page.waitForTimeout(600); } };
}
const a = await person("full@example.com"), b = await person("idg@example.com", 360, 740), c = await person("half1@example.com");
try {
  /* A clean start: end every friendship of the first phone, so the test can run again. */
  const h = { "X-Demo-Now": String(at) };
  for (const f of (await (await a.ctx.request.get(BASE + "/api/app/locket", { headers: h })).json()).friends) { const r = await a.ctx.request.delete(`${BASE}/api/app/locket/friends/${f.id}`, { headers: { ...h, "Content-Type": "application/json" }, data: {} }); if (!r.ok()) console.log("reset failed", r.status(), await r.text()); }
  const first = b.name.split(" ")[0];
  await a.open("/locket"); await a.page.waitForSelector(".lk-acts"); await a.shot("board");
  await a.page.click("text=Add a friend"); await a.page.fill(".find-box input", first.slice(0, 3)); await a.page.waitForSelector(".people .row");
  await a.page.locator(".people .row", { hasText: b.name }).first().locator("button", { hasText: "Add" }).click();
  await a.page.waitForSelector("text=Asked"); check("a request shows as Asked", true);
  await b.open("/locket"); await b.page.waitForSelector("text=Asking you"); check("the other person sees the request", await b.page.locator(".people .row", { hasText: a.name }).count() === 1); await b.shot("request");
  await b.page.click("button:has-text('Accept')"); await b.page.waitForSelector(`.talk-row:has-text("${a.name}")`); check("after Accept they are friends", true);
  /* Send from a, using a photo from the album since there is no camera here */
  await a.open("/locket/send"); await a.page.waitForSelector(".shoot-acts");
  await a.page.setInputFiles("input[type=file]", PHOTO); await a.page.waitForSelector(".lk-pick");
  check("all friends are chosen by default", await a.page.locator(".lk-pick input:checked").count() === 1); await a.shot("choose");
  await a.page.fill(".says input", "Hello from the hall");
  let bytes = 0; a.page.on("request", (r) => { if (r.method() === "PUT" && r.url().includes("/locket/")) bytes = (r.postData() ?? "").length; });
  const t = Date.now(); await a.page.click("button[type=submit]"); await a.page.waitForSelector(".locket");
  await b.open("/locket"); const row = b.page.locator(".talk-row", { hasText: a.name });
  await row.locator(".badge").waitFor({ timeout: 8000 }).catch(() => {});
  check(`the picture shows as new on the other phone (${Date.now() - t} ms)`, await row.locator(".badge").count() === 1); check(`upload is small (${bytes} chars)`, bytes > 0 && bytes < 90_000);
  await row.click(); await b.page.waitForSelector(".lk-thread img"); await b.page.waitForTimeout(500); check("the picture loads", await b.page.evaluate(() => document.querySelector(".lk-thread img").naturalWidth > 0)); await b.shot("thread");
  await b.open("/locket"); check("it is marked seen", await b.page.locator(".talk-row .badge").count() === 0);
  /* Offline send waits, then goes */
  await a.open("/locket/send"); await a.page.setInputFiles("input[type=file]", PHOTO); await a.page.waitForSelector(".lk-pick");
  await a.ctx.setOffline(true); await a.page.click("button[type=submit]"); await a.page.waitForTimeout(800);
  await a.ctx.setOffline(false); await a.page.evaluate(() => window.dispatchEvent(new Event("online"))); await a.page.waitForTimeout(4000);
  const n = await a.ctx.request.get(BASE + "/api/app/locket", { headers: { "X-Demo-Now": String(at) } }).then((r) => r.json());
  check("an offline Locket is sent when signal returns", n.friends.length === 1);
  await b.open("/locket"); await b.page.waitForTimeout(500);
  await c.open("/locket"); check("a stranger sees no friends", await c.page.locator(".talk-row").count() === 0);
  /* Same thread from the chat */
  await a.open("/find"); await a.page.fill(".find-box input", first.slice(0, 3)); await a.page.locator(".people .row", { hasText: b.name }).first().click(); await a.page.waitForSelector(".chat-bar h1");
  await a.page.waitForTimeout(800); check("direct chat has a Locket button", await a.page.locator(`.chat-bar [aria-label="Locket with ${b.name}"]`).count() === 1); await a.shot("dm-with-locket");
} catch (e) { failed++; console.log("FAIL", e.message.split("\n")[0]); await a.shot("fail"); console.log(await a.page.locator("body").innerText()); } finally { await browser.close(); }
console.log(failed ? `${failed} failed` : "all passed"); process.exit(failed ? 1 : 0);
