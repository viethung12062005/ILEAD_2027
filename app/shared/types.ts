/* Shapes shared by the API and the web app. Everything here is safe to show to the signed-in person. */
import type { VenueMap } from "./maps.ts";
import type { ChatBrief } from "./chat.ts";
import type { DayAlbum, PhotoNews } from "./photos.ts";
import type { Buddy, Travel } from "./travel.ts";
import type { FlagLevel, FlagName } from "./flags.ts";

export type Kind = "delegate" | "idg" | "night" | "faci" | "oc";
export type Half = "half1" | "half2" | null;
export const ALL_DUTIES = ["scan", "people", "logistics", "agenda", "messages", "stage", "care", "merch", "finance", "admin"] as const;
export type Duty = (typeof ALL_DUTIES)[number];
export const GROUP_KINDS = ["room", "tribe", "track", "commission", "bus_out", "bus_return", "bus_visit"] as const;
export type GroupKind = (typeof GROUP_KINDS)[number];
export type ItemKind = "plenary" | "track" | "meal" | "break" | "evening" | "travel" | "activity";

export interface Person {
  id: string; name: string; committee: string; country: string | null; kind: Kind; half: Half; diet: string | null; duties: Duty[];
}
export interface Member { name: string; committee: string; leader: boolean }
export interface Group { id: string; kind: GroupKind; name: string; meta: Record<string, string>; isLeader: boolean; members: Member[];
  check?: { status: "fine" | "problem"; at: number } | null; report?: { count: number; at: number } | null;
  /* What the desk knows right now. */
  room?: { ready: boolean; key: "desk" | "out" | "back"; nextUpdateAt: number | null; floor: string | null };
  bus?: { state: "planned" | "boarding" | "departed" | "arrived" | "cancelled"; departsAt: number | null; place: string | null; plate: string | null; note: string | null } }
export interface Item {
  id: string; startsAt: number; endsAt: number; title: string; about: string | null; place: string; kind: ItemKind; mine: boolean;
  wear: string | null; bring: string | null; gate: boolean;
  change: { startsAt: number | null; place: string | null; reason: string; at: number } | null;
}
export type BreakfastState = "open" | "closed" | "collected" | "upcoming";
export interface BreakfastDay { day: string; opensAt: number; closesAt: number; options: string[]; choice: string | null; state: BreakfastState }
export interface Message { id: number; title: string; body: string; at: number; urgent: boolean; link: string | null; unread: boolean; ack?: boolean; seen?: boolean }
export interface Thread { kind: "session" | "person" | "reflection" | "commitment"; label: string; detail: string | null; at: number; id: string }
export interface HelpRequest { id: string; category: string; text: string; state: "open" | "taken" | "answered"; answer: string | null; at: number }
export interface Contact { name: string; role: string; phone: string }
export interface Bootstrap {
  person: Person; passCode: string; helloCode: string; version: number;
  items: Item[]; groups: Group[]; breakfast: BreakfastDay[]; messages: Message[]; threads: Thread[];
  feedbackSent: string[]; requests: HelpRequest[]; changes: { said: string; did: string; at: number }[]; contacts: Contact[];
  live: { id: number; kind: LiveKind; title: string } | null; pushKey: string | null;
  lives?: { id: number; kind: LiveKind; title: string; ballot: string | null; closesAt: number | null }[];
  flags: Record<FlagName, boolean>; experiments: Record<string, "a" | "b">; minVersion?: string | null;
  photos?: PhotoNews; albums?: DayAlbum[]; chats?: ChatBrief[];
  /* Missing from an older API. */
  travel?: Travel; buddies?: Buddy[]; maps?: VenueMap[];
}

export interface RosterEntry { id: string; name: string; committee: string; passHash: string; expected: boolean; note: string | null; doneAt: number | null }
export interface Roster { checkpoint: Checkpoint; people: RosterEntry[]; at: number }
export interface Checkpoint { id: string; label: string; place: string | null; startsAt: number | null; lateAt: number | null; closesAt: number | null; once: boolean;
  /* Only people on the list come in. mayAdmit: this operator may decide otherwise. */
  strict?: boolean; mayAdmit?: boolean }
export interface ScanInput { id: string; checkpoint: string; personId: string; at: number; device: string; reason?: string }
export type Verdict = "ok" | "late" | "repeat" | "wrong" | "unknown";

export type LiveKind = "poll" | "questions" | "lanterns";
export interface LiveQuestion { id: string; body: string; likes: number; liked: boolean; mine: boolean; state: "new" | "shown" | "answered" | "hidden" }
export interface Live { id: number; kind: LiveKind; title: string; options: string[]; myVote: number | null; results: number[] | null; questions: LiveQuestion[]; startedAt: number; now: number; ballot?: string | null; closesAt?: number | null }
export interface LiveAdmin { id: number; kind: LiveKind; title: string; options: string[]; audience: string[]; state: "draft" | "live" | "closed"; showResults: boolean; results: number[]; questions: LiveQuestion[] }

export interface OcPerson { id: string; name: string; committee: string; kind: Kind; half: Half; diet: string | null; state: string; duties: Duty[]; groups: { id: string; kind: GroupKind; name: string; leader: boolean }[] }
export interface OcTask { id: string; title: string; team: string; owner: string; place: string; dueAt: number; doneBy: string | null }
export interface OcItem extends Item { audience: string[]; expected: number; lateAfter: number | null; /* Typed by the facilitators in the rooms, all groups together. */ counted?: number | null }
export interface OcGroup { id: string; kind: GroupKind; name: string; meta: Record<string, string>; size: number; capacity: number | null }
export interface PendingSyncDecision {
  id: string; participantId: string; sourceCode: string; sourcePosition: number;
  oldName: string; oldEmail: string; newName: string; newEmail: string; createdAt: number;
}
export interface ImportError { row: number; reason: string }
export interface Overview {
  people: number; active: number; arrived: number; version: number; items: OcItem[];
  history: { version: number; author: string; reason: string; at: number }[];
  breakfast: { day: string; closesAt: number; eligible: number; totals: Record<string, number> }[];
  feedback: { day: string; n: number; energy: number; clarity: number; value: number; notes: string[] }[];
  help: { id: string; category: string; body: string; at: number; name: string; committee: string }[];
  conflicts: { checkpoint: string; at: number; device: string; name: string; committee: string }[];
  groups: OcGroup[]; log: { actor: string; action: string; target: string; at: number }[];
}

export interface FlagAdmin {
  name: FlagName; level: FlagLevel; defaultLevel: FlagLevel; groups: string[]; version: number;
  removeBy: string; description: string; reason: string; updatedBy: string; updatedAt: number | null;
}
export type ExperimentUnit = "person" | "room";
export type ExperimentDesign = "between" | "crossover";
export type ExperimentState = "draft" | "running" | "stopped";
export type Variant = "a" | "b";
export interface ExperimentAdmin {
  id: string; question: string; owner: string; unit: ExperimentUnit; design: ExperimentDesign;
  variantA: string; variantB: string; mainMeasure: string; guardrail: string; target: number;
  startsAt: number; endsAt: number; state: ExperimentState;
  startedAt: number | null; stoppedAt: number | null; stopReason: string | null;
}
export interface MeasureEstimate {
  a: { n: number; k: number; rate: number };
  b: { n: number; k: number; rate: number };
  paired?: number;
  diff: number;
  ci: [number, number];
}
export interface ExperimentResult {
  experiment: ExperimentAdmin;
  status: "not_enough_data" | "ready";
  totalPeople: number;
  target: number;
  main: MeasureEstimate | null;
  guardrail: MeasureEstimate | null;
}
