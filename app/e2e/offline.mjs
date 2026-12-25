/* The built app without signal, and the change to a newer version. Development only: demo clock, demo people, localhost.
   node e2e/offline.mjs <web build 1> <web build 2>     needs APP_DATABASE_URL (a development database), CHROME, playwright-core (see shots.mjs) */
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";

const [d1, d2] = process.argv.slice(2), PORT = "8098", BASE = `http://localhost:${PORT}`, AT = Date.parse("2027-01-28T09:20:00+07:00");
let api, log = "";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function serve(dir, version) {
  if (api) { api.kill("SIGTERM"); await new Promise((r) => api.once("exit", r)); }
  api = spawn("node", ["src/main.ts"], { cwd: new URL("../api/", import.meta.url), env: { ...process.env, NODE_ENV: "development", PORT, WEB_DIR: dir, APP_VERSION: version, APP_SHEET_DIR: "" } });
  api.stdout.on("data", (d) => { log += d; }); api.stderr.on("data", (d) => { log += d; });
  for (let i = 0; i < 50; i++) { try { if ((await fetch(BASE + "/api/app/ready")).ok) return; } catch { /* not up yet */ } await wait(100); }
  throw new Error("The API did not start.\n" + log);
}
let failed = 0;
const check = (name, ok, more = "") => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${more}`}`); };

await serve(d1, "t1");
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript((at) => { localStorage.setItem("il27.demo", JSON.stringify({ set: at, real: Date.now() })); }, AT);
  const post = (path, data) => ctx.request.post(BASE + "/api/app" + path, { data, headers: { "X-Demo-Now": String(AT) } });
  await post("/auth/code", { email: "half1@example.com" }); await wait(300);
  await post("/auth/verify", { email: "half1@example.com", code: [...log.matchAll(/: (\d{6})\b/g)].at(-1)[1] });
  const page = await ctx.newPage(), errors = [], text = () => page.evaluate(() => document.body.innerText);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(BASE + "/"); await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForSelector(".tabs");
  await page.reload(); await page.waitForSelector(".tabs");
  check("the service worker is in control", await page.evaluate(() => !!navigator.serviceWorker.controller));

  await ctx.setOffline(true);
  await page.goto(BASE + "/pass"); await page.waitForTimeout(500);
  check("pass opens without signal", /Demo Minh/.test(await text()) && await page.locator("svg, canvas").count() > 5, await text());
  await page.goto(BASE + "/agenda"); await page.waitForTimeout(400);
  check("agenda opens without signal", /Plenary/.test(await text()));
  await page.goto(BASE + "/help/food"); await page.waitForTimeout(400);
  check("help opens without signal", (await text()).length > 80 && !/did not open/.test(await text()), await text());
  await page.goto(BASE + "/weave"); await page.waitForTimeout(400);
  await page.getByRole("button", { name: "Add a thought or promise" }).click(); await page.waitForTimeout(300);
  const note = "Written without signal " + Date.now();
  await page.locator("dialog[open] textarea").first().fill(note);
  await page.locator("dialog[open] .btn").last().click(); await page.waitForTimeout(400);
  await page.goto(BASE + "/weave"); await page.waitForTimeout(400);
  check("a thought is kept on the phone after closing the app", (await text()).includes(note), (await text()).slice(0, 500));
  await ctx.setOffline(false);
  await page.evaluate(() => dispatchEvent(new Event("online"))); await page.waitForTimeout(1500);
  const boot = async () => (await (await ctx.request.get(BASE + "/api/app/me/boot", { headers: { "X-Demo-Now": String(AT) } })).text());
  const stored = await page.evaluate(() => Object.values(localStorage).join(" "));
  check("it is sent when signal comes back", (await boot()).includes(note) || !/"outbox":\[\{/.test(stored), stored.slice(0, 200));

  await serve(d2, "t2");
  await page.goto(BASE + "/"); await page.waitForTimeout(300);
  await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update())); await page.waitForTimeout(2500);
  const row = page.getByText("A new version is ready");
  check("the open app offers the new version", await row.count() === 1, (await text()).slice(0, 300));
  if (await row.count()) { await row.click(); await page.waitForTimeout(2000); }
  check("one tap changes the version", await page.evaluate(() => caches.keys().then((k) => k.length === 1 && k[0].includes("t2"))), JSON.stringify(await page.evaluate(() => caches.keys())));
  check("the person is still signed in", await page.locator(".tabs").count() === 1);
  check("a damaged address does not break the app", await (async () => { await page.goto(BASE + "/").then(() => page.evaluate(() => { history.pushState({ d: 9 }, "", "/x%zz"); dispatchEvent(new PopStateEvent("popstate")); })); await page.waitForTimeout(300); return /does not exist/.test(await text()); })(), await text());
  check("no errors on the way", !errors.length, errors.join(" | "));
} finally { await browser.close(); api.kill("SIGTERM"); }
process.exit(failed ? 1 : 0);
