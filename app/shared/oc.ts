/* Contract between the OC screens and the API. Paths are relative to /api/app. The duty is in brackets.
   Every write that a phone may repeat carries a client-made uuid `id` and is safe to send twice. */
import type { Buddy, Travel, Way } from "./travel.ts";
import type { GroupKind, Half, Kind, LiveKind } from "./types.ts";

/* ---- People ----
   GET   /oc/people/:id            [people] -> PersonDetail
   GET   /oc/people/find?pass=     [people|scan|merch] -> { person: PersonBrief }   pass = scanned value without prefix
   POST  /oc/people                [people] { id, name, email, committee, country?, kind, half?, diet?, reason } -> { id }
   PATCH /oc/people/:id            [people] { committee?, country?, diet?, half?, kind?, reason } (name and e-mail only for people added by hand)
   POST  /oc/people/:id/withdraw   [people] { reason }      ends sessions, frees places
   POST  /oc/people/:id/restore    [people] { reason }
   POST  /oc/people/:id/replace-qr [people] { reason }      old pass stops at once, also on scanners after their next refresh
   POST  /oc/people/:id/presence   [people|scan] { state: Presence, reason? }   reason needed for "away"; "left" ends expectations
   POST  /oc/people/:id/exceptions [people] { id, kind, day, allow, reason };  DELETE /oc/people/:id/exceptions/:exceptionId */
export type Presence = "expected" | "here" | "away" | "left";
export interface PersonBrief { id: string; name: string; committee: string; kind: Kind; half: Half; diet: string | null; presence: Presence }
export interface StayException { id: string; kind: "stay" | "breakfast"; day: string; allow: boolean; reason: string; by: string }
export interface PersonDetail extends PersonBrief {
  email: string; country: string | null; state: string; manual: boolean; signedIn: boolean; arrivedAt: number | null; leftAt: number | null;
  groups: { id: string; kind: GroupKind; name: string; leader: boolean; meta: Record<string, string> }[];
  checkins: { checkpoint: string; label: string; at: number; late: boolean }[];
  breakfast: { day: string; choice: string | null; collected: boolean }[];
  exceptions: StayException[]; openHelp: number; travel?: Travel; buddies?: Buddy[];
  log: { actor: string; action: string; at: number }[];
}

/* ---- Desk ----
   Arrival itself is a scan at checkpoint "arrival".
   GET  /oc/desk                   [people|scan] -> DeskBoard
   POST /oc/checkins/undo          [scan] { checkpoint, personId, reason }
   GET  /oc/rooms                  [people|scan|logistics] -> { rooms: Room[] }
   POST /oc/rooms/:id              [people|logistics] { ready?, nextUpdateAt?, luggage?, floor? }
   POST /oc/rooms/:id/key          [people|scan] { state: "out" | "back", personId? }
   POST /oc/rooms/:id/checkout     [people|scan] { personIds, keyBack, luggageTaken }   sets "left" for these people
   POST /me/room-check             leader of the room { status: "fine" | "problem", note? }   a problem also opens a help request
   POST /oc/unlisted               [scan] { id, checkpoint, name, committee, note?, at };  GET /oc/unlisted -> { people: Unlisted[] }
   POST /oc/unlisted/:id           [people] { outcome }
   POST /oc/devices                [scan] { device, checkpoint, unsent }     sent by each scanner every minute */
export interface DeskBoard {
  arrivals: { committee: string; half: Half; expected: number; arrived: number; /* comesAt, how: what the person told us; asked: we asked, so no answer is worth a call. */
    people: { id: string; name: string; arrivedAt: number | null; asked?: boolean; comesAt?: number | null; how?: Way | null; flight?: string | null }[] }[];
  devices: { device: string; operator: string; checkpoint: string; unsent: number; seenAt: number }[];
}
export interface Room {
  id: string; name: string; floor: string | null; capacity: number | null; ready: boolean; nextUpdateAt: number | null; luggage: string | null;
  key: { state: "desk" | "out" | "back"; person: string | null; at: number | null };
  check: { status: "none" | "fine" | "problem"; note: string | null; at: number | null; /* When the room leader added a photo: GET /oc/rooms/:id/photo */ photoAt?: number | null };
  people: { id: string; name: string; committee: string; leader: boolean; presence: Presence; /* The hours of the package. */ comesAt: number; leavesAt: number }[];
}
export interface Unlisted { id: string; checkpoint: string; name: string; committee: string; note: string | null; at: number; operator: string; outcome: string | null }

