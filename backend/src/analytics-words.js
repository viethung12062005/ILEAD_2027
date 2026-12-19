/* How a campaign word and a referring host are cleaned, shared by the visit counter and the registration journey log. */
const str = (v) => (typeof v === "string" ? v.trim() : "");

/* A campaign word: lower case, a-z 0-9 _ - . only, at most 60 characters. */
export function slug(v) {
  return str(v).toLowerCase().replace(/\s+/g, "_").replace(/[^a-z0-9_.-]/g, "").slice(0, 60);
}

export function hostOf(v) {
  const h = str(v).toLowerCase().replace(/^www\./, "");
  return /^[a-z0-9.-]{1,100}$/.test(h) && h.includes(".") ? h : "";
}
