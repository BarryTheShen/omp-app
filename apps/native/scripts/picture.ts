/** The colours of a simulator's screenshot (`simctl io … screenshot`), for a check that has to see one. */
import { readFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";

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
