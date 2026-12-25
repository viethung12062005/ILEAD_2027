/* DEMO CONTENT. Times and titles follow the draft agenda (Dec 2026); places, dress and items marked "to be confirmed" are placeholders until the owner delivers them. */
import { at, DAYS } from "../../shared/conference.ts";
import type { ItemKind } from "../../shared/types.ts";

export interface DemoItem { id: string; start: number; end: number; title: string; place: string; kind: ItemKind; audience: string[]; late: number | null; about?: string; wear?: string; bring?: string }
export const TRACKS = [["track-p", "President"], ["track-vp", "Vice President"], ["track-tl", "Team Leader"], ["track-member", "Member"], ["track-om", "Outgoing Member"], ["track-idg", "International"]] as const;
const HALL = "Plenary hall", DINING = "Dining hall";
const items: DemoItem[] = [];
const add = (day: number, start: string, end: string, title: string, place: string, kind: ItemKind, o: Partial<DemoItem> = {}) => {
  const date = DAYS[day - 1].date;
  items.push({ id: `d${day}-${start.replace(":", "")}${o.id ? `-${o.id}` : ""}`, start: at(date, start), end: at(date, end), title, place, kind, audience: o.audience ?? ["all"], late: o.late ?? null, about: o.about, wear: o.wear, bring: o.bring });
};
const perTrack = (day: number, start: string, end: string, title: string, about?: string) =>
  TRACKS.forEach(([id, name], i) => add(day, start, end, title, `Room ${201 + i}`, "track", { id: id.slice(6), audience: [id], late: 5, about: about ?? `${name} track` }));

add(1, "06:15", "10:00", "Travel to Tam Chúc", "Your bus", "travel", { audience: ["all"], bring: "Warm jacket, ID card, breakfast on the way" });
add(1, "10:00", "11:00", "Arrive and settle down", "Main lobby", "break");
add(1, "11:00", "11:45", "Lunch", DINING, "meal");
add(1, "12:15", "14:15", "Opening Plenary: The Beginning of Our Road", HALL, "plenary", { late: 5 });
add(1, "14:15", "14:30", "Meet your Caravan", HALL, "activity");
add(1, "14:30", "15:30", "Personal Reflection: A World of Stories", HALL, "activity", { bring: "Pen" });
add(1, "15:30", "15:45", "Break", "Foyer", "break");
perTrack(1, "15:45", "17:15", "Track Session: Discover Your Thread");
add(1, "17:30", "18:30", "Evening Plenary: Threads of Us", HALL, "plenary", { late: 5 });
add(1, "18:45", "19:45", "Dinner", DINING, "meal");
add(1, "19:45", "22:15", "Sleepover Party", HALL, "evening", { wear: "Your best pyjamas", about: "Talent show, costumes and a pillow fight. Voting opens during the show." });
add(1, "22:30", "23:00", "Local gathering", "Your committee's meeting point", "break");

add(2, "06:15", "08:00", "Breakfast", DINING, "meal", { bring: "Your pass" });
add(2, "08:30", "09:15", "Morning Plenary: Crossing the Border", HALL, "plenary", { late: 5 });
add(2, "09:15", "10:45", "AIESEC Essence: Why the Road Exists", HALL, "plenary");
add(2, "11:00", "12:00", "Our Portfolio: Voices from the Road", HALL, "plenary", { late: 5 });
add(2, "12:00", "12:45", "Lunch", DINING, "meal");
add(2, "12:45", "13:30", "World's Largest Lesson: preparation", HALL, "activity", { audience: ["track-p", "track-vp", "track-tl", "track-member", "track-om"] });
add(2, "13:30", "15:30", "World's Largest Lesson", "Partner schools, by bus", "activity", { id: "wll", audience: ["track-p", "track-vp", "track-tl", "track-member", "track-om"], wear: "Comfortable shoes", bring: "Lesson kit from your group", about: "Please take no photos of children without the school's permission." });
add(2, "13:30", "15:30", "Mini Global Village", "Courtyard", "activity", { id: "mgv", audience: ["track-idg"], bring: "Something from your country" });
perTrack(2, "16:15", "17:15", "Debrief Space");
add(2, "17:15", "18:15", "Evening Plenary: What the Road Taught Us", HALL, "plenary", { late: 5 });
add(2, "18:15", "19:45", "Dinner", DINING, "meal");
perTrack(2, "20:15", "21:30", "Commission Space 1", "Your place follows your function. The other places are under Everything.");
add(2, "21:30", "22:00", "Local gathering", "Your committee's meeting point", "break");

