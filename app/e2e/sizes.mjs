/* DM and Locket screens on many phone and tablet sizes: no sideways scroll, nothing cut off, small tap targets listed. Run locket.mjs first so the two people are friends.
   Needs the dev stack and API_LOG. Pictures go to e2e/out/size-<screen>-<width>x<height>.png */
import fs from "node:fs";
import { chromium } from "playwright-core";
const OUT = new URL("./out/", import.meta.url).pathname, BASE = "http://localhost:5190", LOG = process.env.API_LOG, at = Date.parse("2027-01-28T14:30:00+07:00");
const TEXT = Number(process.env.TEXT || 100), IOS = process.env.IOS === "1";
const SIZES = IOS ? [[375, 667], [390, 844], [430, 932]] : [[320, 568], [360, 640], [375, 667], [390, 844], [412, 915], [430, 932], [568, 320], [667, 375], [768, 1024], [1024, 768]];
let failed = 0;
const check = (name, ok, more = "") => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${more}`}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const headers = { "X-Demo-Now": String(at) };
let saved = null;
async function login(who, vw, vh) {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1, hasTouch: vw < 700 || vh < 700, ...(IOS ? { isMobile: true, deviceScaleFactor: 3, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1" } : {}), ...(saved ? { storageState: saved } : {}) });
  if (saved) { await ctx.addInitScript((at) => { if (!localStorage.getItem("il27.demo")) localStorage.setItem("il27.demo", JSON.stringify({ set: at, real: Date.now() })); }, at); return ctx; }
  await ctx.addInitScript((at) => { if (!localStorage.getItem("il27.demo")) localStorage.setItem("il27.demo", JSON.stringify({ set: at, real: Date.now() })); }, at);
  await ctx.request.post(BASE + "/api/app/auth/code", { data: { email: who }, headers }); await new Promise((r) => setTimeout(r, 400));
  const code = [...fs.readFileSync(LOG, "utf8").matchAll(/: (\d{6})\b/g)].at(-1)[1];
  const r = await ctx.request.post(BASE + "/api/app/auth/verify", { data: { email: who, code }, headers });
  if (!r.ok()) { console.log("FAIL sign-in", await r.text()); process.exit(1); }
  saved = await ctx.storageState(); return ctx;
}
const ctx0 = await login("full@example.com", 390, 844);
const friends = (await (await ctx0.request.get(BASE + "/api/app/locket", { headers })).json()).friends.filter((f) => f.state === "friends");
await ctx0.close();
if (!friends.length) { console.log("FAIL no friend: run e2e/locket.mjs first"); process.exit(1); }
const peer = friends[0], dm = (a, b) => `dm:${[a, b].sort().join(":")}`;
const me = (await (await (await login("full@example.com", 390, 844)).request.get(BASE + "/api/app/bootstrap", { headers })).json()).person.id;
const SCREENS = [["today", "/"], ["find", "/find"], ["chat", `/chat/${encodeURIComponent(dm(me, peer.id))}`], ["locket", "/locket"], ["thread", `/locket/${peer.id}`], ["add", "/locket/add"], ["send", "/locket/send"]];
for (const [w, h] of SIZES) {
  const ctx = await login("full@example.com", w, h), page = await ctx.newPage(); page.setDefaultTimeout(8000);
  page.on("pageerror", (e) => check(`${w}x${h} script error`, false, e.message));
  if (TEXT !== 100) await page.addInitScript((t) => { const st = document.createElement("style"); st.textContent = `html{zoom:${t}%}`; document.addEventListener("DOMContentLoaded", () => document.head.append(st)); }, TEXT);
  for (const [name, path] of SCREENS) {
    await page.goto(BASE + path); await page.waitForTimeout(name === "thread" ? 1200 : 700);
    if (name === "send") await page.setInputFiles("input[type=file]", new URL("../api/scripts/demo-photos/lake.jpg", import.meta.url).pathname).then(() => page.waitForSelector(".lk-pick, .shoot-note", { timeout: 4000 })).catch(() => {});
    const r = await page.evaluate(() => {
      const vw = innerWidth, wide = document.documentElement.scrollWidth - vw;
      const cut = [...document.querySelectorAll("button, a, input, .words, h1, .row-title")].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.right > vw + 1 || b.left < -1); }).map((e) => (e.getAttribute("aria-label") || e.textContent || e.tagName).trim().slice(0, 30));
      const small = [...document.querySelectorAll("button, a.icon-btn, input[type=checkbox]")].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.width < 32 || b.height < 32) && getComputedStyle(e).visibility !== "hidden"; }).map((e) => (e.getAttribute("aria-label") || e.textContent || "?").trim().slice(0, 24));
      return { wide, cut, small };
    });
    check(`${name} ${w}x${h}: no sideways scroll, nothing cut${r.small.length ? ` (small targets: ${[...new Set(r.small)].join(", ")})` : ""}`, r.wide <= 0 && !r.cut.length, JSON.stringify(r));
    await page.screenshot({ path: `${OUT}size${TEXT !== 100 ? `-t${TEXT}` : ""}${IOS ? "-ios" : ""}-${name}-${w}x${h}.png` });
  }
  await ctx.close();
}
await browser.close(); console.log(failed ? `${failed} failed` : "all passed"); process.exit(failed ? 1 : 0);
