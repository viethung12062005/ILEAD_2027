/* File-name checks are advisory and apply only to Vietnam ID card photos. */
export function checkFileName(kind, originalName, registration, data = {}) {
  const match = /^id_(front|back)(?:_([23]))?$/.exec(kind);
  if (!match || registration.delegateType === "idg") return { nameOk: null, expectedName: null };
  const person = match[2] ? (data.members || [])[Number(match[2]) - 2] : data;
  const name = person?.full_name || (!match[2] ? registration.name : "");
  const entity = person?.entity || person?.nation;
  if (!name || !entity) return { nameOk: null, expectedName: null };
  const expectedName = `${name} - ${entity} - ${match[1] === "front" ? "Front" : "Back"}`;
  const normalize = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase().replace(/\s*-\s*/g, " - ").replace(/\s+/g, " ").trim();
  const nameOk = originalName == null ? null : normalize(originalName.replace(/\.[^.]*$/, "")) === normalize(expectedName);
  return { nameOk, expectedName };
}