add(3, "06:30", "08:30", "Breakfast", DINING, "meal", { bring: "Your pass" });
add(3, "09:00", "09:45", "Morning Plenary: The Road We Stand On", HALL, "plenary", { late: 5 });
add(3, "09:45", "10:45", "National Direction: Pave the Way", HALL, "plenary");
perTrack(3, "11:00", "12:00", "Commission Space 2: One Piece of the Pattern");
add(3, "11:00", "13:30", "Second-half arrival", "Main lobby", "travel", { id: "arrival", audience: ["half2"], about: "Your room may still be occupied. Leave your luggage in the lobby and join the next session." });
add(3, "12:00", "13:30", "Lunch", DINING, "meal");
perTrack(3, "13:45", "14:45", "Job Design: Beyond the Familiar");
add(3, "14:45", "16:45", "National Strategy Expedition", "Outside, start at the courtyard", "activity", { wear: "Warm layers and walking shoes", bring: "Water" });
add(3, "17:00", "17:15", "Fun team", HALL, "activity");
add(3, "17:15", "18:15", "Evening Plenary: Beyond What Is", HALL, "plenary", { late: 5 });
add(3, "18:15", "19:45", "Dinner", DINING, "meal");
add(3, "19:45", "22:30", "Culture Night", "Courtyard", "evening", { wear: "Something from your home region", about: "Committee booths with short games, then the dance battle." });

add(4, "06:30", "08:30", "Breakfast", DINING, "meal", { bring: "Your pass" });
add(4, "09:00", "10:00", "Morning Plenary: Many Hands, One Fabric", HALL, "plenary", { late: 5 });
perTrack(4, "10:00", "10:45", "Job Design: Lead Where You Stand");
perTrack(4, "10:45", "11:30", "Implementation Labs");
add(4, "11:30", "13:00", "Lunch", DINING, "meal");
add(4, "13:00", "13:45", "The Power of Enabling", HALL, "plenary", { late: 5 });
add(4, "14:00", "15:15", "Partner Space: Lessons from Other Roads", HALL, "plenary", { late: 5 });
add(4, "15:15", "15:30", "Tea break", "Foyer", "break");
add(4, "16:00", "17:00", "Evening Plenary: Weave the Threads", HALL, "plenary", { late: 5 });
add(4, "17:00", "18:45", "Dinner and getting ready", DINING, "meal");
add(4, "19:15", "22:45", "Celebration Night", HALL, "evening", { audience: ["all", "night"], late: 60, wear: "Formal. Details to be confirmed", bring: "Your pass" });

add(5, "07:30", "10:00", "Breakfast and packing", DINING, "meal", { bring: "Your pass" });
add(5, "10:00", "11:30", "Lunch and check-out", "Floor lobby", "travel", { about: "Follow your check-out steps under Mine." });
add(5, "11:45", "12:15", "The Road So Far", HALL, "plenary", { late: 5 });
perTrack(5, "12:30", "13:45", "One Direction, Many Waymakers");
add(5, "14:15", "15:15", "LEAD Space: Beyond the Conference", HALL, "activity");
add(5, "15:30", "17:00", "Closing Plenary: Pave the Way", HALL, "plenary", { late: 5 });
add(5, "17:00", "17:45", "Buffet", DINING, "meal");
add(5, "17:45", "21:00", "Travel home", "Your bus", "travel");
export const AGENDA = items;
