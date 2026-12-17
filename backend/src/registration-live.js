/* One definition of a "live" registration: one that holds its ID number, its group seat and its place in line.
   REJECTED, CANCELLED and EXPIRED rows are not live, so the same ID can register again. */
export const LIVE_STATUSES = ["IN_REVIEW", "AWAITING_PAYMENT", "PAID"];

/* SQL predicate for a table alias (or none), for example liveSql("o") gives "o.status IN ('IN_REVIEW','AWAITING_PAYMENT','PAID')". */
export const liveSql = (alias = "") => `${alias ? alias + "." : ""}status IN (${LIVE_STATUSES.map((s) => `'${s}'`).join(",")})`;