/* ---- Buses and groups ----
   GET  /oc/buses                  [scan|logistics] -> { buses: Bus[] }
   POST /oc/buses/:id              [logistics] { state?, departsAt?, place?, plate?, note? }    "cancelled" and "departed" need logistics
   POST /oc/groups/:id/move        [logistics] { personIds, to, reason, preview? } -> { moved, full }    checks capacity
   POST /oc/groups/:id/leader      [logistics] { personId, leader }
   POST /me/bus/:id/report         leader of the bus { count, note? }
   Boarding is a scan at checkpoint "bus:<id>". A bus leader without the duty "scan" may scan only for the own bus:
   /oc/checkpoints, /oc/roster/bus:<id>, /oc/scans accept that person for that checkpoint only. */
export type BusState = "planned" | "boarding" | "departed" | "arrived" | "cancelled";
export interface Bus {
  id: string; kind: "bus_out" | "bus_return" | "bus_visit"; name: string; capacity: number | null; departsAt: number | null; place: string | null; plate: string | null;
  state: BusState; note: string | null; leaders: { id: string; name: string }[]; expected: number; boarded: number;
  report: { count: number; note: string | null; by: string; at: number } | null; missing: { id: string; name: string; committee: string }[];
  /* flightAt: only on the way home. The app warns when the bus leaves too late for it. */
  people: { id: string; name: string; committee: string; flightAt?: number | null }[];
}

/* ---- Roster of the OC ----
   GET    /me/shift                any signed-in OC member or facilitator -> MyShift
   GET    /oc/shifts               any OC member -> { shifts: Shift[] }
   PUT    /oc/shifts/:id           [admin] { station, place, role, startsAt, endsAt, personId, backupId, brief }
   DELETE /oc/shifts/:id           [admin]
   POST   /oc/shifts/import        [admin] { rows, preview }  row { station, place, role, startsAt, endsAt, email, backupEmail, brief } -> { ok, errors }
   A push goes to the person 10 minutes before the start. */
export interface Shift {
  id: string; station: string; place: string; role: string; startsAt: number; endsAt: number; brief: string;
  personId: string | null; person: string | null; backupId: string | null; backup: string | null;
}
export interface MyShift { shifts: Shift[]; sessions: { itemId: string; title: string; place: string; startsAt: number; endsAt: number; expected: number; /* The number a facilitator typed. */ count?: number | null }[] }

/* ---- Messages ----
   audience words: all, idg, faci, oc, night, half1, half2, <group id>, committee:<name>, person:<id>, station:<name>
   GET  /oc/messages               [messages] -> { messages: SentMessage[] }
   POST /oc/messages               [messages; urgent safety template also admin] { title, body, audience, exclude?, urgent?, ack?, link?, sendAt?, preview? }
                                   preview -> { count, sample: string[], quiet: boolean }.  Not urgent in quiet hours -> waits until morning.
   POST /oc/messages/:id/cancel    [messages]  only before it was sent
   POST /me/messages/:id/seen      the person confirms a message with ack */
export interface SentMessage {
  id: number; title: string; body: string; audience: string[]; exclude: string[]; urgent: boolean; ack: boolean; link: string | null;
  state: "scheduled" | "sent" | "cancelled"; at: number; author: string; count: number; read: number; notSeen: { id: string; name: string }[];
}

/* ---- Help ----
   GET  /oc/help                   [care] -> { requests: HelpItem[] }   open and taken first, then answered of the last day
   POST /oc/help/:id               [care] { action: "take" | "release" | "answer" | "route" | "reopen", text?, team? }   409 when somebody else holds it
   POST /me/help/:id/reopen        the person who asked { text } */
export type HelpState = "open" | "taken" | "answered";
/* chat: the request shows a chat message, and whether it is still in the chat. */
/* These alert the care team at once and stand above everything else. */
export const URGENT = ["health", "safety", "report"];
export const urgentFirst = (a: { category: string; at: number }, b: { category: string; at: number }): number => +URGENT.includes(b.category) - +URGENT.includes(a.category) || a.at - b.at;
export interface HelpItem {
  chat?: { id: string; there: boolean } | null;
  id: string; category: string; body: string; at: number; person: PersonBrief; room: string | null; state: HelpState; team: string;
  takenBy: string | null; answer: string | null; answeredBy: string | null; reopened: number; photo?: boolean;
}

/* ---- Incidents ----
   GET /oc/incidents [care|admin] -> { incidents: Incident[] };  POST /oc/incidents { id, kind, severity, title, place, personId?, note }
   POST /oc/incidents/:id/notes { text, close? }     never shown to delegates and never in an export for other teams */
export interface Incident {
  id: string; kind: "health" | "safety" | "missing" | "conduct" | "venue" | "other"; severity: "low" | "high"; title: string; place: string;
  person: PersonBrief | null; state: "open" | "closed"; openedAt: number; openedBy: string; notes: { text: string; by: string; at: number }[];
}

