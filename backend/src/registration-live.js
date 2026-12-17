/* One definition of a "live" registration: one that holds its ID number, its group seat and its place in line.
   REJECTED, CANCELLED and EXPIRED rows are not live, so the same ID can register again. */
export const LIVE_STATUSES = ["IN_REVIEW", "AWAITING_PAYMENT", "PAID"];

/* SQL predicate for a table alias (or none), for example liveSql("o") gives "o.status IN ('IN_REVIEW','AWAITING_PAYMENT','PAID')". */
export const liveSql = (alias = "") => `${alias ? alias + "." : ""}status IN (${LIVE_STATUSES.map((s) => `'${s}'`).join(",")})`;

/* Money the OC has received for a registration: it was paid (paid_at is set) and has not been dropped by an expiry. A CANCELLED registration
   that was paid stays in "collected" until its refund row is done; the refund row (kind refund, direction out) is what reduces the net.
   Phase 3 financeTotals() builds on this predicate; it is the single definition. */
export const COLLECTED_SQL = (alias = "") => { const a = alias ? alias + "." : ""; return `${a}status IN ('PAID','CANCELLED') AND ${a}paid_at IS NOT NULL`; };
