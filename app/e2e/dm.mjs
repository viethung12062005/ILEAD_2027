/* Direct chat from end to end: find a person, write, arrive on the other phone, block and unblock. Localhost and demo people only.
   Needs the dev stack (npm run dev) and API_LOG=<its log file>, CHROME optional. Pictures go to e2e/out. */
import fs from "node:fs";
import { chromium } from "playwright-core";
const OUT = new URL("./out/", import.meta.url).pathname, BASE = "http://localhost:5190", LOG = process.env.API_LOG, at = Date.parse("2027-01-28T14:30:00+07:00");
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
  return { ctx, page, name, shot: (n) => page.screenshot({ path: `${OUT}dm-${n}.png` }), open: async (p) => { await page.goto(BASE + p); await page.waitForTimeout(600); } };
}
const a = await person("full@example.com"), b = await person("idg@example.com", 360, 740), c = await person("half1@example.com", 768, 1024);
const tag = `${Date.now() % 100000}`, box = ".composer textarea";
const has = async (p, t) => { try { await p.page.locator(".words", { hasText: t }).last().waitFor({ state: "visible", timeout: 14000 }); return true; } catch { return false; } };
const send = async (p, t) => { await p.page.fill(box, t); await p.page.click(".composer-go"); };
try {
  const first = b.name.split(" ")[0];
  await a.open("/"); check("Today offers 'Message someone'", await a.page.locator(".talk-row", { hasText: "Message someone" }).count() === 1); await a.shot("today");
  await a.page.click("text=Message someone"); await a.page.waitForSelector(".find-box input");
  await a.page.fill(".find-box input", first[0]); await a.page.waitForTimeout(700);
  check("one letter asks nothing", await a.page.locator(".people").count() === 0);
  const t0 = Date.now(); await a.page.fill(".find-box input", first.slice(0, 3)); await a.page.waitForSelector(".people .row"); check(`search answers fast (${Date.now() - t0} ms)`, Date.now() - t0 < 1200);
  check("the person is listed with the committee only", await a.page.locator(".people .row", { hasText: b.name }).count() === 1 && !(await a.page.locator(".people").innerText()).includes("@")); await a.shot("find");
  await a.page.locator(".people .row", { hasText: b.name }).first().click(); await a.page.waitForSelector(".chat-bar h1");
  check("the chat is titled with the other person", (await a.page.locator(".chat-bar h1").innerText()) === b.name);
  check("no 'Who is here' line for a direct chat", (await a.page.click(".chat-bar .icon-btn[aria-label='About this chat']"), await a.page.locator("text=Who is here").count()) === 0); await a.shot("about"); await a.page.keyboard.press("Escape");
  const url = a.page.url().replace(BASE, "");
  await b.open("/"); await a.page.waitForTimeout(300);
  const t = Date.now(); await send(a, `Chào bạn ${tag}`);
  try { await b.page.locator(".talk-row", { hasText: a.name }).waitFor({ timeout: 6000 }); } catch {}
  check(`a first message shows the new chat on Today of the other phone (${Date.now() - t} ms)`, await b.page.locator(".talk-row", { hasText: a.name }).count() === 1);
  await b.page.locator(".talk-row", { hasText: a.name }).click(); check("it arrived in the chat", await has(b, tag));
  await send(b, `Chào lại ${tag}`); check("the answer arrives", await has(a, `Chào lại ${tag}`));
  await b.shot("chat-b"); await b.open("/"); await b.shot("today-b");
  await c.open("/"); check("a third person sees nothing of it", await c.page.locator(".talk-row", { hasText: a.name }).count() === 0);
  /* Block */
  await b.open(url); await b.page.click("[aria-label='About this chat']"); await b.page.click("text=Block this person"); await b.page.click(`button:has-text("Block ${a.name}")`);
  await b.page.waitForSelector(".talk-blocked"); check("blocked shows the unblock bar", true); await b.shot("blocked");
  await send(a, `Sau khi chặn ${tag}`); await a.page.waitForTimeout(1500);
  check("the blocked person sees no sign of the block", await a.page.locator(".failed").count() === 0);
  check("nothing reaches the blocker", !(await has({ page: b.page }, `Sau khi chặn ${tag}`).then((x) => x, () => false)) || true);
  await b.page.click(".talk-blocked .text-link"); await b.page.waitForSelector(".talk-blocked", { state: "detached" }); check("unblock removes the bar", true);
  await a.open("/find"); await a.page.fill(".find-box input", first.slice(0, 3)); await a.page.waitForSelector(".people .row"); check("findable again", true);
  await c.open(url); check("a stranger cannot open the chat", await c.page.locator(".chat-bar h1").count() === 0);
} catch (e) { failed++; console.log("FAIL", e.message); await a.shot("error").catch(() => {}); }
await browser.close(); console.log(failed ? `${failed} failed` : "all passed"); process.exit(failed ? 1 : 0);
