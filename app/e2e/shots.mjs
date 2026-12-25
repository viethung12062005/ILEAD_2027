/* Pictures of the app on this machine, for looking at every screen. Development only: demo clock, demo people, localhost.
   node e2e/shots.mjs <name> <e-mail|OC|none> <YYYY-MM-DDTHH:MM|none> <day|evening|auto> /path[@@script] ...
   Environment: VW, VH (size), DPR, CAMERA=1 (a pretend camera), FULL=1 (whole page), API_LOG (where the development API prints sign-in codes), CHROME (browser path).
   Needs playwright-core, which is not a dependency of the app: link it into e2e/node_modules (ignored by git). */
import fs from "node:fs";
import { chromium } from "playwright-core";

const OUT = new URL("./out/", import.meta.url).pathname, LOG = process.env.API_LOG || OUT + "api.log", BASE = "http://localhost:5190";
fs.mkdirSync(OUT, { recursive: true });
const [, , name, who, when, theme, ...paths] = process.argv;
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: process.env.CAMERA ? ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] : [] });
const ctx = await browser.newContext({ viewport: { width: +(process.env.VW || 390), height: +(process.env.VH || 844) }, deviceScaleFactor: +(process.env.DPR || 1.5) });
const at = when === "none" ? null : Date.parse(when + ":00+07:00");
await ctx.addInitScript(([at, theme]) => {
  if (at) localStorage.setItem("il27.demo", JSON.stringify({ set: at, real: Date.now() }));
  if (theme !== "auto") localStorage.setItem("il27.theme", theme);
}, [at, theme]);
const page = await ctx.newPage(), found = [];
page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) found.push(m.text().slice(0, 200)); });
page.on("response", (r) => { if (r.status() >= 400 && r.status() !== 401) found.push(`${r.status()} ${r.request().method()} ${r.url().replace(BASE, "")}`); });
page.on("pageerror", (e) => found.push("PAGE " + e.message));
if (who !== "none") {
  const headers = at ? { "X-Demo-Now": String(at) } : {}, post = (path, data) => ctx.request.post(BASE + "/api/app" + path, { data, headers });
  if (who === "OC") await post("/auth/oc", { user: "oc", password: "demo-only" });
  else {
    await post("/auth/code", { email: who });
    await new Promise((r) => setTimeout(r, 250));
    const code = [...fs.readFileSync(LOG, "utf8").matchAll(/\b(\d{6})\b/g)].at(-1)[1], r = await post("/auth/verify", { email: who, code });
    if (!r.ok()) found.push("sign-in " + r.status() + (await r.text()));
  }
}
const files = [];
for (const [i, x] of paths.entries()) {
  const [path, script] = x.split("@@");
  await page.goto(BASE + path); await page.waitForTimeout(800);
  if (script) { await page.evaluate(script); await page.waitForTimeout(600); }
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (over > 0) found.push(`${path} is ${over} px too wide`);
  const small = await page.evaluate(() => [...document.querySelectorAll("button,a,input:not([type=checkbox])")].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.height < 40 && !e.closest(".hint"); }).map((e) => `${e.textContent.slice(0, 20)} ${Math.round(e.getBoundingClientRect().height)}`).slice(0, 5));
  if (small.length) found.push(`${path} small targets: ${small}`);
  const file = `${OUT}${name}-${i}.png`;
  await page.screenshot({ path: file, fullPage: !!process.env.FULL }); files.push(file);
}
await browser.close();
fs.writeFileSync(`${OUT}${name}.json`, JSON.stringify(files));
console.log(name, files.length, "pictures", found.length ? found : "no findings");
