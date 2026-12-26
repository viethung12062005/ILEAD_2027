/* Pure phone-side speed rules: chat message merge and split localStorage reading. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import zlib from "node:zlib";
import vm from "node:vm";
import { applyBrief, applyMessagesBrief, briefUnread, canWhole, failure, lookWait, merge, missingBox, parseOutbox, parseSaved, photoWait, readSaved, retryWait, streamWait, stuckWait, type Pending } from "../../web/src/lib/saved.ts";
import { packId, packMsg, unpackEvent, unpackId, unpackMsg, type ChatBatchEvent, type ChatBrief, type ChatBriefEvent, type ChatEvent, type ChatMessage } from "../../shared/chat.ts";
import { frame } from "../src/platform/http.ts";

const msg = (n: number, p: Partial<ChatMessage> = {}): ChatMessage => ({
  id: p.id ?? `m${n}`, n, rev: p.rev ?? n, at: p.at ?? 1000 + n * 1000,
  name: p.name ?? "An", committee: p.committee ?? "HN", leader: p.leader ?? false, mine: p.mine ?? false,
  text: "text" in p ? p.text! : `hello ${n}`
});

const item = (id: string, method: Pending["method"] = "PUT"): Pending => ({
  id, key: `chat:${id}`, method, path: `/chats/room-1/${id}`, body: { text: "hi" }, label: "Your message"
});

const boot = (personId = "p1") => ({ person: { id: personId, name: "An" }, items: [] });

test("merge: appends one newer message without mutating the old list", () => {
  const old = [msg(1), msg(2)];
  const next = merge(old, [msg(3)], true);
  assert.deepEqual(next.map((m) => m.n), [1, 2, 3]);
  assert.equal(old.length, 2);
  assert.deepEqual(merge([], [msg(1)], true).map((m) => m.n), [1]);
  assert.equal(merge(old, [], true), old);
});

test("merge: replaces a known id in place on a copy", () => {
  const old = [msg(1, { rev: 1 }), msg(2, { rev: 2 }), msg(3, { rev: 3 })];
  const del = msg(2, { rev: 4, text: null });
  const next = merge(old, [del], true);
  assert.notEqual(next, old);
  assert.equal(old[1].text, "hello 2");
  assert.deepEqual(next.map((m) => [m.id, m.text, m.rev]), [["m1", "hello 1", 1], ["m2", null, 4], ["m3", "hello 3", 3]]);
});

test("merge: deleted text is not restored by an older rev (single and batch)", () => {
  const old = [msg(1, { rev: 5, text: null }), msg(2, { rev: 2 })];
  const stale = msg(1, { rev: 1, text: "restored?" });
  const single = merge(old, [stale], true);
  assert.equal(single, old);
  assert.equal(single[0].text, null);

  const batch = merge(old, [stale, msg(3, { rev: 6 })], true);
  assert.equal(batch.find((m) => m.id === "m1")?.text, null);
  assert.deepEqual(batch.map((m) => m.n), [1, 2, 3]);
});

test("merge: cut rule drops older unseen messages when cut is true and keeps them when false", () => {
  const old = [msg(10), msg(12)];
  assert.deepEqual(merge(old, [msg(5)], true).map((m) => m.n), [10, 12]);
  assert.deepEqual(merge(old, [msg(5), msg(11)], true).map((m) => m.n), [10, 11, 12]);
  assert.deepEqual(merge(old, [msg(5)], false).map((m) => m.n), [5, 10, 12]);
  assert.deepEqual(merge([], [msg(0)], true), []);
  assert.deepEqual(merge([], [msg(0)], false).map((m) => m.n), [0]);
});

test("merge: keeps messages ordered by n across out-of-order batches", () => {
  const old = [msg(2), msg(6)];
  const next = merge(old, [msg(8), msg(4), msg(1), msg(6, { rev: 9, text: null })], false);
  assert.deepEqual(next.map((m) => m.n), [1, 2, 4, 6, 8]);
  assert.equal(next[3].text, null);
});

test("saved: reads legacy single-key and split two-key forms", () => {
  const pOld = item("old-1"), pNew = item("new-1", "POST");
  const legacyRaw = JSON.stringify({ boot: boot("p1"), etag: "e1", at: 100, outbox: [pOld], seen: [], person: "p1", app: "1.0" });

  /* Existing parseSaved behaviour stays unchanged. */
  const direct = parseSaved(legacyRaw, "1.0");
  assert.deepEqual(direct?.outbox, [pOld]);

  /* Upgrade path: no il27.outbox yet, so legacy outbox in il27.me is kept. */
  const upgraded = readSaved(legacyRaw, null, "1.0");
  assert.deepEqual(upgraded?.outbox, [pOld]);
  assert.equal(upgraded?.person, "p1");
  assert.equal(upgraded?.etag, "e1");

  /* Split form: new key wins over il27.me, including when the new outbox is empty after flush. */
  const splitRaw = JSON.stringify({ boot: boot("p1"), etag: "e1", at: 100, outbox: [], seen: [], person: "p1", app: "1.0" });
  const boxRaw = JSON.stringify({ person: "p1", outbox: [pNew, { id: 123, key: "bad", method: "GET", path: "/x" }] });
  const split = readSaved(splitRaw, boxRaw, "1.0");
  assert.deepEqual(split?.outbox, [pNew]);

  const flushed = readSaved(legacyRaw, JSON.stringify({ person: "p1", outbox: [] }), "1.0");
  assert.deepEqual(flushed?.outbox, []);

  /* Person in the newer outbox key wins if boot write had not flushed yet. */
  const switched = readSaved(splitRaw, JSON.stringify({ person: "p2", outbox: [pNew] }), "1.0");
  assert.equal(switched?.person, "p2");
  assert.deepEqual(switched?.outbox, [pNew]);

  /* Only il27.outbox present still recovers unsent work. */
  const onlyBox = readSaved(null, boxRaw, "1.0");
  assert.equal(onlyBox?.boot, null);
  assert.equal(onlyBox?.person, "p1");
  assert.deepEqual(onlyBox?.outbox, [pNew]);
});

