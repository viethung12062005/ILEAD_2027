/* Maps of the venue. A pin stands at x and y, from 0 to 1000 of the square picture. */
export interface Pin { label: string; x: number; y: number }
export interface VenueMap { id: string; title: string; note: string | null; version: number; pins: Pin[] }
export const MAPS_MAX = 8, PINS_MAX = 40;

const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/* The pin of a place from the agenda. "Main hall, floor 1" finds the pin "Main hall"; the longest name wins. */
export function pinOf(maps: VenueMap[] | undefined, place: string | null | undefined): { map: VenueMap; pin: Pin } | null {
  const want = ` ${plain(place ?? "")} `;
  let best: { map: VenueMap; pin: Pin } | null = null, size = 0;
  for (const map of maps ?? []) for (const pin of map.pins) { const name = plain(pin.label); if (name && name.length > size && want.includes(` ${name} `)) { best = { map, pin }; size = name.length; } }
  return best;
}
