/* Build the stored name of every upload from the registration, never from the uploaded basename:
   "[full name] - [LC/OE or nation] - Front | Back | Portrait | HR Approval | Passport 1 | Passport 2 | Passport 3", keeping a safe extension.
   Kinds: id_front / id_back (and _2, _3 for group members), portrait (_2, _3), hr_approval (_2, _3), the IDG passport and newbie_letter.
   `seq` is the 1-based position of the file inside its kind; only the passport uses it. Other kinds return null (kept as uploaded). */
const LABELS = { portrait: "Portrait", hr_approval: "HR Approval", newbie_letter: "HR Approval" };
export function canonicalIdName(kind, originalName, registration, data = {}, detectedExt, seq = 1) {
  const match = /^(id_front|id_back|portrait|hr_approval|passport|newbie_letter)(?:_([23]))?$/.exec(kind);
  if (!match) return null;
  const person = match[2] ? (data.members || [])[Number(match[2]) - 2] : data;
  const name = person?.full_name || (match[2] ? `Member ${match[2]}` : registration.name);
  const entity = person?.entity || person?.lc_oe_ig || person?.nation || person?.citizenship;
  const what = match[1] === "id_front" ? "Front" : match[1] === "id_back" ? "Back" : match[1] === "passport" ? `Passport ${Math.min(Math.max(Number(seq) || 1, 1), 3)}` : LABELS[match[1]];
  const base = [name, entity, what].filter(Boolean).join(" - ")
    // eslint-disable-next-line no-control-regex -- control characters are stripped from stored file names on purpose
    .replace(/[\\/:*?"<>|\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim();
  const ext = /\.([a-z0-9]+)$/i.exec(originalName || "")?.[1];
  const valid = detectedExt === "jpg" ? ["jpg", "jpeg"] : [detectedExt];
  /* A stored file of an unrecognised type keeps the extension it has, or gets none. */
  const suffix = ext && (!detectedExt || valid.includes(ext.toLowerCase())) ? ext : detectedExt;
  return suffix ? `${base}.${suffix}` : base;
}
