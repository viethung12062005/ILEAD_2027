/* VietQR payload for a transfer at the merch desk. A port of backend/src/vietqr.js; backend/test keeps the two identical. */
const BANK_BINS: Record<string, string> = {
  VCB: "970436", VIETCOMBANK: "970436", TCB: "970407", TECHCOMBANK: "970407", MB: "970422", MBBANK: "970422",
  ACB: "970416", BIDV: "970418", CTG: "970415", VIETINBANK: "970415", VPB: "970432", VPBANK: "970432",
  TPB: "970423", TPBANK: "970423", STB: "970403", SACOMBANK: "970403", AGRIBANK: "970405", VBA: "970405",
  HDB: "970437", HDBANK: "970437", OCB: "970448", SHB: "970443", MSB: "970426", VIB: "970441", SEAB: "970440", SEABANK: "970440"
};

const tlv = (id: string, value: string) => `${id}${String(value.length).padStart(2, "0")}${value}`;

function crc16(text: string): string {
  let crc = 0xffff;
  for (const b of Buffer.from(text, "utf8")) {
    crc ^= b << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/* memo must already be short ASCII (ours is). Null when bank, account or amount cannot be used. */
export function vietQrPayload({ bankId, accountNo, amount, memo }: { bankId: string; accountNo: string; amount: number; memo: string }): string | null {
  const v = bankId.trim();
  const bin = /^\d{6}$/.test(v) ? v : BANK_BINS[v.toUpperCase().replace(/[^A-Z]/g, "")];
  const account = accountNo.replace(/\s+/g, "");
  if (!bin || !/^[0-9A-Za-z]{4,19}$/.test(account) || !Number.isSafeInteger(amount) || amount <= 0) return null;
  const merchant = tlv("00", "A000000727") + tlv("01", tlv("00", bin) + tlv("01", account)) + tlv("02", "QRIBFTTA");
  const body = tlv("00", "01") + tlv("01", "12") + tlv("38", merchant) + tlv("53", "704") + tlv("54", String(amount)) + tlv("58", "VN") + (memo ? tlv("62", tlv("08", memo)) : "") + "6304";
  return body + crc16(body);
}
