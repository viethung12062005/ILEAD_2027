/* Demo talk of one room and one tribe. */
import type { Q } from "../src/platform/db.ts";
import { at, DAYS } from "../../shared/conference.ts";

/* [group, who (index in the seed), day, time, words] */
const TALK: [string, number, number, string, string][] = [
  ["room-401", 0, 0, "15:02", "I have the key. The room is on the left after the stairs."], ["room-401", 1, 0, "15:04", "On my way with two suitcases"], ["room-401", 1, 0, "15:04", "Sorry in advance"],
  ["room-401", 2, 0, "15:10", "Bottom bed please, I fall out of top beds"], ["room-401", 0, 0, "22:48", "Lights off at 23:30? We start early tomorrow."], ["room-401", 3, 0, "22:49", "Yes!"],
  ["room-401", 1, 1, "06:41", "Who took the hair dryer to the terrace"], ["room-401", 2, 1, "08:05", "The key is at the reception, I was the last one out."]
];
const TRIBE: [number, number, string, string][] = [
  [8, 0, "16:20", "Welcome, everybody! We meet at the back door of the plenary hall, on the left."], [4, 0, "16:22", "Hello from the other side of the lake"], [0, 0, "16:23", "Bringing the paper for the lanterns"],
  [12, 0, "20:51", "That song will never leave my head"], [8, 1, "07:58", "Good morning! Something warm today, we work outside after lunch."], [4, 1, "08:10", "Does anybody have a spare pair of gloves?"], [12, 1, "08:12", "I have one, come to the third row"]
];
export async function seedChat(q: Q, ids: string[]) {
  const home = (await q.query("SELECT group_id FROM group_members WHERE participant_id=$1 AND group_id LIKE 'tribe-%'", [ids[0]])).rows[0].group_id;
  await q.query("TRUNCATE chat_messages, chat_seen");
  for (const [group, who, day, time, words] of [...TALK, ...TRIBE.map(([w, d, t, x]) => [home, w, d, t, x] as [string, number, number, string, string])])
    await q.query("INSERT INTO chat_messages (id, group_id, participant_id, n, rev, body, at) SELECT gen_random_uuid(),$1,$2,v,v,$3,$4 FROM nextval('chat_rev') v", [group, ids[who], words, new Date(at(DAYS[day].date, time))]);
}
