/* Paper lists for the desk, the buses and the kitchen: what the OC needs when phones or the network fail. */
import type { Db } from "../platform/db.ts";
import type { Auth } from "../platform/auth.ts";
import { HttpError, route, type Route } from "../platform/http.ts";
import { attendees, attends, breakfastFor } from "./audience.ts";
import { anyDuty, audit } from "./oc.ts";
import { meals } from "./meals.ts";
import { rooms } from "./desk.ts";
import { buses } from "./roster.ts";
import { dateLabel, timeOf } from "../../../shared/conference.ts";
import type { PaperChoice, PaperList, PaperPage } from "../../../shared/oc.ts";

const moment = (ms: number) => `${dateLabel(ms)}, ${timeOf(ms)}`;
const facts = (...list: (string | null | false)[]) => list.filter(Boolean).join(". ");

export function listRoutes(db: Db, auth: Auth): Route[] {
  async function build(what: string, one: string | null): Promise<{ pages: PaperPage[]; choices: PaperChoice[] }> {
    if (what === "rooms") return { choices: [], pages: (await rooms(db)).map((r) => ({
      title: r.name, note: facts(r.floor && `Floor ${r.floor}`, r.capacity === null ? `${r.people.length} people` : `${r.people.length} of ${r.capacity} beds`), head: ["Name", "Committee", "Comes", "Leaves", "Key"],
      rows: r.people.map((p) => [p.leader ? `${p.name} (leader)` : p.name, p.committee, moment(p.comesAt), moment(p.leavesAt), ""])
    })) };
    if (what === "buses") return { choices: [], pages: (await buses(db)).filter((b) => b.state !== "cancelled").map((b) => ({
      title: b.name, note: facts(b.departsAt !== null && `Leaves ${moment(b.departsAt)}`, b.place, b.plate, b.leaders.length > 0 && `Leader: ${b.leaders.map((l) => l.name).join(", ")}`, `${b.people.length} people`),
      head: ["On board", "Name", "Committee"], rows: b.people.map((p) => ["", p.name, p.committee])
    })) };
    const people = await attendees(db);
    if (what === "meals") {
      const list = await meals(db, people), days = (await db.query("SELECT day FROM breakfast_days ORDER BY day")).rows.map((d) => d.day as string);
      const orders = new Map((await db.query("SELECT day, participant_id, choice FROM breakfast_orders")).rows.map((o) => [`${o.day}/${o.participant_id}`, o.choice as string]));
      return { choices: [], pages: [
        { title: "Meals", note: "Numbers for the kitchen", head: ["When", "Meal", "Place", "Expected", "Confirmed", "Diets"], rows: list.map((m) => [moment(m.startsAt), m.title, m.place, String(m.expected), m.confirmed ? String(m.confirmed.count) : "", Object.entries(m.diets).map(([d, n]) => `${d}: ${n}`).join(", ")]) },
        ...days.map((day): PaperPage => {
          const own = people.filter((p) => breakfastFor(p).includes(day));
          return { title: `Breakfast, ${dateLabel(Date.parse(`${day}T12:00:00+07:00`))}`, note: `${own.length} people`, head: ["Collected", "Name", "Committee", "Choice"], rows: own.map((p) => ["", p.name, p.committee, orders.get(`${day}/${p.id}`) ?? "No choice"]) };
        })
      ] };
    }
    /* Attendance is one session at a time: every session of the conference would be hundreds of sheets. */
    const items = (await db.query("SELECT * FROM agenda_items ORDER BY starts_at, id")).rows;
    const choices = items.map((i) => ({ id: i.id as string, title: `${moment(+i.starts_at)}: ${i.title}` })), item = items.find((i) => i.id === one);
    if (!item) return { choices, pages: [] };
    const seen = new Map((await db.query("SELECT participant_id, at FROM checkins WHERE checkpoint=$1", [`session:${item.id}`])).rows.map((c) => [c.participant_id as string, +c.at]));
    const own = people.filter((p) => attends(item, p));
    return { choices, pages: [{ title: item.title, note: facts(moment(+item.starts_at), item.place, `${own.length} people`), head: ["Here", "Name", "Committee"], rows: own.map((p) => [seen.has(p.id) ? timeOf(seen.get(p.id)!) : "", p.name, p.committee]) }] };
  }
  return [
    route("GET", "/oc/lists/:what", async (r) => {
      const who = await anyDuty(auth, r, ["logistics", "people", "admin"]), what = r.params[0], one = r.query.get("item");
      if (!["rooms", "buses", "meals", "attendance"].includes(what)) throw new HttpError(404, "Not found.", "not_found");
      const { pages, choices } = await build(what, one);
      if (pages.length) await audit(db, who.actor, "paper_list", what === "attendance" ? `${what}/${one}` : what, r.now);
      return { body: { at: r.now, pages, choices } satisfies PaperList };
    })
  ];
}