/* ---- Agenda ----
   POST /oc/agenda/import          [agenda] { items, preview, version } -> { diff: AgendaDiff, warnings } | { version }    publishes nothing by itself: { notify: false } default
   POST /oc/agenda/preview and /publish keep their shape. Both also return `touches: ("meal" | "bus")[]`.
   When it is not empty, publish needs { vendor: "told" | "not_reached" }.
   DELETE /oc/agenda/items/:id     [agenda] { version, reason } */
export interface AgendaDiff { added: string[]; removed: string[]; changed: { id: string; title: string; fields: string[] }[] }

/* ---- Meals and breakfast ----
   GET  /oc/meals                  [logistics] -> { meals: Meal[], breakfast: BreakfastBoard[] }
   POST /oc/meals/:itemId          [logistics] { count, note? }      the number a person confirmed to the kitchen
   PUT  /oc/breakfast/:day         [logistics] { opensAt, closesAt, options }
   POST /oc/breakfast/:day/order   [logistics|scan] { personId, choice, reason }     also after the cutoff */
export interface Meal { itemId: string; title: string; startsAt: number; place: string; expected: number; diets: Record<string, number>; confirmed: { count: number; note: string | null; by: string; at: number } | null }
export interface BreakfastBoard { day: string; opensAt: number; closesAt: number; options: string[]; eligible: number; totals: Record<string, number>; collected: number; /* Ordered and not collected; released: given to somebody else. */ left: { id: string; name: string; committee: string; choice: string; released: boolean }[]; noAnswer: { id: string; name: string; committee: string }[] }

/* ---- Attention, settings, records ----
   GET  /oc/attention              any OC member -> { items: Attention[] }     only what the caller's duties can act on
   GET  /oc/settings               [admin] -> Settings
   PUT  /oc/contacts               [admin] { contacts: { name, role, phone }[] }
   GET  /oc/audit?before=&q=       [admin] -> { entries: AuditEntry[] }
   GET  /oc/export/:what           [admin] text/csv: people, attendance, breakfast, rooms, buses, travel, feedback (no names), merch
   POST /oc/privacy/erase          [admin] { confirm: "ERASE" }  refused before APP_CLOSES; removes personal data, keeps totals */
export interface Attention { id: string; kind: string; level: "now" | "soon"; title: string; detail: string; since: number | null; link: string }
export interface Settings { contacts: { name: string; role: string; phone: string }[]; jobs: { name: string; lastRunAt: number | null; lastError: string | null }[]; sync: { lastAt: number | null; pending: number };
  devices: { device: string; operator: string; checkpoint: string; unsent: number; seenAt: number }[]; push: { people: number; lastOkAt: number | null; lastFailedAt: number | null; lastError: string | null; /* Failures since the last one that worked. */ failing: number } }

/* ---- Paper lists ----
   GET  /oc/lists/:what             [logistics|people|admin] what = rooms | buses | meals | attendance (?item=<session>) -> PaperList
   POST /oc/breakfast/:day/release  [logistics|scan] { personIds, undo? } -> { count } */
export interface PaperPage { title: string; note: string; head: string[]; rows: string[][] }
export interface PaperChoice { id: string; title: string }
export interface PaperList { at: number; pages: PaperPage[]; choices: PaperChoice[] }
export interface AuditEntry { id: number; actor: string; action: string; target: string; detail: unknown; at: number }

/* ---- Live moments ----
   POST /oc/live { kind, title, options, audience, ballot?, closesAt? }.  Polls of one ballot run at the same time; another kind or ballot closes the old ones.
   GET /live returns { live: Live[] }: all running moments for the person, oldest first. A poll past closesAt accepts no vote. */
export interface LiveBrief { id: number; kind: LiveKind; title: string; ballot: string | null; closesAt: number | null }

