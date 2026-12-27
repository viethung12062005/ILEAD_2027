/* Cards for two of three invented delegates. The full@ account has none, so the first use of the screen can be seen. */
import type { Q } from "../src/platform/db.ts";
import { ROLES, TOPICS } from "../../shared/cards.ts";

export const seedCards = (q: Q, now: Date) =>
  q.query(`INSERT INTO cards (participant_id, role, seeks, helps, at)
    SELECT id, ($1::text[])[1 + h % $2], ARRAY[($3::text[])[1 + h % $4], ($3::text[])[1 + (h + 5) % $4]], ARRAY[($3::text[])[1 + (h / 7) % $4], ($3::text[])[1 + (h / 7 + 3) % $4]], $5
    FROM (SELECT id, abs(hashtext(email)) / 3 AS h FROM participants WHERE kind <> 'oc' AND state <> 'WITHDRAWN' AND email <> 'full@example.com' AND abs(hashtext(email)) % 3 > 0) p
    ON CONFLICT DO NOTHING`, [Object.keys(ROLES), Object.keys(ROLES).length, Object.keys(TOPICS), Object.keys(TOPICS).length, now]);
