/* One day of my photos on one sheet, 1080 by 1350, ready for a story or a wall at home. */
import { dateLabel, DAYS, at } from "../../../shared/conference.ts";
import type { Photo } from "../../../shared/photos.ts";
import { pictureOf } from "./photos.ts";

/* How many pictures stand in each row. */
const ROWS: Record<number, number[]> = { 1: [1], 2: [1, 1], 3: [1, 2], 4: [2, 2], 5: [2, 3], 6: [2, 2, 2], 7: [2, 3, 2], 8: [3, 2, 3], 9: [3, 3, 3] };
const load = async (src: string) => { const i = new Image(); i.src = src; await i.decode(); return i; };

export async function keepsake(day: string, photos: Photo[], name: string): Promise<Blob> {
  const list = [...photos].sort((a, b) => a.takenAt - b.takenAt).slice(0, 9), images = await Promise.all(list.map((p) => load(pictureOf(p.id)))), edge = await load("/art/selvedge.svg");
  await Promise.all([document.fonts.load("80px Lourena"), document.fonts.load("600 34px Montserrat"), document.fonts.load("400 28px Montserrat")]);
  const c = document.createElement("canvas"), g = c.getContext("2d")!, W = 1080, M = 64, GAP = 10, TOP = 104, SIDE = W - 2 * M;
  c.width = W; c.height = 1350; g.imageSmoothingQuality = "high";
  g.fillStyle = "#F8E8D2"; g.fillRect(0, 0, W, 1350);
  for (let x = 0; x < W; x += 240) { g.drawImage(edge, x, 0, 240, 40); g.drawImage(edge, x, 1310, 240, 40); }
  const rows = ROWS[images.length], h = (SIDE - GAP * (rows.length - 1)) / rows.length;
  let n = 0;
  rows.forEach((count, r) => {
    const w = (SIDE - GAP * (count - 1)) / count;
    for (let i = 0; i < count; i++) {
      const img = images[n++], k = Math.max(w / img.width, h / img.height), sw = w / k, sh = h / k;
      g.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, M + i * (w + GAP), TOP + r * (h + GAP), w, h);
    }
  });
  const known = DAYS.find((d) => d.date === day);
  g.fillStyle = "#123F65"; g.font = "80px Lourena";
  const title = known?.theme ?? "On the road to ILEAD"; let size = 80;
  while (g.measureText(title).width > SIDE && size > 44) g.font = `${size -= 4}px Lourena`;
  g.fillText(title, M, 1164);
  g.font = "600 34px Montserrat"; g.fillText(name, M, 1222);
  g.font = "400 28px Montserrat"; g.fillText(`${dateLabel(at(day, "12:00"))}, ILEAD 2027, AIESEC in Vietnam`, M, 1266);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("The picture could not be made."))), "image/jpeg", .9));
}
