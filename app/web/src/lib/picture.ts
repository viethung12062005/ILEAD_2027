/* Turning what the camera sees into small square JPEGs, and handing a finished picture to the phone. */
export interface Shot { source: CanvasImageSource; w: number; h: number; url: string }

const base64 = (c: HTMLCanvasElement, quality: number) => c.toDataURL("image/jpeg", quality).split(",")[1];
function paint(side: number, draw: (g: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const c = document.createElement("canvas"), g = c.getContext("2d")!;
  c.width = c.height = side; g.fillStyle = "#F8E8D2"; g.fillRect(0, 0, side, side); g.imageSmoothingQuality = "high"; draw(g);
  return c;
}
/* Lower quality until it fits, so a very detailed picture is still accepted. */
function fit(c: HTMLCanvasElement, bytes: number, from: number): string {
  let out = "";
  for (const q of [from, .62, .48, .34]) { out = base64(c, q); if (out.length * .75 <= bytes) break; }
  return out;
}
/* `at` runs from 0 to 1 along the longer side: which part of a tall or wide picture is kept. */
export function square(s: Shot, at: number): { image: string; thumb: string } {
  const side = Math.min(s.w, s.h), x = (s.w - side) * at, y = (s.h - side) * at;
  const big = paint(Math.max(240, Math.min(960, side)), (g) => g.drawImage(s.source, x, y, side, side, 0, 0, g.canvas.width, g.canvas.height));
  return { image: fit(big, 480_000, .8), thumb: fit(paint(240, (g) => g.drawImage(big, 0, 0, 240, 240)), 50_000, .74) };
}
/* The whole picture on a square sheet: a report must not lose its edges. */
export function whole(s: Shot): string {
  const k = 800 / Math.max(s.w, s.h), w = s.w * k, h = s.h * k;
  return fit(paint(800, (g) => g.drawImage(s.source, (800 - w) / 2, (800 - h) / 2, w, h)), 150_000, .7);
}
/* A map needs readable names: a larger square sheet, nothing cut off. */
export function sheet(s: Shot): string {
  const side = 1400, k = side / Math.max(s.w, s.h), w = s.w * k, h = s.h * k;
  return fit(paint(side, (g) => g.drawImage(s.source, (side - w) / 2, (side - h) / 2, w, h)), 400_000, .8);
}
export async function open(file: Blob): Promise<Shot> {
  const url = URL.createObjectURL(file), img = new Image();
  img.src = url;
  try { await img.decode(); } catch { URL.revokeObjectURL(url); throw new Error("This file could not be opened as a picture. Choose another one."); }
  return { source: img, w: img.naturalWidth, h: img.naturalHeight, url };
}
export async function grab(v: HTMLVideoElement): Promise<Shot> {
  const side = Math.min(v.videoWidth, v.videoHeight), c = paint(side, (g) => g.drawImage(v, (v.videoWidth - side) / 2, (v.videoHeight - side) / 2, side, side, 0, 0, side, side));
  const blob = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("The picture could not be taken. Try again."))), "image/jpeg", .92));
  return { source: c, w: side, h: side, url: URL.createObjectURL(blob) };
}
/* The phone's own share sheet where there is one, else a download. */
export async function handOver(blob: Blob, name: string): Promise<void> {
  const file = new File([blob], name, { type: blob.type });
  try {
    if (navigator.canShare?.({ files: [file] })) { await navigator.share({ files: [file] }); return; }
  } catch (e) { if ((e as Error).name === "AbortError") return; throw e; }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
/* A Locket is small on purpose: 400 px and a thumbnail of 96 px, about 17 KB and 2 KB, for one shared line. `at` is the same slider as for a Moment. */
export function locket(s: Shot, at: number): { image: string; thumb: string } {
  const side = Math.min(s.w, s.h), x = (s.w - side) * at, y = (s.h - side) * at;
  const big = paint(400, (g) => g.drawImage(s.source, x, y, side, side, 0, 0, 400, 400));
  return { image: fit(big, 55_000, .55), thumb: fit(paint(96, (g) => g.drawImage(big, 0, 0, 96, 96)), 7_000, .5) };
}
