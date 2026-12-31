/* Delegate Tracking Tool: what the sync worker writes besides the two registration tabs (README "Delegate Tracking Tool").
   buildTracking turns the database into the tracking tabs; syncTracking does the Sheets calls (a handful per sync). A tab whose builder throws is
   left as it was and only its name is logged, never a cell value. */
import { SITE } from "./catalog.js";
import { loadModel } from "./trackingModel.js";
import { officialDelegates, feeSubmission, groupPass, formGrading, specialMeals, roundTab, roundTabName, packageTabList, packagePass } from "./trackingTabs.js";
import { LIVE, GOALS, goalsTab, parseGoals, liveUpdate } from "./trackingLive.js";
import { MERCH, MERCH_NO_PROOF, loadMerch, merchTracking, merchNoProof } from "./trackingMerch.js";
import { styleRequests, tabWidth } from "./trackingStyle.js";

const FIXED = ["Official Delegates", "Fee Submission", "Group Pass", "Form Grading", "Form Grading IDG", "Special Meals", MERCH, MERCH_NO_PROOF];
const baseNames = () => [LIVE, GOALS, ...SITE.rounds.map(roundTabName), ...FIXED];
/* `taken` are the tab names the worker uses outside this module (the two registration tabs). */
const packageTabs = (packageIds, taken = []) => packageTabList(packageIds, [...baseNames(), ...taken]);
/* The package tabs come last, so missing ones are added after the other tabs. */
export const trackingTabNames = (packageIds = [], taken = []) => [...baseNames(), ...packageTabs(packageIds, taken).map((t) => t.name)];

/* reg = { vn, idg } as built by the worker: { head, rows, meta: [{ code, position }] } per delegate type, table = the admin export. */
export async function buildTracking({ db, reg, table, answers, now, siteUrl, goals, packageIds = [], taken = [], log = console }) {
  const model = await loadModel({ db, table, answers, now });
  const tabs = [];
  const failed = [];
  const add = (name, build) => {
    try { tabs.push(build()); } catch (e) { failed.push(name); log.error("[sheets_sync] tab_build_failed", name, String(e?.code || "error")); }
  };
  add(LIVE, () => liveUpdate(model, goals));
  for (const round of SITE.rounds) {
    const type = round.id === "idg" ? "idg" : "vn";
    add(roundTabName(round), () => roundTab({ round, type, reg: reg[type], model, siteUrl }));
  }
  add("Official Delegates", () => officialDelegates(model));
  add("Fee Submission", () => feeSubmission(model));
  add("Group Pass", () => groupPass(model));
  add("Form Grading", () => formGrading(model, false));
  add("Form Grading IDG", () => formGrading(model, true));
  add("Special Meals", () => specialMeals(model));
  const merch = await loadMerch(db).catch((error) => ({ error }));
  const withMerch = (build) => () => { if (merch.error) throw merch.error; return build(merch, now); };
  add(MERCH, withMerch(merchTracking));
  add(MERCH_NO_PROOF, withMerch(merchNoProof));
  for (const t of packageTabs(packageIds, taken)) add(t.name, () => packagePass(model, t));
  return { tabs, failed };
}

/* Creates the missing tabs, writes the Goals template only into a tab created now (an existing Goals tab is never written, only read),
   rewrites the other tabs in one clear and one RAW write, and styles them in one batchUpdate. `existing` is what ensureTabs returned. */
export async function syncTracking({ client, build, existing, names = trackingTabNames() }) {
  const info = existing; // Map title -> { sheetId, created, merges }, plus chartIds
  const goalsInfo = info.get(GOALS);
  let goals = new Map();
  if (goalsInfo && !goalsInfo.created) goals = parseGoals(await client.readValues(`${client.quote(GOALS)}!A2:B500`));
  const { tabs, failed } = await build(goals);
  const writes = tabs.filter((t) => names.includes(t.name));
  const fresh = goalsInfo?.created ? [goalsTab()] : [];
  /* Every tab that is written or styled gets room first: the Goals tab too, whose rows the organisers may have trimmed. */
  await client.fit([...writes, goalsTab()].map((t) => ({ name: t.name, rows: t.rows, min: t.style?.grid })));
  /* A value written under an old merge would be hidden: merges that reach into our columns are removed first, each by its own exact range
     (the API refuses to unmerge part of a merge). Merges beside our columns stay. */
  const ours = new Map();
  const beside = new Map();
  for (const t of writes) {
    const all = info.get(t.name)?.merges || [];
    const width = tabWidth(t.rows);
    ours.set(t.name, all.filter((m) => (m.startColumnIndex ?? 0) < width));
    beside.set(t.name, all.filter((m) => (m.startColumnIndex ?? 0) >= width));
  }
  await client.batchUpdate([...ours.values()].flat().map((range) => ({ unmergeCells: { range } })));
  await client.writeTabs([...writes, ...fresh]);
  const requests = [];
  /* Goals belongs to the organisers once it exists: it is formatted only in the sync that creates it. */
  for (const t of [...writes, ...fresh]) {
    const i = info.get(t.name);
    if (i && i.sheetId != null) requests.push(...styleRequests(t, { ...i, merges: beside.get(t.name) }, info.chartIds));
  }
  await client.batchUpdate(requests);
  return { failed };
}
