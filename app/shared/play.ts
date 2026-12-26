/* Badges, missions of the day and the committee board. Nothing here is stored: every number is counted from what people already do in the app. */
import type { FlagName } from "./flags.ts";

export const BADGES = {
  dot: { title: "On the dot", how: "Be on time for sessions" },
  meals: { title: "Breakfast club", how: "Collect every breakfast of your stay" },
  ten: { title: "Ten new faces", how: "Scan the Hello codes of 10 people" },
  map: { title: "Across the map", how: "Meet people of 5 other committees" },
  locket: { title: "First Locket", how: "Send a Locket to a friend" },
  weave: { title: "Three thoughts", how: "Write 3 thoughts in My Weave" },
  voice: { title: "Heard", how: "Send the feedback of 3 days" }
} as const;
export type BadgeId = keyof typeof BADGES;

/* flag: the function a mission needs. A closed function takes its mission away with it. */
export const MISSIONS = {
  meet: { title: "Meet somebody from another committee", how: "Scan their Hello code", to: "/hello", flag: "hello" },
  locket: { title: "Send a Locket to another committee", how: "To a friend who is not from yours", to: "/locket", flag: "photos" },
  dot: { title: "Be on time for a session", how: "The OC scans your Pass at the door", to: "/pass", flag: null },
  photo: { title: "Share one photo of today", how: "It goes to Moments", to: "/photos", flag: "photos" },
  weave: { title: "Write one thought", how: "Only you can read it", to: "/weave", flag: "weave" },
  voice: { title: "Tell the OC about your day", how: "The form opens in the evening", to: "/", flag: "feedback" }
} as const satisfies Record<string, { title: string; how: string; to: string; flag: FlagName | null }>;
export type MissionId = keyof typeof MISSIONS;

/* The same three for everybody on one day, so people can talk about them. */
const PLAN: Record<string, MissionId[]> = {
  "2027-01-27": ["meet", "dot", "photo"],
  "2027-01-28": ["locket", "meet", "weave"],
  "2027-01-29": ["dot", "meet", "voice"],
  "2027-01-30": ["photo", "locket", "dot"],
  "2027-01-31": ["meet", "weave", "locket"]
};
export const MISSIONS_A_DAY = 3;
/* A mission this person cannot do is replaced by the next one that they can. */
export function missionsOf(day: string, can: (m: MissionId) => boolean): MissionId[] {
  const plan = PLAN[day];
  return plan ? [...new Set([...plan, ...(Object.keys(MISSIONS) as MissionId[])])].filter(can).slice(0, MISSIONS_A_DAY) : [];
}

/* Points of one person. The caps keep one busy person from carrying a whole committee. */
export const POINTS = { onTime: 2, met: 1, metMax: 20, locket: 1, locketMax: 10 } as const;
/* A smaller committee is not listed: its average would tell what one person did. */
export const BOARD_MIN = 3;

export interface Badge { id: BadgeId; have: number; goal: number }
export interface BoardLine { committee: string; people: number; points: number }
export interface PlayBoard { badges: Badge[]; missions: { id: MissionId; done: boolean }[]; board: BoardLine[]; committee: string }
