/** The colours of a simulator's screenshot (`simctl io … screenshot`), and pictures and a PDF to show in one, for a check that has to see them. */
import { readFile } from "node:fs/promises";
import { deflateSync, inflateSync } from "node:zlib";

export type Rgb = readonly [red: number, green: number, blue: number];

/** Reads a PNG as the simulator writes it (8 bits a channel, not interlaced): the colour at a share of its width and height. */
export async function pictureOf(path: string): Promise<(x: number, y: number) => Rgb> {
  const file = await readFile(path);
  const [width, height] = [file.readUInt32BE(16), file.readUInt32BE(20)];
  const [depth, kind, interlaced] = [file[24], file[25], file[28]];
  if (depth !== 8 || (kind !== 2 && kind !== 6) || interlaced !== 0)
    throw new Error(`${path}: a PNG of another kind (${depth} bits, type ${kind})`);
  const packed: Buffer[] = [];
  for (let at = 8; at < file.length; at += file.readUInt32BE(at) + 12)
    if (file.toString("latin1", at + 4, at + 8) === "IDAT")
      packed.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)));
  const data = inflateSync(Buffer.concat(packed));
  const size = kind === 6 ? 4 : 3;
  const row = width * size + 1;
  const byte = (at: number): number => data[at] as number;
  // Each row says first how its bytes were made from those at their left (a), above (b) and between (c).
  for (let y = 0; y < height; y++)
    for (let at = y * row + 1; at < (y + 1) * row; at++) {
      const inside = at - y * row > size;
      const a = inside ? byte(at - size) : 0;
      const b = y > 0 ? byte(at - row) : 0;
      const c = inside && y > 0 ? byte(at - row - size) : 0;
      data[at] = byte(at) + ([0, a, b, (a + b) >> 1, nearest(a, b, c)][byte(y * row)] ?? 0);
    }
  return (x, y) => {
    const at = Math.floor(y * height) * row + 1 + Math.floor(x * width) * size;
    return [byte(at), byte(at + 1), byte(at + 2)];
  };
}

/** PNG's Paeth predictor: of the three, the one closest to a + b - c. */
function nearest(a: number, b: number, c: number): number {
  const [toA, toB, toC] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
  if (toA <= toB && toA <= toC) return a;
  return toB <= toC ? b : c;
}

/** The share of a picture's points within `off` of a colour, each channel (a display's own colours differ a little). */
export function shareOf(at: (x: number, y: number) => Rgb, colour: Rgb, off = 32): number {
  let [seen, near] = [0, 0];
  for (let y = 0.005; y < 1; y += 0.01)
    for (let x = 0.0125; x < 1; x += 0.025) {
      seen++;
      if (at(x, y).every((value, channel) => Math.abs(value - (colour[channel] ?? 0)) <= off))
        near++;
    }
  return near / seen;
}

/** A PDF of one page in one colour, with a few words on it; all of the page is a link to `link`. */
export function plainPdf(colour: Rgb, link: string): string {
  const page = `${colour.map((channel) => (channel / 255).toFixed(3)).join(" ")} rg 0 0 612 792 re f\nBT /F1 36 Tf 1 1 1 rg 72 700 Td (A page of the paper) Tj ET\n`;
  const objects = [
    "<</Type/Catalog/Pages 2 0 R>>",
    "<</Type/Pages/Kids[3 0 R]/Count 1>>",
    "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>/Annots[6 0 R]>>",
    `<</Length ${page.length}>>\nstream\n${page}endstream`,
    "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
    `<</Type/Annot/Subtype/Link/Rect[0 0 612 792]/Border[0 0 0]/A<</S/URI/URI(${link})>>>>`,
  ];
  let file = "%PDF-1.4\n";
  const places = objects.map((object, at) => {
    const place = file.length;
    file += `${at + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(place).padStart(10, "0")} 00000 n \n`;
  });
  const table = file.length;
  return `${file}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.join("")}trailer\n<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${table}\n%%EOF\n`;
}

/** A PNG of one colour; `packed` false keeps every byte of it, for a file as long as a photo's. */
export function plainPng(width: number, height: number, colour: Rgb, packed: boolean): Buffer {
  const row = Buffer.concat([Buffer.from([0]), ...Array(width).fill(Buffer.from(colour))]);
  const rows = Buffer.concat(Array(height).fill(row));
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  // 8 bits a channel, red, green and blue.
  head.set([8, 2], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(rows, { level: packed ? 9 : 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function chunk(name: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(name, "latin1"), data]);
  const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)];
  length.writeUInt32BE(data.length);
  check.writeUInt32BE(Bun.hash.crc32(body));
  return Buffer.concat([length, body, check]);
}
