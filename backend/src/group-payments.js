/* Combo 3 money: one registration, three members, each paying their own share (table registration_member_payments). A registration without rows
   here (a single, an IDG or an old one-per-person group) is handled as before. */
import { ms } from "./db.js";
import { qrMemo } from "./vietqr.js";
import { buildTransferContent, normalizeContent } from "./transfer.js";

/* Equal whole-VND shares of the registration amount; what does not divide goes to member 1. A group discount is split the same way. */
export function splitShares(total, n = 3) {
  const each = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => each + (i === 0 ? total - each * n : 0));
}

/* One transfer content per member. Two members must stay apart after the bank memo is cut, and apart from the keys of other pending
   registrations: otherwise the registration code and member number go in front, where the cut cannot remove them. */
export function memberContents({ pkg, code, lead, members, vatInvoice, max, taken }) {
  const used = new Set([qrMemo(lead?.content || code, max, code)]);
  const keys = [...(lead?.keys || [])];
  const contents = [lead?.content || code];
  members.forEach((m, i) => {
    let tc = buildTransferContent({ pkg, name: m.full_name, lc: m.entity, fn: m.function || m.role, nation: m.nation, vatInvoice: m.vat_invoice ?? vatInvoice });
    if (!tc || used.has(qrMemo(tc.content, max, code)) || tc.keys.some((k) => taken.has(k) || keys.includes(k))) {
      const content = `${code} M${i + 2} ${tc?.content || ""}`.trim();
      tc = { content, keys: [normalizeContent(content)] };
    }
    used.add(qrMemo(tc.content, max, code));
    keys.push(...tc.keys);
    contents.push(tc.content);
  });
  return { contents, keys: [...new Set(keys)] };
}

export async function insertMemberPayments(q, code, total, contents, amounts = null) {
  const shares = Array.isArray(amounts) && amounts.length === contents.length ? amounts : splitShares(total, contents.length);
  for (const [i, amount] of shares.entries()) {
    await q.query("INSERT INTO registration_member_payments (registration_code, position, amount, transfer_content) VALUES ($1,$2,$3,$4)", [code, i + 1, amount, contents[i]]);
  }
}

/* The members of these registrations with their own name and e-mail, by registration code, in member order. */
export async function membersByCode(q, codes) {
  const out = new Map();
  if (!codes.length) return out;
  const rows = (await q.query(`SELECT p.registration_code AS code, p.position, p.amount, p.transfer_content, ${ms("p.confirmed_at")} AS confirmed_at, p.confirmed_by,
      p.result_mail_kind, ${ms("p.result_mail_sent_at")} AS result_mail_sent_at, ${ms("p.payment_mail_at")} AS payment_mail_at,
      ${ms("p.reminder_mail_at")} AS reminder_mail_at, ${ms("p.paid_mail_at")} AS paid_mail_at,
      o.name AS lead_name, o.email AS lead_email, m.email AS member_email, f.data_json
    FROM registration_member_payments p
    JOIN registrations o ON o.code = p.registration_code
    LEFT JOIN registration_members m ON m.registration_code = p.registration_code AND m.position = p.position
    LEFT JOIN registration_forms f ON f.registration_code = p.registration_code
    WHERE p.registration_code = ANY($1::text[]) ORDER BY p.registration_code, p.position`, [codes])).rows;
  for (const r of rows) {
    const form = r.position === 1 ? null : JSON.parse(r.data_json || "{}").members?.[r.position - 2];
    const member = {
      position: r.position, name: r.position === 1 ? r.lead_name : form?.full_name || "", email: r.position === 1 ? r.lead_email : r.member_email,
      amount: Number(r.amount), transferContent: r.transfer_content, paid: r.confirmed_at != null, paidAt: r.confirmed_at, confirmedBy: r.confirmed_by,
      resultMailKind: r.result_mail_kind, resultMailAt: r.result_mail_sent_at, paymentMailAt: r.payment_mail_at, reminderMailAt: r.reminder_mail_at,
      paidMailAt: r.paid_mail_at
    };
    if (!out.has(r.code)) out.set(r.code, []);
    out.get(r.code).push(member);
  }
  return out;
}
export const membersOf = async (q, code) => (await membersByCode(q, [code])).get(code) || [];
export const paidSum = (members) => members.reduce((n, m) => n + (m.paid ? m.amount : 0), 0);

/* A member's view of the group's public answer: their own name, share and paid state; never the total or another member. */
export function memberView(pub, m) {
  return {
    ...pub, name: m.name, email: m.email, items: pub.items.map((l) => ({ ...l, qty: 1 })), amount: m.amount, amountMinor: m.amount, chargeAmount: m.amount,
    ...(pub.transferContent == null ? {} : { transferContent: m.transferContent }),
    paidAt: m.paidAt, member: { position: m.position, paid: m.paid }
  };
}

/* VND already confirmed on group registrations that are not (yet) completely paid: it counts as collected, with no double count, because a
   completely paid registration has paid_at and is counted by its own amount. */
export const PARTIAL_PAID_SQL = (statuses) => `SELECT coalesce(sum(p.amount), 0) FROM registration_member_payments p JOIN registrations o ON o.code = p.registration_code
  WHERE p.confirmed_at IS NOT NULL AND o.paid_at IS NULL AND o.status IN (${statuses})`;
