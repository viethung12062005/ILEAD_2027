/* Moments from end to end with a pretend camera: take, wait without signal, share, see, react, delete, and a photo of a room problem.
   Localhost and demo people only. Same environment as shots.mjs: API_LOG, CHROME. Leaves pictures in e2e/out. */
import fs from "node:fs";
import { chromium } from "playwright-core";
const OUT = new URL("./out/", import.meta.url).pathname, BASE = "http://localhost:5190", LOG = process.env.API_LOG, at = Date.parse("2027-01-28T14:20:00+07:00");
let failed = 0;
const check = (name, ok, more = "") => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${more}`}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
async function person(who, vw = 390, vh = 844) {
  const ctx = await browser.newContext({ viewport: { width: vw, height: vh }, deviceScaleFactor: 1.5 }), headers = { "X-Demo-Now": String(at) };
  await ctx.addInitScript((at) => { if (!localStorage.getItem("il27.demo")) localStorage.setItem("il27.demo", JSON.stringify({ set: at, real: Date.now() })); }, at);
  if (who === "OC") await ctx.request.post(BASE + "/api/app/auth/oc", { data: { user: "oc", password: "demo-only" }, headers });
  else {
    await ctx.request.post(BASE + "/api/app/auth/code", { data: { email: who }, headers }); await new Promise((r) => setTimeout(r, 300));
    const code = [...fs.readFileSync(LOG, "utf8").matchAll(/\b(\d{6})\b/g)].at(-1)[1];
    const r = await ctx.request.post(BASE + "/api/app/auth/verify", { data: { email: who, code }, headers });
    if (!r.ok()) { console.log(`FAIL ${who} cannot sign in: ${await r.text()}. Too many codes for one address? Seed the demo data again.`); process.exit(1); }
  }
  const page = await ctx.newPage(); page.on("pageerror", (e) => check(`${who} without script errors`, false, e.message)); page.setDefaultTimeout(8000);
  return { ctx, page, shot: (n) => page.screenshot({ path: `${OUT}flow-${n}.png` }), open: async (p) => { await page.goto(BASE + p); await page.waitForTimeout(500); } };
}
const a = await person("full@example.com"), b = await person("half1@example.com", 320, 640), oc = await person("OC", 1440, 900), says = `Buổi sáng ở Tam Chúc ${Date.now() % 100000}`;
try {
  await b.open("/photos");
  /* The app is open; then the signal goes. */
  await a.open("/photos"); await a.page.click(".shutter-link"); await a.page.waitForSelector(".finder.on"); await a.ctx.setOffline(true);
  await a.page.click(".shutter"); await a.page.fill(".says input", says); await a.shot("say"); await a.page.click(".shoot .btn.main");
  await a.page.waitForSelector(".is-waiting"); check("a photo without signal waits on the phone", /signal|Sending/.test(await a.page.innerText(".is-waiting"))); await a.page.waitForTimeout(400); await a.shot("waiting");
  await a.ctx.setOffline(false); await a.page.reload(); await a.page.waitForSelector(".is-waiting", { state: "detached", timeout: 15000 }); await a.page.waitForTimeout(500);
  check("it is shared after a reload with signal", (await a.page.innerText(".page")).includes(says) && await a.page.locator(".is-waiting").count() === 0); await a.shot("shared");
  await b.open("/photos"); const top = b.page.locator(".moment").first(); check("another person sees it at once", (await top.innerText()).includes(says)); check("without a delete button", await top.locator('[aria-label="Delete this photo"]').count() === 0);
  await top.locator(".heart").click(); await b.page.waitForTimeout(700); await b.shot("other");
  await b.page.reload(); await b.page.waitForTimeout(900); check("the heart is kept", await b.page.locator(".moment").first().locator(".heart").getAttribute("aria-pressed") === "true");
  await a.open("/photos/mine"); check("the owner sees one reaction", /, 1 reaction$/.test(await a.page.locator(".own button").first().getAttribute("aria-label")));
  await a.page.click("text=Keep this day"); await a.page.waitForSelector(".keepsake"); await a.page.waitForTimeout(400); await a.shot("keepsake");
  const [file] = await Promise.all([a.page.waitForEvent("download"), a.page.click("text=Save or send")]); check("the day is saved as a picture", (await file.suggestedFilename()).endsWith(".jpg")); await file.saveAs(`${OUT}flow-day.jpg`);
  await a.page.click('dialog[open] [aria-label="Close"]');

  /* A tall picture from the library can be moved before sharing. */
  await a.open("/photos/new"); await a.page.setInputFiles("input[type=file]", new URL("../web/public/icon-512.png", import.meta.url).pathname); await a.page.waitForSelector(".finder img"); check("a square picture needs no moving", await a.page.locator(".finder.free").count() === 0);
  await a.page.click('[aria-label="Take another photo"]'); await a.page.setInputFiles("input[type=file]", `${OUT}flow-say.png`); await a.page.waitForSelector(".finder.free"); await a.page.focus(".finder"); await a.page.keyboard.press("ArrowUp"); check("a tall picture can be moved", (await a.page.getAttribute(".finder", "aria-valuenow")) === "45"); await a.shot("tall");

  /* Room problem with a picture, seen by the OC. */
  await a.open("/group/room-401"); if (!await a.page.locator("textarea").count()) await a.page.click("text=/Something is wrong/"); await a.page.fill("textarea", "The lamp does not work"); await a.page.setInputFiles("input[type=file]", `${OUT}flow-say.png`); await a.page.waitForSelector(".with-photo img"); await a.shot("room"); await a.page.click("text=Tell the OC"); await a.page.waitForTimeout(800);
  await oc.open("/oc/rooms/room-401"); await oc.page.waitForSelector(".room-photo img"); check("the OC sees the photo of the problem", await oc.page.evaluate(() => { const i = document.querySelector(".room-photo img"); return i.decode().then(() => i.naturalWidth === 800); })); await oc.shot("oc-room");
  await a.page.reload(); await a.page.waitForTimeout(500); await a.page.click("text=It is solved"); await a.page.waitForTimeout(600);

  await oc.open("/oc/photos"); await oc.page.locator("text=Add link").first().click(); await oc.page.fill("dialog[open] input", "https://photos.example.com/day-2"); await oc.page.click("text=Save the link"); await oc.page.waitForTimeout(700); await oc.shot("oc-photos");
  await b.open("/photos/albums"); check("delegates get the album link", await b.page.locator('a[href="https://photos.example.com/day-2"]').count() === 1); await b.shot("albums");
  await oc.page.locator(".row", { hasText: "Day 2" }).locator("text=Change").click(); await oc.page.click("text=Remove the link"); await oc.page.waitForTimeout(500);

  await a.open("/photos"); await a.page.locator(".moment").first().locator('[aria-label="Delete this photo"]').click(); await a.page.click("dialog[open] .btn.danger"); await a.page.waitForTimeout(700); check("the owner deletes it", !(await a.page.innerText(".page")).includes(says));
  await b.open("/photos"); check("and it is gone for everybody", !(await b.page.innerText(".page")).includes(says));

  /* Too many in one day: the photo stays with a reason. Signing out warns about it and leaves nothing on the phone. */
  await b.page.route("**/api/app/photos/*", (r) => r.request().method() === "PUT" ? r.fulfill({ status: 409, json: { error: "limit", message: "You have shared 20 photos in one day. Try again tomorrow." } }) : r.continue());
  await b.open("/photos/new"); await b.page.waitForSelector(".finder.on"); await b.page.click(".shutter"); await b.page.click(".shoot .btn.main"); await b.page.waitForSelector(".is-waiting"); await b.page.waitForTimeout(700);
  check("a refused photo says why and stays", (await b.page.innerText(".is-waiting")).includes("20 photos in one day")); await b.shot("refused");
  await b.open("/guide"); await b.page.click("text=Sign out"); check("signing out warns about it", (await b.page.innerText("dialog[open]")).includes("1 photo is not shared yet")); await b.page.click("dialog[open] .btn.danger"); await b.page.waitForTimeout(1200);
  check("nothing stays after signing out", await b.page.evaluate(() => new Promise((done) => { const o = indexedDB.open("il27-photos"); o.onsuccess = () => { const q = o.result.transaction("unsent").objectStore("unsent").count(); q.onsuccess = () => done(q.result === 0 && !localStorage.getItem("il27.photos")); }; })));
} catch (e) { check("the whole flow runs", false, e.message.slice(0, 400)); await a.shot("stop-a"); await oc.shot("stop-oc"); }
await browser.close();
process.exitCode = failed ? 1 : 0;