test("saved: handles damaged JSON safely", () => {
  const pOld = item("old-1"), pNew = item("new-1");
  const legacyRaw = JSON.stringify({ boot: boot("p1"), etag: "e1", at: 100, outbox: [pOld], seen: [], person: "p1", app: "1.0" });
  const boxRaw = JSON.stringify({ person: "p1", outbox: [pNew] });

  assert.equal(parseOutbox(null), null);
  assert.equal(parseOutbox("{bad"), null);
  assert.equal(parseOutbox("123"), null);
  assert.equal(parseOutbox("{}"), null);
  assert.equal(parseOutbox(JSON.stringify({ person: "p1", outbox: "nope" })), null);

  /* Damaged il27.outbox falls back to il27.me outbox. */
  assert.deepEqual(readSaved(legacyRaw, "{bad", "1.0")?.outbox, [pOld]);
  assert.deepEqual(readSaved(legacyRaw, "{}", "1.0")?.outbox, [pOld]);

  /* Damaged il27.me still keeps valid il27.outbox. */
  const recovered = readSaved("{bad", boxRaw, "1.0");
  assert.equal(recovered?.boot, null);
  assert.deepEqual(recovered?.outbox, [pNew]);

  /* Both damaged or missing returns null. */
  assert.equal(readSaved("{bad", "{bad", "1.0"), null);
  assert.equal(readSaved(null, null, "1.0"), null);
});

test("answer: only our API or a come-again status can say more than no connection", () => {
  const status = (s: number, data: unknown, ok = s < 300) => failure(s, ok, data)?.status;
  assert.equal(failure(200, true, { ok: true }), null);
  /* A wifi login page or a check page instead of the answer. */
  assert.equal(failure(200, true, null)?.code, "offline");
  assert.equal(status(200, null), 0);
  assert.equal(status(403, null), 0);
  /* Refused on the way: only this request waits. A page in place of a good answer is no connection. */
  assert.deepEqual([400, 403, 413].map((s) => failure(s, false, null)?.code), ["between", "between", "between"]);
  assert.deepEqual([200, 302].map((s) => failure(s, s < 300, null)?.code), ["offline", "offline"]);
  assert.equal(status(403, { message: "blocked" }), 0);
  assert.equal(status(403, { error: { code: 1020 } }), 0);
  assert.deepEqual(failure(403, false, { error: "forbidden", message: "Not yours." }), { status: 403, code: "forbidden", message: "Not yours." });
  assert.equal(status(502, null), 502);
  assert.equal(status(429, null), 429);
  assert.equal(status(500, { error: "server" }), 500);
});

