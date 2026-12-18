import { test } from "node:test";
import assert from "node:assert/strict";
import { crc16, bankBin, BANK_BINS, vietQrPayload, qrGif, qrMemo, vietqrConfig, MEMO_MAX } from "../src/vietqr.js";
import { memberContents } from "../src/group-payments.js";
import { buildTransferContent, normalizeContent, contentMatches } from "../src/transfer.js";
import { SITE } from "../src/catalog.js";

/* All account numbers here are fake. */

test("CRC-16/CCITT-FALSE check value", () => {
  assert.equal(crc16("123456789"), "29B1");
  assert.equal(crc16(""), "FFFF");
});

test("a known payload: tags, lengths, amount, memo and a valid CRC", () => {
  const p = vietQrPayload({ bankId: "TCB", accountNo: "0000000000", amount: 2900000, memo: "ILEAD 2027 Early Bird Nguyen Van A Hanoi OCP" });
  assert.equal(p, "00020101021238540010A00000072701240006970407011000000000000208QRIBFTTA5303704540729000005802VN62480844ILEAD 2027 Early Bird Nguyen Van A Hanoi OCP63040CD2");
  assert.equal(p.slice(-4), crc16(p.slice(0, -4)));
  assert.ok(p.startsWith("000201" + "010212" + "38"));
  assert.ok(p.includes("5303704") && p.includes("5802VN") && p.includes("0010A000000727") && p.includes("QRIBFTTA"));
});

test("payload refuses what cannot be a transfer", () => {
  const ok = { bankId: "TCB", accountNo: "0000000000", amount: 1000, memo: "X" };
  assert.ok(vietQrPayload(ok));
  assert.equal(vietQrPayload({ ...ok, bankId: "NOPE" }), null);
  assert.equal(vietQrPayload({ ...ok, accountNo: "" }), null);
  assert.equal(vietQrPayload({ ...ok, amount: 0 }), null);
  assert.equal(vietQrPayload({ ...ok, amount: 12.5 }), null);
});

test("bank BIN lookup", () => {
  const want = { TCB: "970407", VCB: "970436", ACB: "970416", MB: "970422", BIDV: "970418", CTG: "970415", TPB: "970423", OCB: "970448", STB: "970403" };
  for (const [k, v] of Object.entries(want)) assert.equal(bankBin(k), v, k);
  assert.equal(bankBin("tcb"), "970407");
  assert.equal(bankBin("970407"), "970407");
  assert.equal(bankBin("unknown"), null);
  assert.ok(Object.keys(BANK_BINS).length >= 9);
});

test("config: BANK_ID, then BANK_CODE, then the site config; account from BANK_ACCOUNT_NO", () => {
  assert.deepEqual(vietqrConfig({ BANK_ID: "VCB", BANK_ACCOUNT_NO: "1111 2222", BANK_ACCOUNT_NAME: "X" }, { bankCode: "TCB" }), { bankId: "VCB", bin: "970436", accountNo: "11112222", accountName: "X" });
  assert.equal(vietqrConfig({ BANK_CODE: "ACB" }, { bankCode: "TCB" }).bin, "970416");
  assert.equal(vietqrConfig({}, { bankCode: "TCB" }).bin, "970407");
  assert.equal(vietqrConfig({}, {}).bin, null);
  assert.equal(vietqrConfig({}, { bankCode: "TCB" }).accountNo, "");
});

test("qrMemo: ASCII, at most 50 characters, deterministic head cut, code kept after a collision suffix", () => {
  assert.equal(MEMO_MAX, 50);
  assert.equal(qrMemo("ILEAD 2027 Early Bird Nguyễn Văn Đạt Hà Nội"), "ILEAD 2027 Early Bird Nguyen Van Dat Ha Noi");
  const long = "ILEAD 2027 Full Delegate North Nguyen Van Anh Tuan Hanoi OCP";
  const cut = qrMemo(long);
  assert.ok(cut.length <= 50 && /^[\x20-\x7e]+$/.test(cut));
  assert.equal(cut, qrMemo(long));
  assert.ok(contentMatches(normalizeContent(cut), normalizeContent(long)), "the cut memo still matches by the prefix rule");
  const withCode = qrMemo(`${long} ILD23456789`, 50, "ILD23456789");
  assert.ok(withCode.length <= 50 && withCode.endsWith(" ILD23456789"));
  assert.equal(qrMemo(""), "");
});

test("the QR image is a GIF and no network is needed", () => {
  const g = qrGif(vietQrPayload({ bankId: "TCB", accountNo: "0000000000", amount: 1000, memo: "ILEAD 2027 Test" }));
  assert.equal(g.subarray(0, 6).toString("latin1"), "GIF87a");
});

