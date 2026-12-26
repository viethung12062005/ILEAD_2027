/* Chat from end to end: two people of one room write, wait without signal, read, delete, mute and show a message to the OC.
   Localhost and demo people only. Same environment as shots.mjs: API_LOG, CHROME. Leaves pictures in e2e/out. */
import fs from "node:fs";
import { chromium } from "playwright-core";
const OUT = new URL("./out/", import.meta.url).pathname, BASE = "http://localhost:5190", LOG = process.env.API_LOG, at = Date.parse("2027-01-28T14:30:00+07:00");
let failed = 0;
const check = (name, ok, more = "") => { if (!ok) failed++; console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${more}`}`); };
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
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
  return { ctx, page, shot: (n) => page.screenshot({ path: `${OUT}chat-${n}.png` }), open: async (p) => { await page.goto(BASE + p); await page.waitForTimeout(600); } };
}
/* Aiko shares Room 401 with Linh; the night guest has no room. */
const a = await person("full@example.com"), b = await person("idg@example.com", 320, 640), c = await person("night@example.com"), oc = await person("OC", 1440, 900);
const tag = `${Date.now() % 100000}`, box = ".composer textarea", ROOM = "/chat/room-401";
const has = async (p, t, state = "visible") => { try { await p.page.locator(".words", { hasText: t }).last().waitFor({ state, timeout: 14000 }); return true; } catch { return false; } };
const send = async (p, t) => { await p.page.fill(box, t); await p.page.click(".composer-go"); };
const count = (p, sel) => p.page.locator(sel).count();
try {
  await b.open("/"); const row = b.page.locator(".talk-row", { hasText: "Room 401" }); await row.scrollIntoViewIfNeeded(); await b.shot("today");
  /* Without this the slow way, asking every few seconds, would hide a broken line. */
  const lines = []; for (const p of [a, b]) p.page.on("response", (r) => { if (r.url().includes("/api/app/stream")) lines.push(r.status()); });
  await a.open(ROOM); await b.open(ROOM);
  check("both phones have an open line", lines.length > 1 && lines.every((x) => x === 200), String(lines));
  { await a.page.waitForTimeout(1500); const t = Date.now(); await send(a, `Quick ${(+tag).toString(36)}x`); await has(b, `Quick ${(+tag).toString(36)}x`); const ms = Date.now() - t; check(`a message is on the other phone within a second (${ms} ms)`, ms < 1000); }
  await send(a, `Tối nay mấy giờ về phòng? ${tag}`);
  check("mine is on the screen at once", await a.page.locator(".mine .words", { hasText: tag }).count() === 1);
  check("the field is empty and keeps the focus", await a.page.evaluate(() => { const e = document.activeElement; return e.tagName === "TEXTAREA" && e.value === ""; }));
  check("the other person sees it without doing anything", await has(b, tag)); await a.page.waitForTimeout(1200);
  check("it is shown as sent, once", await count(a, ".waits") === 0 && await a.page.locator(".words", { hasText: tag }).count() === 1);

  /* Reading further up is not disturbed. */
  await b.page.evaluate(() => { document.querySelector(".chat-log").scrollTop = -400; }); await b.page.waitForTimeout(200);
  const top = () => b.page.evaluate(() => document.querySelectorAll(".words")[3].getBoundingClientRect().top), y = await top();
  await send(a, `Second line ${tag}\nhttps://maps.example.com/tam-chuc`); await b.page.waitForSelector(".talk-down b", { timeout: 14000 });
  check("the text stays in place while I read further up", Math.abs(await top() - y) < 2, `${y} ${await top()}`); await b.shot("further-up");
  await b.page.click(".talk-down"); await b.page.waitForTimeout(800); check("one tap goes to the newest", await b.page.evaluate(() => Math.abs(document.querySelector(".chat-log").scrollTop) < 2));

  /* Without signal. */
  await a.ctx.setOffline(true); await send(a, `No signal one ${tag}`); await send(a, `No signal two ${tag}`); await a.page.waitForTimeout(800); await a.shot("offline");
  check("without signal it waits and says so", /signal/.test(await a.page.locator(".waits").last().innerText())); check("the other person has not got it", await b.page.locator(".words", { hasText: "No signal" }).count() === 0);
  await a.ctx.setOffline(false); await a.page.reload(); check("they go after opening the app again", await has(b, `two ${tag}`)); await a.page.waitForTimeout(1500);
  const order = await b.page.locator(".words", { hasText: "No signal" }).allInnerTexts(); check("in the order they were written, once each", order.length === 2 && order[0].includes("one") && order[1].includes("two"), order.join("|"));
  check("nothing waits any more", await count(a, ".waits, .failed") === 0); await b.shot("small");

  /* Unread on other screens, gone after opening. */
  await b.open("/"); await send(a, `Come down ${tag}`); await a.page.waitForTimeout(1200); await b.page.reload(); await b.page.waitForTimeout(900);
  check("Today counts it", (await row.locator(".badge").innerText()).startsWith("1")); check("the tab has a mark", await count(b, ".tab-dot") === 1);
  await row.click(); await b.page.waitForSelector(".talk-new"); await b.page.waitForTimeout(700); await b.shot("new"); await b.page.click('[aria-label="Back"]'); await b.page.waitForTimeout(700);
  check("after opening the chat the number is gone", await row.locator(".badge").count() === 0);

  /* Options of a message. */
  await a.page.locator(".mine .words", { hasText: "maps.example" }).last().click(); await a.page.waitForSelector("dialog[open]"); await a.page.waitForTimeout(400); await a.shot("options");
  check("an address can be opened from the message", await count(a, 'dialog[open] a[href="https://maps.example.com/tam-chuc"]') === 1);
  await b.open(ROOM); const gone = await count(b, ".words.gone"); await a.page.click("dialog[open] .act.danger"); await a.page.click("text=Delete it for everybody");
  check("a deleted message goes from the other phone", await has(b, "maps.example", "detached")); check("only its place stays", await count(b, ".words.gone") === gone + 1);
  await b.page.locator(".words", { hasText: `Come down ${tag}` }).click(); await b.page.waitForTimeout(300); check("others cannot delete it", await count(b, "dialog[open] .act.danger") === 0);
  await b.page.click("text=This is not okay"); await b.page.waitForTimeout(200); await b.shot("report"); await b.page.click("dialog[open] >> text=Show it to the OC"); await b.page.waitForSelector("dialog[open]", { state: "detached" });

  await oc.open("/oc/help"); await oc.shot("oc-list"); await oc.page.locator('main a[href*="/oc/help/"]', { hasText: `Come down ${tag}` }).first().click(); await oc.page.waitForTimeout(700); await oc.shot("oc");
  const seen = await oc.page.innerText("main"); check("the OC sees that message", seen.includes(`Come down ${tag}`)); check("and no other", !seen.includes("No signal"));
  await oc.page.click("text=Remove it from the chat"); await oc.page.waitForTimeout(300); await oc.page.locator("dialog[open] .btn", { hasText: "Remove" }).click(); check("the OC can remove it", await has(a, `Come down ${tag}`, "detached"));

  await b.page.click('[aria-label="About this chat"]'); await b.page.click('[role="switch"]'); await b.page.waitForTimeout(500); await b.shot("about"); await b.page.reload(); await b.page.waitForTimeout(900);
  check("notices stay off", (await b.page.innerText(".chat-name")).includes("notices off"));
  await c.open(ROOM); check("somebody without this room cannot open it", (await c.page.innerText("main")).includes("not in this group"));
  await a.page.fill(box, "A draft"); await a.open("/"); await a.open(ROOM); check("a draft is kept", await a.page.inputValue(box) === "A draft");
  await a.ctx.setOffline(true); await send(a, "Never sent"); await a.page.waitForTimeout(500); await a.page.locator(".waits .words").last().click(); await a.page.click("text=Take it back"); await a.page.waitForTimeout(200);
  check("a waiting message can be taken back", await a.page.locator(".words", { hasText: "Never sent" }).count() === 0); await a.ctx.setOffline(false);
  await a.page.fill(box, "Draft before leaving"); await a.open("/guide"); await a.page.click("text=Sign out"); await a.page.click("dialog[open] .btn.danger"); await a.page.waitForTimeout(1200);
  const left = await a.page.evaluate(() => Object.keys(localStorage).filter((k) => /chat|draft/.test(k))); check("nothing of the chat stays after signing out", left.length === 0, left.join());
} catch (e) { check("the whole flow runs", false, e.message.slice(0, 400)); await a.shot("stop-a"); await b.shot("stop-b"); await oc.shot("stop-oc"); }
await browser.close();
process.exitCode = failed ? 1 : 0;