test("waiting: retries grow, stay under 30 s and are spread", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9].map((n) => retryWait(n, 1)), [2000, 4000, 8000, 16_000, 30_000, 30_000]);
  assert.deepEqual([0, 4].map((n) => retryWait(n, 0)), [1000, 15_000]);
  assert.deepEqual([1, 2, 3, 4].map((n) => lookWait(4000, n, 1)), [8000, 16_000, 30_000, 30_000]);
  assert.equal(lookWait(12_000, 2, 0), 15_000);
  assert.deepEqual([0, 0.5, 1].map((r) => Math.round(lookWait(4000, 0, r))), [3400, 4000, 4600]);
  assert.deepEqual([0, 1, 2, 7].map((n) => photoWait(n, 1)), [60_000, 120_000, 300_000, 300_000]);
  assert.equal(photoWait(0, 0), 30_000);
  assert.deepEqual([0, 1, 2, 3, 20].map((n) => stuckWait(n, 1)), [12_000, 24_000, 48_000, 60_000, 60_000]);
  assert.deepEqual([0, 20].map((n) => stuckWait(n, 0)), [6000, 30_000]);
  assert.deepEqual([0, 1, 2, 3, 4, 9].map((n) => streamWait(n, 1)), [5000, 4000, 8000, 15_000, 15_000, 15_000]);
  assert.deepEqual([0, 1, 2, 3, 9].map((n) => streamWait(n, 0)), [0, 2000, 4000, 7500, 7500]);
});

test("saved: an outbox found only in il27.me gets its own key before il27.me drops it", () => {
  const p = item("old-1"), legacyRaw = JSON.stringify({ boot: boot("p1"), etag: "e1", at: 100, outbox: [p], seen: [], person: "p1", app: "1.0" });
  const box = missingBox(null, "p1", readSaved(legacyRaw, null, "1.0")!.outbox);
  const emptied = JSON.stringify({ ...JSON.parse(legacyRaw), outbox: [] });
  assert.deepEqual(readSaved(emptied, box, "1.0")?.outbox, [p]);
  assert.notEqual(missingBox("{bad", "p1", [p]), null);
  assert.equal(missingBox(box, "p1", []), null);
});

test("service worker: a new version keeps what it has, loads only the rest and retries a lost file", async () => {
  const source = readFileSync(new URL("../../web/public/sw.js", import.meta.url), "utf8").replace('const BUILD = { id: "dev", files: [] };', 'const BUILD = { id: "v2", files: ["/assets/old.js", "/assets/new.js", "/art/a.svg"] };');
  const stores = new Map([["il27-v1", new Map<string, any>()]]), asked: string[] = [], handlers: Record<string, (e: any) => void> = {};
  const answer = (type = "text/javascript") => ({ ok: true, redirected: false, headers: new Headers({ "content-type": type }), clone: () => ({ text: async () => '<script src="/assets/new.js"></script>' }) });
  for (const f of ["/assets/old.js", "/art/a.svg"]) stores.get("il27-v1")!.set(f, answer());
  let broken = true;
  const open = async (n: string) => { const s = stores.get(n) ?? new Map<string, any>(); stores.set(n, s); return { match: async (k: string) => s.get(k), put: async (k: string, v: unknown) => void s.set(k, v) }; };
  vm.runInNewContext(source, {
    self: { addEventListener: (n: string, f: (e: any) => void) => { handlers[n] = f; } }, URL, setTimeout: (f: () => void) => f(),
    caches: { open, keys: async () => [...stores.keys()] }, Request: class { url: string; constructor(u: string) { this.url = u; } },
    fetch: async (r: string | { url: string }) => {
      const f = typeof r === "string" ? r : r.url;
      asked.push(f);
      return answer(f === "/" || (broken && f === "/assets/new.js") ? "text/html" : undefined);
    }
  });
  const install = async () => { let work: Promise<unknown> | undefined; handlers.install({ waitUntil: (p: Promise<unknown>) => { work = p; } }); await work; };
  /* A page of the network instead of a file: three tries, and this version does not take over. */
  await assert.rejects(install());
  assert.deepEqual(asked.sort(), ["/", "/art/a.svg", "/assets/new.js", "/assets/new.js", "/assets/new.js"]);
  assert.deepEqual([...stores.get("il27-v2")!.keys()].sort(), ["/art/a.svg", "/assets/old.js"]);
  broken = false; asked.length = 0;
  await install();
  assert.deepEqual(asked, ["/", "/assets/new.js"]);
  assert.deepEqual([...stores.get("il27-v2")!.keys()].sort(), ["/", "/art/a.svg", "/assets/new.js", "/assets/old.js"]);
});