/* The exact transfer content (and so the exact QR memo) per package and kind, as built from the fee policy formats. */
const pkgOf = (id) => SITE.packages.find((p) => p.id === id);
const mk = (id, kind, extra = {}, earlyTag) => buildTransferContent({ pkg: pkgOf(id), earlyTag, name: "Nguyen Van A", lc: "Hanoi", fn: "OCP", nation: "Laos", ...extra }, kind);

test("memo per package and kind (the OC convention, prefix ILEAD 2027)", () => {
  const rows = [
    ["early", "vn", "ILEAD 2027 Early Bird Nguyen Van A Hanoi OCP"],
    ["group3", "vn", "ILEAD 2027 Combo 3 Nguyen Van A Hanoi OCP"],
    ["ocip", "vn", "ILEAD 2027 OCIP Nguyen Van A Hanoi OCP"],
    ["full", "vn", "ILEAD 2027 Full Delegate North Nguyen Van A Hanoi OCP"],
    ["full-south", "vn", "ILEAD 2027 Full Delegate South Nguyen Van A Hanoi OCP"],
    ["half", "vn", "ILEAD 2027 Half Delegate North Nguyen Van A Hanoi OCP"],
    ["half-south", "vn", "ILEAD 2027 Half Delegate South Nguyen Van A Hanoi OCP"],
    ["idg", "vn", "ILEAD 2027 Standard IDG Nguyen Van A Laos"],
    ["full", "late", "ILEAD 2027 Late Full Delegate North Nguyen Van A Hanoi OCP"],
    ["full", "refund", "ILEAD 2027 Full Delegate North Refund Nguyen Van A Hanoi OCP"],
    ["idg", "refund", "ILEAD 2027 Standard IDG Refund Nguyen Van A Laos Hanoi"]
  ];
  for (const [id, kind, want] of rows) {
    const r = mk(id, kind);
    assert.ok(r, `${id} ${kind}`);
    assert.equal(r.content, want, `${id} ${kind}`);
    const memo = qrMemo(r.content);
    assert.ok(memo.length <= 50 && /^[\x20-\x7e]+$/.test(memo), memo);
    assert.ok(contentMatches(normalizeContent(memo), r.keys[0]) || memo.length < 24, `${id} ${kind} prefix rule`);
  }
  assert.equal(mk("idg", "vn", {}, "DISC25").content, "ILEAD 2027 DISC25 Nguyen Van A Laos");
  /* the QR memo and amount of an IDG standard registration and of an Early Bird registration sit inside the payload */
  for (const [content, amount] of [[mk("idg", "vn").content, 7000000], [mk("idg", "vn", {}, "DISC25").content, 5250000]]) {
    const p = vietQrPayload({ bankId: "TCB", accountNo: "0000000000", amount, memo: content });
    assert.ok(p.includes(`54${String(String(amount).length).padStart(2, "0")}${amount}`) && p.includes(qrMemo(content)), content);
    assert.equal(p.slice(-4), crc16(p.slice(0, -4)));
  }
  assert.equal(mk("idg", "vn", {}, "DISC15").content, "ILEAD 2027 DISC15 Nguyen Van A Laos");
});

test("VAT stays in transfer content and shortened QR memo", () => {
  const transfer = mk("full", "vn", { vatInvoice: true });
  assert.equal(transfer.content, "ILEAD 2027 Full Delegate North Nguyen Van A Hanoi OCP VAT");
  const memo = qrMemo(`${transfer.content} ILD23456789`, 50, "ILD23456789");
  assert.ok(memo.length <= 50 && memo.includes(" VAT") && memo.endsWith(" ILD23456789"));
  assert.ok(contentMatches(normalizeContent(qrMemo(transfer.content)), transfer.keys[0]));
});

test("Combo 3 VAT follows each member or registration answer", () => {
  const pkg = pkgOf("group3");
  const lead = mk("group3", "vn", { vatInvoice: "Yes" });
  const group = memberContents({ pkg, code: "ILD23456789", lead, vatInvoice: "Yes", max: 50, taken: new Set(), members: [
    { full_name: "Member Two", entity: "Hanoi", vat_invoice: "No" },
    { full_name: "Member Three", entity: "Hanoi" }
  ] });
  assert.ok(group.contents[0].endsWith(" VAT"));
  assert.ok(!group.contents[1].endsWith(" VAT"));
  assert.ok(group.contents[2].endsWith(" VAT"));
});
