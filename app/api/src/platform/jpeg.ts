/* Reads the parts of a JPEG and rebuilds it with only what is needed to draw it. Exif, XMP and text (place, phone model, time) are dropped here
   as well as on the phone, because Safari writes an Exif part even into a picture made by the page. */
import { bad } from "./http.ts";

const SOF = new Set([0xc0, 0xc1, 0xc2]);
const keep = (marker: number, part: Buffer) => {
  if (marker === 0xe0 || marker === 0xee) return true;
  if (marker === 0xe2) return part.toString("latin1", 4, 15) === "ICC_PROFILE";
  return !(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe;
};

export function cleanJpeg(value: unknown, field: string, maxBytes: number, maxSide: number): Buffer {
  const wrong = () => bad(`"${field}" is not a photo this app can use.`);
  if (typeof value !== "string" || !value || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) throw wrong();
  if (value.length * 0.75 > maxBytes + 3) throw bad(`"${field}" is too large.`);
  const b = Buffer.from(value, "base64"), out: Buffer[] = [Buffer.from([0xff, 0xd8])];
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) throw wrong();
  let at = 2, sized = false, drawn = false;
  while (at + 1 < b.length) {
    if (b[at] !== 0xff) throw wrong();
    const marker = b[at + 1];
    if (marker === 0xff) { at++; continue; }
    if (marker === 0xd9) {
      if (!sized || !drawn) throw wrong();
      /* Anything after the end of the picture is left out. */
      return Buffer.concat([...out, Buffer.from([0xff, 0xd9])]);
    }
    if (at + 4 > b.length) throw wrong();
    const size = b.readUInt16BE(at + 2);
    let end = at + 2 + size;
    if (size < 2 || end > b.length) throw wrong();
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      if (!SOF.has(marker) || sized || size < 8) throw wrong();
      const h = b.readUInt16BE(at + 5), w = b.readUInt16BE(at + 7);
      if (Math.min(w, h) < 40 || Math.abs(w - h) > 2) throw wrong();
      if (Math.max(w, h) > maxSide) throw bad(`"${field}" is too large.`);
      sized = true;
    }
    if (marker === 0xda) {
      if (!sized) throw wrong();
      /* The picture data runs to the next real marker. */
      while (end + 1 < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && b[end + 1] !== 0xff && !(b[end + 1] >= 0xd0 && b[end + 1] <= 0xd7))) end++;
      drawn = true;
    }
    const part = b.subarray(at, end);
    if (keep(marker, part)) out.push(part);
    at = end;
  }
  throw wrong();
}