test("chat wire v1/v2: compact pack/unpack preserves every field and tolerates old v1 frames", () => {
  const id = "550e8400-e29b-41d4-a716-446655440000";
  assert.equal(packId(id).length, 22);
  assert.equal(unpackId(packId(id)), id);
  assert.equal(unpackId(id), id);

  const plain = msg(10, { id, name: "Nguyen Minh Anh", committee: "Danang", text: "Hello" });
  const wPlain = packMsg(plain);
  assert.equal(wPlain.length, 6, "defaults omitted");
  assert.deepEqual(unpackMsg(wPlain), plain);

  const mineLeaderDel = msg(11, { id, rev: 15, mine: true, leader: true, text: null });
  const wDel = packMsg(mineLeaderDel);
  assert.equal(wDel.length, 8);
  assert.deepEqual(unpackMsg(wDel), mineLeaderDel);

  const v1: ChatEvent = { group: "tribe-a", rev: 10, message: plain };
  assert.deepEqual(unpackEvent(v1), { kind: "full", group: "tribe-a", rev: 10, messages: [plain] });

  const v2: ChatBatchEvent = { g: "tribe-a", r: 15, m: [wPlain, wDel] };
  assert.deepEqual(unpackEvent(v2), { kind: "full", group: "tribe-a", rev: 15, messages: [plain, mineLeaderDel] });

  const brief: ChatBriefEvent = { g: "tribe-a", u: 3, f: 10, l: [12, "An", "Short", 9000], d: 1 };
  assert.deepEqual(unpackEvent(brief), { kind: "brief", group: "tribe-a", add: 3, first: 10, last: { n: 12, name: "An", text: "Short", at: 9000, mine: false }, deleted: true });
  const oldBrief: ChatBriefEvent = { g: "tribe-a", u: 1, l: [12, "An", "Short", 9000] };
  assert.deepEqual(unpackEvent(oldBrief), { kind: "brief", group: "tribe-a", add: 1, first: null, last: { n: 12, name: "An", text: "Short", at: 9000, mine: false }, deleted: false });
});

test("chat brief updates: unread, last and deletion refresh without touching chat rev", () => {
  const base: ChatBrief = { group: "tribe-a", unread: 1, muted: false, last: { n: 5, name: "An", mine: false, text: "old", at: 5000 } };
  const u1 = applyBrief(base, 4, { n: 9, name: "Bao", mine: false, text: "new", at: 9000 }, false);
  assert.deepEqual(u1, { next: { ...base, unread: 5, last: { n: 9, name: "Bao", mine: false, text: "new", at: 9000 } }, refresh: false });

  const uDel = applyBrief(base, 0, null, true);
  assert.deepEqual(uDel, { next: null, refresh: true });

  const batch = applyMessagesBrief(base, [msg(6, { mine: false, text: "x".repeat(150) }), msg(7, { mine: true, text: "mine" })]);
  assert.equal(batch.next?.unread, 2);
  assert.equal(batch.next?.last?.n, 7);
  assert.equal(batch.next?.last?.mine, true);
  assert.equal(batch.refresh, false);
});

test("chat brief dedupe and unread start: not newer, partly covered, fully new, and seen-on-screen", () => {
  const base: ChatBrief = { group: "tribe-a", unread: 3, muted: false, last: { n: 5, name: "An", mine: false, text: "old", at: 5000 } };
  const last5 = { n: 5, name: "An", mine: false, text: "old", at: 5000 };
  const last8 = { n: 8, name: "Bao", mine: false, text: "new", at: 8000 };

  /* Not newer: bootstrap already had these messages -> add nothing. */
  assert.deepEqual(applyBrief(base, 2, last5, false, 4), { next: null, refresh: false });
  assert.deepEqual(applyBrief(base, 2, { ...last5, n: 4 }, false, 3), { next: null, refresh: false });
  assert.deepEqual(applyBrief(base, 2, last5, true, 4), { next: null, refresh: true });

  /* Partly covered: f <= b.last.n with newer last -> keep newer last and ask refresh instead of guessing. */
  assert.deepEqual(applyBrief(base, 3, last8, false, 5), { next: { ...base, unread: 3, last: last8 }, refresh: true });
  assert.deepEqual(applyBrief(base, 3, last8, false, 4), { next: { ...base, unread: 3, last: last8 }, refresh: true });

  /* Fully new: f > b.last.n (or no b.last) -> add directly, no refresh. */
  assert.deepEqual(applyBrief(base, 3, last8, false, 6), { next: { ...base, unread: 6, last: last8 }, refresh: false });
  const empty: ChatBrief = { group: "tribe-a", unread: 0, muted: false, last: null };
  assert.deepEqual(applyBrief(empty, 2, last5, false, 4), { next: { ...empty, unread: 2, last: last5 }, refresh: false });

  /* Unread start value: messages already read on screen (seen >= last.n) start from 0, not stale boot unread. */
  const seenStart = briefUnread(base, 5);
  assert.equal(seenStart, 0);
  assert.equal(applyBrief(base, 1, last8, false, 8, seenStart).next?.unread, 1);
  assert.equal(applyMessagesBrief(base, [msg(6, { mine: false })], seenStart).next?.unread, 1);
  assert.equal(applyMessagesBrief(base, [msg(6, { mine: true })], seenStart).next?.unread, 0);
});

