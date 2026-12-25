/* Running the event: people, groups, run sheet. */
import type { Db } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import { bad, HttpError, int, route, text, uuid, type Route } from "../platform/http.ts";
import { audit } from "./oc.ts";
import { presenceOf } from "./audience.ts";
import { APP_CLOSES } from "../../../shared/conference.ts";
import { ALL_DUTIES, GROUP_KINDS, type Duty, type GroupKind, type ImportError } from "../../../shared/types.ts";

const optional = (v: unknown, field: string, max: number) => (v ? text(v, field, max) : null);
const slug = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export function teamRoutes(db: Db, auth: Auth): Route[] {
  return [
    route("GET", "/oc/people", async (r) => {
      await auth.duty(r, "people");
      const rows = (await db.query(`SELECT p.id, p.name, p.committee, p.kind, p.half, p.diet, p.state, p.duties, p.source_code, p.away_reason,
        (SELECT c.at FROM checkins c WHERE c.participant_id=p.id AND c.checkpoint='arrival') AS arrived_at,
        coalesce((SELECT json_agg(json_build_object('id', g.id, 'kind', g.kind, 'name', g.name, 'leader', m.leader) ORDER BY g.kind, g.id) FROM group_members m JOIN groups g ON g.id=m.group_id WHERE m.participant_id=p.id), '[]') AS groups
        FROM participants p WHERE (p.state = 'WITHDRAWN') = $1 AND NOT p.erased ORDER BY p.name`, [r.query.get("withdrawn") === "1"])).rows;
      return { body: { people: rows.map(({ source_code, away_reason, arrived_at, ...p }) => ({ ...p, presence: presenceOf({ state: p.state, away_reason }), manual: source_code === null, arrivedAt: arrived_at ? +arrived_at : null })) } };
    }),
    /* Only an OC member with duty "admin" can change duties. */
    route("PUT", "/oc/people/:id/duties", async (r) => {
      const who = await auth.duty(r, "admin"), duties = r.body.duties;
      if (!Array.isArray(duties) || duties.some((d) => typeof d !== "string" || !(ALL_DUTIES as readonly string[]).includes(d))) throw bad("Unknown duty.");
      const clean = [...new Set(duties as Duty[])];
      const id = uuid(r.params[0], "id");
      const done = await db.tx(async (q) => {
        const res = await q.query("UPDATE participants SET duties=$2 WHERE id=$1 AND state<>'WITHDRAWN'", [id, clean]);
        if (!res.rowCount) return 0;
        await q.query("UPDATE oc_accounts SET duties=$2 WHERE participant_id=$1", [id, clean]);
        await audit(q, who.actor, "duties", id, r.now, { duties: clean });
        return res.rowCount;
      });
      if (!done) throw new HttpError(404, "Not found.", "not_found");
      return { body: { ok: true } };
    }),
    /* Room, bus, tribe, track and commission lists come from the teams' sheets. For each kind, a person's old groups of that kind are replaced, leaving other kinds intact. */
    route("POST", "/oc/import", async (r) => {
      const who = await auth.duty(r, "logistics");
      if (!Array.isArray(r.body.rows) || !r.body.rows.length || r.body.rows.length > 3000) throw bad("Send 1 to 3000 rows.");

      interface ParsedRow {
        row: number; kind: GroupKind; name: string; groupId: string; leader: boolean;
        code: string | null; position: number; email: string | null; capacity: number | null;
      }
      const errors: ImportError[] = [];
      const rowHasError = new Set<number>();
      const addErr = (row: number, reason: string) => {
        if (!rowHasError.has(row)) { rowHasError.add(row); errors.push({ row, reason }); }
      };

      const parsed: ParsedRow[] = [];
      for (let i = 0; i < r.body.rows.length; i++) {
        const rowNum = i + 1;
        const x = r.body.rows[i] as Record<string, unknown> | null;
        if (!x || typeof x !== "object") { addErr(rowNum, "Row must be an object."); continue; }
        const kind = String(x.kind ?? "").trim().toLowerCase() as GroupKind;
        if (!(GROUP_KINDS as readonly string[]).includes(kind)) { addErr(rowNum, `Kind must be ${GROUP_KINDS.join(", ")}.`); continue; }
        let name: string;
        try { name = text(x.group, "group", 80); } catch (e) { addErr(rowNum, (e as Error).message); continue; }
        const s = slug(name);
        if (!s) { addErr(rowNum, "Group name needs letters or numbers."); continue; }
        let capacity: number | null = null;
        if (x.capacity !== undefined && x.capacity !== null && x.capacity !== "") {
          if (typeof x.capacity !== "number" || !Number.isInteger(x.capacity) || x.capacity < 1 || x.capacity > 10000) {
            addErr(rowNum, "Capacity must be a positive whole number."); continue;
          }
          capacity = x.capacity;
        }
        const rawCode = x.code ?? x.registrationCode;
        let code: string | null = null, position = 1, email: string | null = null;
        if (rawCode !== undefined && rawCode !== null && String(rawCode).trim() !== "") {
          /* Group codes come from hand-made sheets: a number or text, any case, inner spaces, the position written after the code. */
          try { code = text(String(rawCode), "code", 60).toLowerCase(); } catch (e) { addErr(rowNum, (e as Error).message); continue; }
          const suffix = /^(.+?)\s*(?:\/|#|\()\s*(\d{1,3})\s*\)?$/.exec(code);
          if (suffix) {
            code = suffix[1];
            position = Number(suffix[2]);
            if (position < 1 || position > 100) { addErr(rowNum, "Position must be a positive whole number."); continue; }
          }
          code = code.replace(/\s+/g, "");
          if (x.position !== undefined && x.position !== null && x.position !== "") {
            if (typeof x.position !== "number" || !Number.isInteger(x.position) || x.position < 1 || x.position > 100) {
              addErr(rowNum, "Position must be a positive whole number."); continue;
            }
            position = x.position;
          }
        } else {
          try { email = text(x.email, "email", 254, 3).toLowerCase(); } catch (e) { addErr(rowNum, (e as Error).message); continue; }
        }
        parsed.push({ row: rowNum, kind, name, groupId: `${kind}-${s}`, leader: x.leader === true, code, position, email, capacity });
      }

      const result = await db.tx(async (q) => {
        /* The same lock as a single move, so capacity is never checked against a list that is changing. */
        await q.query("SELECT pg_advisory_xact_lock(hashtext('app:groups'))");
        const pRows = (await q.query("SELECT id, lower(email) AS email, lower(replace(source_code, ' ', '')) AS code, source_position AS pos FROM participants WHERE state<>'WITHDRAWN'")).rows;
        const byEmail = new Map(pRows.map((p) => [p.email as string, p.id as string]));
        const byCodePos = new Map(pRows.filter((p) => p.code).map((p) => [`${p.code}/${p.pos}`, p.id as string]));
        const dbGroups = (await q.query("SELECT id, kind, name, capacity FROM groups")).rows;
        const dbGroupById = new Map(dbGroups.map((g) => [g.id as string, g]));
        const dbGroupByKey = new Map(dbGroups.map((g) => [`${g.kind}/${(g.name as string).toLowerCase()}`, g]));

        /* Name collision check: different names mapping to the same group id (kind + slug). */
        const seenSlugName = new Map<string, string>();
        for (const row of parsed) {
          const existingById = dbGroupById.get(row.groupId);
          if (existingById && (existingById.name as string).toLowerCase() !== row.name.toLowerCase()) {
            addErr(row.row, `Group name "${row.name}" collides with existing group "${existingById.name}".`);
            continue;
          }
          const prevName = seenSlugName.get(row.groupId);
          if (prevName && prevName.toLowerCase() !== row.name.toLowerCase()) {
            addErr(row.row, `Group name "${row.name}" collides with "${prevName}".`);
            continue;
          }
          seenSlugName.set(row.groupId, row.name);
        }

        /* Match participants by registration code + position when given, else e-mail. */
        const unknown: string[] = [];
        const unknownSeen = new Set<string>();
        const matched: (ParsedRow & { personId: string; resolvedGroupId: string })[] = [];
        for (const row of parsed) {
          if (rowHasError.has(row.row)) continue;
          const personId = row.code !== null ? byCodePos.get(`${row.code}/${row.position}`) : byEmail.get(row.email!);
          if (!personId) {
            const label = row.code !== null ? `${row.code}/${row.position}` : row.email!;
            if (!unknownSeen.has(label)) { unknownSeen.add(label); unknown.push(label); }
            continue;
          }
          const resolvedGroupId = (dbGroupByKey.get(`${row.kind}/${row.name.toLowerCase()}`)?.id as string | undefined) ?? row.groupId;
          matched.push({ ...row, personId, resolvedGroupId });
        }

        /* Reject two rooms for one person in the same import. */
        const roomForPerson = new Map<string, string>();
        for (const row of matched) {
          if (row.kind !== "room") continue;
          const prev = roomForPerson.get(row.personId);
          if (prev && prev !== row.resolvedGroupId) {
            addErr(row.row, "Person cannot be assigned to two rooms.");
            continue;
          }
          roomForPerson.set(row.personId, row.resolvedGroupId);
        }

        /* Capacity check: compute effective capacity and resulting member counts per group. */
        const capByGroup = new Map<string, number>();
        for (const g of dbGroups) if (g.capacity !== null) capByGroup.set(g.id as string, Number(g.capacity));
        const importCapByGroup = new Map<string, number>();
        for (const row of matched) {
          if (rowHasError.has(row.row) || row.capacity === null) continue;
          const prevCap = importCapByGroup.get(row.resolvedGroupId);
          if (prevCap !== undefined && prevCap !== row.capacity) {
            addErr(row.row, `Conflicting capacity for group "${row.name}".`);
            continue;
          }
          importCapByGroup.set(row.resolvedGroupId, row.capacity);
          capByGroup.set(row.resolvedGroupId, row.capacity);
        }

        const replacedPairs = new Set(matched.filter((row) => !rowHasError.has(row.row)).map((row) => `${row.personId}/${row.kind}`));
        const existingMembers = (await q.query(
          `SELECT m.group_id, m.participant_id, g.kind FROM group_members m
           JOIN groups g ON g.id = m.group_id JOIN participants p ON p.id = m.participant_id WHERE p.state NOT IN ('WITHDRAWN','LEFT','DEPARTED')`
        )).rows;
        const membersByGroup = new Map<string, Set<string>>();
        for (const m of existingMembers) {
          if (replacedPairs.has(`${m.participant_id}/${m.kind}`)) continue;
          let set = membersByGroup.get(m.group_id as string);
          if (!set) { set = new Set(); membersByGroup.set(m.group_id as string, set); }
          set.add(m.participant_id as string);
        }
        for (const row of matched) {
          if (rowHasError.has(row.row)) continue;
          let set = membersByGroup.get(row.resolvedGroupId);
          if (!set) { set = new Set(); membersByGroup.set(row.resolvedGroupId, set); }
          const cap = capByGroup.get(row.resolvedGroupId);
          if (!set.has(row.personId) && cap !== undefined && set.size + 1 > cap) {
            addErr(row.row, `Group "${row.name}" exceeds capacity (${cap}).`);
            continue;
          }
          set.add(row.personId);
        }

        if (errors.length) {
          return { status: 400, body: { error: "import_invalid", message: "Import has row errors.", errors } };
        }

        const fresh = new Map<string, ParsedRow & { resolvedGroupId: string }>();
        for (const row of matched) {
          const key = `${row.kind}/${row.name.toLowerCase()}`;
          if (!dbGroupByKey.has(key) && !fresh.has(key)) fresh.set(key, row);
        }
        const out = { ok: matched.length, unknown, newGroups: [...fresh.values()].map((x) => x.name) };
        if (r.body.preview === true) return { status: 200, body: out };

        for (const x of fresh.values()) {
          await q.query("INSERT INTO groups (id, kind, name, capacity) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO NOTHING",
            [x.resolvedGroupId, x.kind, x.name, importCapByGroup.get(x.resolvedGroupId) ?? null]);
        }
        for (const [gid, cap] of importCapByGroup) {
          await q.query("UPDATE groups SET capacity=$2 WHERE id=$1", [gid, cap]);
        }
        for (const k of replacedPairs) {
          const [person, kind] = k.split("/");
          await q.query("DELETE FROM group_members m USING groups g WHERE g.id=m.group_id AND g.kind=$2 AND m.participant_id=$1", [person, kind]);
        }
        for (const x of matched) {
          await q.query("INSERT INTO group_members VALUES ($1,$2,$3) ON CONFLICT (group_id, participant_id) DO UPDATE SET leader=$3",
            [x.resolvedGroupId, x.personId, x.leader]);
        }
        await audit(q, who.actor, "import", `${matched.length} rows`, r.now, { newGroups: out.newGroups.length, unknown: unknown.length });
        return { status: 200, body: out };
      });
      return result;
    }),
    route("PUT", "/oc/groups/:id", async (r) => {
      const who = await auth.duty(r, "logistics"), meta = Object.entries((r.body.meta ?? {}) as Record<string, unknown>);
      if (meta.length > 8) throw bad("Up to 8 details.");
      const clean = Object.fromEntries(meta.filter(([, v]) => v).map(([k, v]) => [text(k, "detail name", 30), text(v, k, 160)]));
      const done = await db.query("UPDATE groups SET name=$2, meta=$3 WHERE id=$1", [r.params[0], text(r.body.name, "name", 80), JSON.stringify(clean)]);
      if (!done.rowCount) throw new HttpError(404, "Not found.", "not_found");
      await audit(db, who.actor, "group", r.params[0], r.now, clean);
      return { body: { ok: true } };
    }),

    route("GET", "/oc/tasks", async (r) => {
      await auth.duty(r, "scan");
      return { body: { tasks: (await db.query("SELECT * FROM oc_tasks ORDER BY due_at, title")).rows.map((t) => ({ id: t.id, title: t.title, team: t.team, owner: t.owner, place: t.place, dueAt: +t.due_at, doneBy: t.done_by })) } };
    }),
    route("PUT", "/oc/tasks/:id", async (r) => {
      await auth.duty(r, "agenda");
      await db.query(`INSERT INTO oc_tasks (id,title,team,owner,place,due_at) VALUES ($1,$2,$3,$4,$5,$6)
        ON CONFLICT (id) DO UPDATE SET title=$2, team=$3, owner=$4, place=$5, due_at=$6`,
        [uuid(r.params[0], "id"), text(r.body.title, "title", 140), text(r.body.team, "team", 40), optional(r.body.owner, "owner", 60) ?? "", optional(r.body.place, "place", 80) ?? "", new Date(int(r.body.dueAt, "dueAt", 0, APP_CLOSES))]);
      return { body: { ok: true } };
    }),
    route("POST", "/oc/tasks/:id", async (r) => {
      const who = await auth.duty(r, "scan"), done = r.body.done === true;
      await db.query("UPDATE oc_tasks SET done_by=$2, done_at=$3 WHERE id=$1", [uuid(r.params[0], "id"), done ? who.actor : null, done ? new Date(r.now) : null]);
      return { body: { ok: true } };
    }),
    route("DELETE", "/oc/tasks/:id", async (r) => {
      const who = await auth.duty(r, "agenda"), id = uuid(r.params[0], "id");
      const t = (await db.query("DELETE FROM oc_tasks WHERE id=$1 RETURNING title", [id])).rows[0];
      if (t) await audit(db, who.actor, "task_removed", t.title, r.now);
      return { body: { ok: true } };
    })
  ];
}
