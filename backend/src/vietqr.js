/* VietQR (NAPAS 247, EMVCo merchant-presented) payload and a QR image, for the payment e-mail.
   Nothing here talks to the network: the account, amount and transfer content stay inside our own process. */
import qrcode from "qrcode-generator";

/* Bank identification numbers (BIN) of the banks an OC is likely to use. A numeric bank id is taken as the BIN itself. */
export const BANK_BINS = {
  VCB: "970436", VIETCOMBANK: "970436", TCB: "970407", TECHCOMBANK: "970407", MB: "970422", MBBANK: "970422",
  ACB: "970416", BIDV: "970418", CTG: "970415", VIETINBANK: "970415", VPB: "970432", VPBANK: "970432",
  TPB: "970423", TPBANK: "970423", STB: "970403", SACOMBANK: "970403", AGRIBANK: "970405", VBA: "970405",
  HDB: "970437", HDBANK: "970437", OCB: "970448", SHB: "970443", MSB: "970426", VIB: "970441", SEAB: "970440", SEABANK: "970440"
};

export const MEMO_MAX = 50;

/* Bank, account and holder for the QR. Names already deployed: BANK_ID (then BANK_CODE, then the site config bankCode),
   BANK_ACCOUNT_NO, BANK_ACCOUNT_NAME. Nothing is invented: a missing value stays empty and the caller sends the mail without a QR. */
export function vietqrConfig(env = {}, site = {}) {
  const bankId = String(env.BANK_ID || env.BANK_CODE || site.bankCode || "").trim();
  return { bankId, bin: bankBin(bankId), accountNo: String(env.BANK_ACCOUNT_NO || "").replace(/\s+/g, ""), accountName: String(env.BANK_ACCOUNT_NAME || "").trim() };
}

/* Transfer memo for the QR: ASCII only (accents dropped, d-bar becomes d), letters, digits and single spaces, at most `max` characters.
   Cutting is deterministic: the head is kept, so the normalized memo is a prefix of the registration's match key (contentMatches prefix rule).
   When the content ends with the registration code (added to tell two equal contents apart) the code is kept and the middle is cut instead. */
export function qrMemo(content, max = MEMO_MAX, code = "") {
  const ascii = String(content ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\u0111/g, "d").replace(/\u0110/g, "D")
    .replace(/[^A-Za-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
  if (ascii.length <= max) return ascii;
  const c = String(code || "");
  const hasCode = c && ascii.endsWith(` ${c}`);
  const beforeCode = hasCode ? ascii.slice(0, -(c.length + 1)) : ascii;
  if (beforeCode.endsWith(" VAT")) {
    const suffix = ` VAT${hasCode ? ` ${c}` : ""}`;
    if (suffix.length < max) return `${beforeCode.slice(0, max - suffix.length).trim()}${suffix}`;
  }
  if (c && ascii.endsWith(` ${c}`) && c.length + 2 < max) return `${ascii.slice(0, max - c.length - 1).trim()} ${c}`;
  return ascii.slice(0, max).trim();
}

/* International delegates pay the LC Host account, not the domestic one. There is no fallback: a missing account stays empty. */
export function idgBankConfig(env = {}) {
  const bankId = String(env.IDG_BANK_NAME || "").trim();
  return { bankId, bin: bankBin(bankId), accountNo: String(env.IDG_BANK_ACCOUNT_NO || "").replace(/\s+/g, ""), accountName: String(env.IDG_BANK_BENEFICIARY || "").trim(), swift: String(env.IDG_BANK_SWIFT || "").trim(), address: String(env.IDG_BANK_ADDRESS || "").trim() };
}

export function bankBin(bankId) {
  const v = String(bankId ?? "").trim();
  if (/^\d{6}$/.test(v)) return v;
  return BANK_BINS[v.toUpperCase().replace(/[^A-Z]/g, "")] || null;
}

const tlv = (id, value) => `${id}${String(value.length).padStart(2, "0")}${value}`;

/* CRC-16/CCITT-FALSE over the whole payload including the "6304" tag. */
export function crc16(text) {
  let crc = 0xffff;
  for (const b of Buffer.from(text, "utf8")) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/* Returns the payload text, or null when the BIN, account or amount cannot be used (the caller then sends the mail without a QR). */
export function vietQrPayload({ bankId, accountNo, amount, memo }) {
  const bin = bankBin(bankId);
  const account = String(accountNo ?? "").replace(/\s+/g, "");
  const money = Number(amount);
  const note = qrMemo(memo);
  if (!bin || !/^[0-9A-Za-z]{4,19}$/.test(account) || !Number.isSafeInteger(money) || money <= 0) return null;
  const consumer = tlv("00", bin) + tlv("01", account);
  const merchant = tlv("00", "A000000727") + tlv("01", consumer) + tlv("02", "QRIBFTTA");
  const body = tlv("00", "01") + tlv("01", "12") + tlv("38", merchant) + tlv("53", "704") + tlv("54", String(money)) + tlv("58", "VN") + (note ? tlv("62", tlv("08", note)) : "") + "6304";
  return body + crc16(body);
}

/* GIF bytes of the QR (every mail client shows GIF, no PNG encoder needed). */
export function qrGif(payload, cell = 6) {
  const q = qrcode(0, "M");
  q.addData(payload);
  q.make();
  return Buffer.from(q.createDataURL(cell, 4).split(",")[1], "base64");
}