/* ---- Merchandise ----
   GET  /oc/merch                  [merch|finance] -> MerchBoard
   GET  /oc/merch/orders?q=&person=&state=  [merch|finance] -> { orders: MerchOrder[] }     q = code, name or committee; person = participant id
   POST /oc/merch/orders/import    [merch] { rows, preview }   row { code, name, email, committee, sku, qty, paid } -> { ok, errors }
   POST /oc/merch/orders/:code/handover [merch] { id, lines: { sku, qty }[], receiver }      409 "already_given" with the first handover
   POST /oc/merch/handover-committee    [merch] { id, committee, receiver, preview }
   POST /oc/merch/handovers/:id/undo    [merch] { reason }
   POST /oc/merch/stock            [merch] { id, sku, kind, qty, reason }       kind "count" sets the starting stock, others move it
   POST /oc/merch/sales            [merch] { id, lines: { sku, qty }[], method, buyerId?, enteredLater? } -> { sale: Sale, qr: string | null }
   GET  /oc/merch/sales?state=     [merch|finance] -> { sales: Sale[] }
   POST /oc/merch/sales/:id/undo   [merch] { reason };   /return { id?, lines, reason };   /exchange { id?, from, to, qty?, reason }  same price only
   POST /oc/merch/sales/:id/confirm [finance] { reference? }        a transfer arrived
   POST /oc/merch/close            [merch] { id, counted, reason? }     reason needed when it differs
   POST /oc/merch/close/:id/confirm [finance] {}      never the person who closed
   PUT  /oc/merch/settings         [merch] { place, hours }             what delegates see
   PUT  /oc/merch/bundles/:dealId  [merch] { lines: { sku, qty }[] }    what is inside a bundle sold on the website; none removes it
   DELETE /oc/merch/holds/:person  [merch] {}           the things go back on sale. A sale with this buyerId also ends the hold
   GET  /me/merch                  -> MyMerch
   PUT  /me/merch/hold             { lines: { sku, qty }[] } -> MyMerch      409 "not_available"; DELETE gives it back
   Money is whole VND. Available = in stock - owed to paid orders - kept for people. A sale or handover locks its products, so the last item is sold once. */
export interface MerchItem { sku: string; productId: string; name: string; size: string | null; price: number; image: string | null; stock: number; owed: number; available: number }
export interface MerchOrder { code: string; source: "website" | "import"; name: string; committee: string; personId: string | null; paid: boolean; lines: { sku: string; name: string; size: string | null; qty: number; given: number }[]; handovers: { id: string; receiver: string; by: string; at: number; undone: boolean; lines: { sku: string; qty: number }[] }[] }
export interface Sale { id: string; at: number; by: string; method: "cash" | "transfer"; total: number; state: "done" | "waiting" | "confirmed" | "undone"; memo: string; buyer: string | null; enteredLater: boolean; lines: { sku: string; name: string; size: string | null; qty: number; price: number; returned: number }[] }
export interface CashClose { id: string; by: string; at: number; from: number; expected: number; counted: number; difference: number; reason: string | null; confirmedBy: string | null }
export const HOLD_MAX = 5;
export interface HoldLine { sku: string; name: string; size: string | null; qty: number; price: number }
export interface MerchHold { person: string; name: string; committee: string; until: number; total: number; lines: HoldLine[] }
export interface MerchBoard {
  holds?: MerchHold[];
  items: MerchItem[]; cash: { since: number; expected: number }; waitingTransfers: number; closes: CashClose[];
  movements: { id: string; sku: string; kind: "count" | "in" | "damaged" | "correction" | "sale" | "handover" | "return"; qty: number; reason: string | null; by: string; at: number }[];
  report: { day: string; sku: string; name: string; soldOnsite: number; revenue: number; given: number }[]; notCollected: number;
  desk: { place: string; hours: string } | null;
  /* Bundles seen in website orders. Without contents an order cannot be handed over. */
  bundles: { dealId: string; name: string; orders: number; lines: { sku: string; qty: number }[] }[];
}
export interface MyMerch { orders: { code: string; paid: boolean; lines: { name: string; size: string | null; qty: number; given: number }[] }[]; desk: { place: string; hours: string } | null; items: { name: string; size: string | null; price: number; image: string | null; soldOut: boolean; sku?: string }[];
  /* Missing from an older API, as is sku. */
  hold?: { until: number; total: number; lines: HoldLine[] } | null }

/* ---- Google Sheets, both ways ----
   GET  /oc/sheets                 [admin|logistics] -> SheetStatus
   POST /oc/sheets/sync            [admin|logistics]
   POST /oc/sheets/conflicts/:id   [admin|logistics] { keep: "app" | "sheet" }
   POST /oc/sheets/paused          [admin|logistics] { tab, take }  take: accept the big change; false: put the app's values back
   GET  /oc/agenda/draft           [agenda] -> SheetDraft; publish it with POST /oc/agenda/import
   POST /oc/agenda/draft/drop      [agenda] { id } */
export interface SheetStatus {
  configured: boolean; url: string | null; lastAt: number | null; lastError: string | null; drafts: number;
  tabs: { name: string; direction: "both" | "to_sheet"; rows: number; lastAt: number | null; paused: { reason: string; people: number; kind: "changes" | "missing" } | null }[];
  conflicts: { id: string; tab: string; row: string; field: string; app: string; sheet: string; at: number; /* Why the sheet cannot win here */ locked: string | null }[];
}
export interface SheetDraft {
  version: number;
  changes: { id: string; title: string; isNew: boolean; fields: { label: string; from: string; to: string }[] }[];
  items: { id: string; startsAt: number; endsAt: number; title: string; about: string | null; place: string; kind: string; audience: string[]; wear: string | null; bring: string | null; lateAfter: number | null }[];
}