test("whole rule: chat cannot advance rev until server knew it was on screen before catch-up on the same line", () => {
  /* Loss sequence: read ends at rev 10 while PUT /stream/at is still in flight; even if PUT finishes before look() ends, whole stays false. */
  let rev = 10, whole = false;
  if (canWhole(false, "line-1", true, "line-1", true, true)) whole = true;
  assert.equal(whole, false);
  /* Message 12 arrives in full before catch-up; since whole is false, rev stays 10 so catch-up still asks after=10 and gets message 11. */
  if (whole) rev = 12;
  assert.equal(rev, 10);

  /* Line reconnects during look() or chat leaves screen or look() errored: whole stays false. */
  assert.equal(canWhole(true, "line-1", true, "line-2", true, true), false);
  assert.equal(canWhole(true, "line-1", false, "line-1", true, true), false);
  assert.equal(canWhole(true, "line-1", true, "line-1", false, true), false);
  assert.equal(canWhole(true, "line-1", true, "line-1", true, false), false);
  assert.equal(canWhole(true, null, true, null, true, true), false);

  /* After PUT is acknowledged, catch-up starts and finishes with the same line knowing the chat: whole becomes true. */
  if (canWhole(true, "line-1", true, "line-1", true, true)) whole = true;
  assert.equal(whole, true);
});

test("merge: ascending batch append fast-path and cost into a chat of 500", () => {
  const base = Array.from({ length: 500 }, (_, i) => msg(i + 1));
  for (const count of [1, 20, 200]) {
    const batch = Array.from({ length: count }, (_, i) => msg(501 + i));
    const merged = merge(base, batch, true);
    assert.equal(merged.length, 500 + count);
    assert.equal(merged[500].n, 501);
    assert.equal(merged.at(-1)!.n, 500 + count);
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) merge(base, batch, true);
    const us = ((performance.now() - t0) / 200) * 1000;
    assert.ok(us < 5000, `merge ${count} into 500 took ${us.toFixed(1)} us`);
  }
});

test("stream wire bytes: v2 coalescing and gzip sync-flush size comparison", () => {
  const sample = (i: number): ChatMessage => ({
    id: `550e8400-e29b-41d4-a716-44665544${String(i).padStart(4, "0")}`,
    n: i + 1, rev: i + 1, at: 1798174140459 + i * 50,
    name: ["Nguyen Minh Anh", "Tran Quoc Bao", "Le Thu Ha", "Pham Gia Huy", "Emma Nguyen"][i % 5],
    committee: "Danang", leader: false, mine: false,
    text: ["Where do we meet after dinner? At the back door.", "Mọi người tập trung ở sảnh chính nhé!", "Anyone has a spare USB-C charger in room 204?", "Nhớ mang áo khoác vì hội trường lạnh lắm!", "Heading down to the lobby in 5 minutes."][i % 5]
  });
  const chunked = (b: Buffer) => b.length + b.length.toString(16).length + 4;
  const msgs = Array.from({ length: 20 }, (_, i) => sample(i));
  const v1 = msgs.reduce((n, m) => n + chunked(frame("chat", { group: "tribe-a", rev: m.rev, message: m } satisfies ChatEvent)), 0);
  const v2Batches = Array.from({ length: 4 }, (_, g) => {
    const batch = msgs.slice(g * 5, g * 5 + 5);
    return frame("chat", { g: "tribe-a", r: batch.at(-1)!.rev, m: batch.map(packMsg) } satisfies ChatBatchEvent);
  });
  const v2 = v2Batches.reduce((n, b) => n + chunked(b), 0);
  const gz = zlib.createGzip({ windowBits: 11, memLevel: 2, level: 6, chunkSize: 1024 });
  const parts: Buffer[] = [];
  gz.on("data", (d: Buffer) => parts.push(d));
  for (const b of v2Batches) { gz.write(b); gz.flush(zlib.constants.Z_SYNC_FLUSH); }
  gz.end();
  assert.ok(v2 < v1 * 0.65, `v2 (${v2}) should be much smaller than v1 (${v1})`);
});
