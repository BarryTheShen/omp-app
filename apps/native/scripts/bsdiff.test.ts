import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { bsdiff } from "./bsdiff";

const unbzip2 = (bytes: Uint8Array): Uint8Array =>
  new Uint8Array(spawnSync("bzip2", ["-d", "-c"], { input: bytes, maxBuffer: 1 << 28 }).stdout);

/** bsdiff's 8-byte integer, as `offtin` in expo-updates' `bspatch.c` reads it. */
function offtin(bytes: Uint8Array, at: number): number {
  let y = (bytes[at + 7] ?? 0) & 0x7f;
  for (let i = 6; i >= 0; i--) y = y * 256 + (bytes[at + i] ?? 0);
  return (bytes[at + 7] ?? 0) & 0x80 ? -y : y;
}

/** What the phone does with a patch (`bspatch.c`): the new file from the old one. */
function bspatch(old: Uint8Array, patch: Uint8Array): Uint8Array {
  expect(new TextDecoder().decode(patch.subarray(0, 8))).toBe("BSDIFF40");
  const ctrlLen = offtin(patch, 8);
  const diffLen = offtin(patch, 16);
  const next = new Uint8Array(offtin(patch, 24));
  const ctrl = unbzip2(patch.subarray(32, 32 + ctrlLen));
  const diff = unbzip2(patch.subarray(32 + ctrlLen, 32 + ctrlLen + diffLen));
  const extra = unbzip2(patch.subarray(32 + ctrlLen + diffLen));
  let oldpos = 0;
  let newpos = 0;
  let d = 0;
  let e = 0;
  for (let c = 0; newpos < next.length; c += 24) {
    const [add, insert, seek] = [offtin(ctrl, c), offtin(ctrl, c + 8), offtin(ctrl, c + 16)];
    for (let i = 0; i < add; i++) {
      next[newpos + i] =
        (diff[d + i] ?? 0) + (oldpos + i < old.length ? (old[oldpos + i] ?? 0) : 0);
    }
    d += add;
    newpos += add;
    oldpos += add;
    next.set(extra.subarray(e, e + insert), newpos);
    e += insert;
    newpos += insert;
    oldpos += seek;
  }
  return next;
}

/** Bytes a bundle might hold: repetitive structure with varied values, from a fixed seed. */
function bundleLike(size: number, seed: number): Uint8Array {
  const bytes = new Uint8Array(size);
  let x = seed;
  for (let i = 0; i < size; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    bytes[i] = i % 7 === 0 ? 0x2a : (x >>> 16) & 0xff;
  }
  return bytes;
}

describe("bsdiff", () => {
  test("the patch rebuilds the new bundle from the old after insertions, deletions and changed bytes, and is far smaller", () => {
    const old = bundleLike(200_000, 7);
    const next = new Uint8Array([
      ...old.subarray(0, 50_000),
      ...bundleLike(3_000, 99), // inserted
      ...old.subarray(60_000, 120_000), // 10 000 deleted before it
      ...old.subarray(120_000, 200_000).map((byte, i) => (i % 500 === 0 ? byte ^ 0xff : byte)),
    ]);
    const patch = bsdiff(old, next);
    expect(bspatch(old, patch)).toEqual(next);
    expect(patch.length).toBeLessThan(next.length / 10);
  });

  test("an empty old file or an empty new one still makes a patch that applies", () => {
    const some = bundleLike(5_000, 3);
    expect(bspatch(new Uint8Array(0), bsdiff(new Uint8Array(0), some))).toEqual(some);
    expect(bspatch(some, bsdiff(some, new Uint8Array(0)))).toEqual(new Uint8Array(0));
  });
});
