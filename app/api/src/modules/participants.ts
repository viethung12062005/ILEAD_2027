/* Keeps one participant per attending person, from the view the website publishes (BR-01, BR-02, BR-04). */
import type { Db } from "../platform/db.ts";
import { newToken, type Auth } from "../platform/auth.ts";
import { bad, HttpError, route, uuid, type Route } from "../platform/http.ts";
import { audit } from "./oc.ts";
import type { PendingSyncDecision } from "../../../shared/types.ts";

export async function syncParticipants(db: Db): Promise<{ added: number; updated: number; withdrawn: number; pending: number }> {
  const out = { added: 0, updated: 0, withdrawn: 0, pending: 0 };
  await db.tx(async (q) => {
    await q.query("SELECT pg_advisory_xact_lock(hashtext('app:sync'))");
    /* Read the website source AFTER taking the lock so two concurrent syncs never race on stale snapshots. */
    const source = (await q.query(`SELECT * FROM ${db.source}.app_participant_source`)).rows;
    /* After a privacy erase the website data must not come back. */
    if ((await q.query("SELECT 1 FROM participants WHERE erased LIMIT 1")).rowCount) return;
    const own = new Map((await q.query("SELECT * FROM participants WHERE source_code IS NOT NULL")).rows.map((p) => [`${p.source_code}/${p.source_position}`, p]));
    for (const s of source.filter((x) => x.paid)) {
      const key = `${s.registration_code}/${s.position}`;
      const p = own.get(key);
      own.delete(key);
      const name = s.name || s.email;
      const kind = s.package_id === "idg" ? "idg" : s.package_id === "night" ? "night" : "delegate";
      const committee = s.committee || s.country || "";
      const v = [name, s.email, committee, s.country, kind, s.half_choice, s.diet];
      if (!p) {
        await q.query(`INSERT INTO participants (name,email,committee,country,kind,half,diet,source_code,source_position,pass_token,hello_token)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [...v, s.registration_code, s.position, newToken(), newToken()]);
        out.added++;
        continue;
      }
      /* Never overwrite a manual withdrawal. */
      if (p.manual_withdrawal) continue;
      /* What the OC corrected by hand stays. */
      ["name", "email", "committee", "country", "kind", "half", "diet"].forEach((f, i) => { if (p.edited.includes(f)) v[i] = p[f]; });
      /* When e-mail or name changes for a position, do not guess: store a pending decision for OC (duty: people). */
      if (p.email.toLowerCase() !== String(s.email).toLowerCase() || p.name !== name) {
        await q.query(
          `INSERT INTO pending_sync_decisions
             (participant_id, source_code, source_position, old_name, old_email, new_name, new_email, new_committee, new_country, new_kind, new_half, new_diet)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (source_code, source_position) WHERE status = 'pending'
           DO UPDATE SET new_name=EXCLUDED.new_name, new_email=EXCLUDED.new_email, new_committee=EXCLUDED.new_committee,
             new_country=EXCLUDED.new_country, new_kind=EXCLUDED.new_kind, new_half=EXCLUDED.new_half, new_diet=EXCLUDED.new_diet`,
          [p.id, s.registration_code, s.position, p.name, p.email, name, s.email, committee, s.country, kind, s.half_choice, s.diet]
        );
        out.pending++;
        continue;
      }
      await q.query("DELETE FROM pending_sync_decisions WHERE source_code=$1 AND source_position=$2 AND status='pending'", [s.registration_code, s.position]);
      const r = await q.query(`UPDATE participants SET name=$1, email=$2, committee=$3, country=$4, kind=$5, half=$6, diet=$7, state=CASE WHEN state='WITHDRAWN' THEN 'READY' ELSE state END
        WHERE id=$8 AND NOT manual_withdrawal AND (name,email,committee,country,kind,half,diet,state='WITHDRAWN') IS DISTINCT FROM ($1,$2,$3,$4,$5,$6,$7,false)`, [...v, p.id]);
      out.updated += r.rowCount ?? 0;
    }
    /* What is left has no paid registration any more. Somebody already at the venue is kept: that is a decision for the OC (BR-03). */
    for (const p of own.values()) {
      if (p.state === "WITHDRAWN" || p.state === "ARRIVED" || p.state === "LEFT") continue;
      await q.query("UPDATE participants SET state='WITHDRAWN' WHERE id=$1", [p.id]);
      await q.query("DELETE FROM sessions WHERE participant_id=$1", [p.id]);
      out.withdrawn++;
    }
  });
  return out;
}

export function participantRoutes(db: Db, auth: Auth): Route[] {
  return [
    route("GET", "/oc/sync/decisions", async (r) => {
      await auth.duty(r, "people");
      const rows = (await db.query(
        `SELECT id, participant_id, source_code, source_position, old_name, old_email, new_name, new_email, created_at
         FROM pending_sync_decisions WHERE status = 'pending' ORDER BY created_at, id`
      )).rows;
      const decisions: PendingSyncDecision[] = rows.map((d) => ({
        id: d.id, participantId: d.participant_id, sourceCode: d.source_code, sourcePosition: d.source_position,
        oldName: d.old_name, oldEmail: d.old_email, newName: d.new_name, newEmail: d.new_email, createdAt: +d.created_at
      }));
      return { body: { decisions } };
    }),
    route("POST", "/oc/sync/decisions/:id", async (r) => {
      const who = await auth.duty(r, "people");
      const id = uuid(r.params[0], "id");
      const decision = r.body.decision;
      if (decision !== "same_person" && decision !== "substitute") throw bad('Decision must be "same_person" or "substitute".');
      const participantId = await db.tx(async (q) => {
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:sync'))");
        const dec = (await q.query("SELECT * FROM pending_sync_decisions WHERE id=$1 AND status='pending' FOR UPDATE", [id])).rows[0];
        if (!dec) throw new HttpError(404, "Pending decision not found.", "not_found");
        if (decision === "same_person") {
          await q.query(
            `UPDATE participants
             SET name=$1, email=$2, committee=$3, country=$4, kind=$5, half=$6, diet=$7,
                 state=CASE WHEN state='WITHDRAWN' AND NOT manual_withdrawal THEN 'READY' ELSE state END
             WHERE id=$8`,
            [dec.new_name, dec.new_email, dec.new_committee, dec.new_country, dec.new_kind, dec.new_half, dec.new_diet, dec.participant_id]
          );
          await q.query("UPDATE pending_sync_decisions SET status='same_person', decided_by=$2, decided_at=$3 WHERE id=$1", [id, who.actor, new Date(r.now)]);
          await audit(q, who.actor, "sync_same_person", dec.participant_id, r.now, { sourceCode: dec.source_code, sourcePosition: dec.source_position });
          return dec.participant_id as string;
        }
        /* Substitute: withdraw old person, end their sessions & QR, create new person inheriting groups without leader flag. */
        await q.query("UPDATE participants SET state='WITHDRAWN', source_code=NULL, source_position=NULL, pass_token=$2, hello_token=$3 WHERE id=$1",
          [dec.participant_id, newToken(), newToken()]);
        await q.query("DELETE FROM sessions WHERE participant_id=$1", [dec.participant_id]);
        const n = (await q.query(
          `INSERT INTO participants (name,email,committee,country,kind,half,diet,source_code,source_position,pass_token,hello_token)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [dec.new_name, dec.new_email, dec.new_committee, dec.new_country, dec.new_kind, dec.new_half, dec.new_diet,
           dec.source_code, dec.source_position, newToken(), newToken()]
        )).rows[0];
        await q.query("UPDATE group_members SET participant_id=$2, leader=false WHERE participant_id=$1", [dec.participant_id, n.id]);
        await q.query("UPDATE pending_sync_decisions SET status='substitute', decided_by=$2, decided_at=$3 WHERE id=$1", [id, who.actor, new Date(r.now)]);
        await audit(q, who.actor, "sync_substitute", n.id, r.now, { oldParticipantId: dec.participant_id, sourceCode: dec.source_code, sourcePosition: dec.source_position });
        return n.id as string;
      });
      return { body: { ok: true, participantId } };
    })
  ];
}
