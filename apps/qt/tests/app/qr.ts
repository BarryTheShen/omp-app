/** Data bytes of each block, and how many blocks, by version (error correction M). */
const BLOCKS = [
  [16, 1],
  [28, 1],
  [44, 1],
  [32, 2],
  [43, 2],
  [27, 4],
] as const;
const MASKS: readonly ((row: number, column: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];
const LETTERS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

/**
 * What the QR code in a picture holds, read as a phone's camera does: the app tells it nowhere else. Only for codes as the
 * app draws them: upright, in whole pixels, black on white with nothing else in the picture, up to version 6 (106 bytes).
 * `gray` is a byte a pixel, `width` to a row.
 */
export function readQr(gray: Uint8Array, width: number): string {
  const black = (x: number, y: number): boolean => (gray[y * width + x] ?? 255) < 128;
  const at = [...gray.keys()].filter((place) => (gray[place] ?? 255) < 128);
  if (at.length === 0) throw new Error("no code in the picture");
  const left = Math.min(...at.map((place) => place % width));
  const top = Math.floor((at[0] ?? 0) / width);
  const tall = Math.floor((at.at(-1) ?? 0) / width) - top + 1;
  // The first corner's mark is 7 squares wide.
  let mark = 0;
  while (black(left + mark, top)) mark += 1;
  const cell = mark / 7;
  const size = tall / cell;
  const version = (size - 17) / 4;
  const [bytes, blocks] = BLOCKS[version - 1] ?? [];
  if (bytes === undefined || blocks === undefined)
    throw new Error(`not a code that is read here: ${tall} px of ${cell}`);
  const dark = (row: number, column: number): boolean =>
    black(left + Math.floor((column + 0.5) * cell), top + Math.floor((row + 0.5) * cell));

  // Which mask lies over it stands beside the first mark, itself laid over with 101.
  const masked = [2, 3, 4].map((column) => dark(8, column) !== (column !== 3));
  const mask = MASKS[masked.reduce((all, bit) => all * 2 + Number(bit), 0)] as (typeof MASKS)[0];
  const last = size - 7;
  const drawn = (r: number, c: number): boolean =>
    (r < 9 && (c < 9 || c >= size - 8)) ||
    (r >= size - 8 && c < 9) ||
    r === 6 ||
    c === 6 ||
    (version > 1 && Math.abs(r - last) < 3 && Math.abs(c - last) < 3);
  // Two columns at a time from the right, up and down in turn; the column of the dotted line is none of them.
  const read: number[] = [];
  let up = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right -= 1;
    for (let step = 0; step < size; step += 1)
      for (const c of [right, right - 1]) {
        const r = up ? size - 1 - step : step;
        if (!drawn(r, c)) read.push(Number(dark(r, c) !== mask(r, c)));
      }
    up = !up;
  }
  const word = (place: number): number[] => read.slice(place * 8, place * 8 + 8);
  // The blocks' bytes lie in turn.
  const bits = Array.from({ length: blocks }, (_, block) =>
    Array.from({ length: bytes }, (_, n) => word(n * blocks + block)),
  ).flat(2);
  let next = 0;
  const take = (count: number): number => {
    next += count;
    return bits.slice(next - count, next).reduce((all, bit) => all * 2 + bit, 0);
  };
  let text = "";
  for (let kind = take(4); kind !== 0 && next < bits.length; kind = take(4)) {
    if (kind === 1)
      for (let left = take(10); left > 0; left -= 3) {
        const digits = Math.min(left, 3);
        text += String(take([0, 4, 7, 10][digits] as number)).padStart(digits, "0");
      }
    else if (kind === 2)
      for (let left = take(9); left > 0; left -= 2) {
        const two = take(left === 1 ? 6 : 11);
        text += left === 1 ? LETTERS[two] : `${LETTERS[Math.floor(two / 45)]}${LETTERS[two % 45]}`;
      }
    else if (kind === 4)
      for (let left = take(8); left > 0; left -= 1) text += String.fromCharCode(take(8));
    else throw new Error(`a part of kind ${kind} is not read here`);
  }
  return text;
}
