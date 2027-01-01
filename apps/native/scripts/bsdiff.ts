/**
 * A binary patch from one file to the next in the BSDIFF40 format expo-updates applies (its vendored `bspatch.c`,
 * enabled by `EXUpdatesEnableBsdiffPatchSupport`): the phone rebuilds a new bundle from the one it runs plus the patch,
 * so an update's 7 MB bundle costs a few hundred KB over a slow link instead of 3 MB.
 *
 * A port of Colin Percival's bsdiff 4.3 (BSD licence): a suffix array of the old file (Larsson–Sadakane qsufsort), then
 * one pass over the new file that emits control triples (bytes to add to the old file, bytes to insert, how far to
 * seek), the added bytes and the inserted bytes, each block compressed with bzip2 (the `bzip2` command; neither Bun
 * nor Node has it built in).
 */
import { spawnSync } from "node:child_process";

/** Sorts the bucket `I[start..start+len)` by the rank `h` places further on (one ternary split of qsufsort). */
function split(I: Int32Array, V: Int32Array, start: number, len: number, h: number): void {
  for (;;) {
    if (len < 16) {
      for (let k = start, j = 0; k < start + len; k += j) {
        j = 1;
        let x = V[(I[k] ?? 0) + h] ?? 0;
        for (let i = 1; k + i < start + len; i++) {
          const v = V[(I[k + i] ?? 0) + h] ?? 0;
          if (v < x) {
            x = v;
            j = 0;
          }
          if (v === x) {
            const t = I[k + j] ?? 0;
            I[k + j] = I[k + i] ?? 0;
            I[k + i] = t;
            j++;
          }
        }
        for (let i = 0; i < j; i++) V[I[k + i] ?? 0] = k + j - 1;
        if (j === 1) I[k] = -1;
      }
      return;
    }
    const x = V[(I[start + (len >> 1)] ?? 0) + h] ?? 0;
    let jj = 0;
    let kk = 0;
    for (let i = start; i < start + len; i++) {
      const v = V[(I[i] ?? 0) + h] ?? 0;
      if (v < x) jj++;
      if (v === x) kk++;
    }
    jj += start;
    kk += jj;
    let i = start;
    let j = 0;
    let k = 0;
    while (i < jj) {
      const v = V[(I[i] ?? 0) + h] ?? 0;
      if (v < x) i++;
      else if (v === x) {
        const t = I[i] ?? 0;
        I[i] = I[jj + j] ?? 0;
        I[jj + j] = t;
        j++;
      } else {
        const t = I[i] ?? 0;
        I[i] = I[kk + k] ?? 0;
        I[kk + k] = t;
        k++;
      }
    }
    while (jj + j < kk) {
      if (V[(I[jj + j] ?? 0) + h] === x) j++;
      else {
        const t = I[jj + j] ?? 0;
        I[jj + j] = I[kk + k] ?? 0;
        I[kk + k] = t;
        k++;
      }
    }
    if (jj > start) split(I, V, start, jj - start, h);
    for (let n = 0; n < kk - jj; n++) V[I[jj + n] ?? 0] = kk - 1;
    if (jj === kk - 1) I[jj] = -1;
    if (start + len <= kk) return;
    // The upper part, as a loop rather than a call: a long run of one rank would nest too deep.
    len = start + len - kk;
    start = kk;
  }
}

/** The suffix array of `old` (with the empty suffix first), in `oldsize + 1` entries. */
function qsufsort(old: Uint8Array): Int32Array {
  const size = old.length;
  const I = new Int32Array(size + 1);
  const V = new Int32Array(size + 1);
  const buckets = new Int32Array(256);
  for (let i = 0; i < size; i++) {
    const byte = old[i] ?? 0;
    buckets[byte] = (buckets[byte] ?? 0) + 1;
  }
  for (let i = 1; i < 256; i++) buckets[i] = (buckets[i] ?? 0) + (buckets[i - 1] ?? 0);
  for (let i = 255; i > 0; i--) buckets[i] = buckets[i - 1] ?? 0;
  buckets[0] = 0;
  for (let i = 0; i < size; i++) {
    const byte = old[i] ?? 0;
    const slot = (buckets[byte] ?? 0) + 1;
    buckets[byte] = slot;
    I[slot] = i;
  }
  I[0] = size;
  for (let i = 0; i < size; i++) V[i] = buckets[old[i] ?? 0] ?? 0;
  V[size] = 0;
  for (let i = 1; i < 256; i++)
    if (buckets[i] === (buckets[i - 1] ?? 0) + 1) I[buckets[i] ?? 0] = -1;
  I[0] = -1;
  for (let h = 1; I[0] !== -(size + 1); h += h) {
    let len = 0;
    let i = 0;
    while (i < size + 1) {
      if ((I[i] ?? 0) < 0) {
        len -= I[i] ?? 0;
        i -= I[i] ?? 0;
      } else {
        if (len !== 0) I[i - len] = -len;
        len = (V[I[i] ?? 0] ?? 0) + 1 - i;
        split(I, V, i, len, h);
        i += len;
        len = 0;
      }
    }
    if (len !== 0) I[i - len] = -len;
  }
  for (let i = 0; i < size + 1; i++) I[V[i] ?? 0] = i;
  return I;
}

/** How many bytes `old` from `a` and `next` from `b` have in common at their start. */
function matchlen(old: Uint8Array, a: number, next: Uint8Array, b: number): number {
  const most = Math.min(old.length - a, next.length - b);
  let i = 0;
  while (i < most && old[a + i] === next[b + i]) i++;
  return i;
}

/** `memcmp(old + a, next + b, min(…)) < 0`. */
function less(old: Uint8Array, a: number, next: Uint8Array, b: number): boolean {
  const most = Math.min(old.length - a, next.length - b);
  for (let i = 0; i < most; i++) {
    const x = old[a + i] ?? 0;
    const y = next[b + i] ?? 0;
    if (x !== y) return x < y;
  }
  return false;
}

/** The longest match in `old` for `next` from `scan`, by binary search of the suffix array: [length, position]. */
function search(I: Int32Array, old: Uint8Array, next: Uint8Array, scan: number): [number, number] {
  let st = 0;
  let en = old.length;
  while (en - st >= 2) {
    const x = st + ((en - st) >> 1);
    if (less(old, I[x] ?? 0, next, scan)) st = x;
    else en = x;
  }
  const x = matchlen(old, I[st] ?? 0, next, scan);
  const y = matchlen(old, I[en] ?? 0, next, scan);
  return x > y ? [x, I[st] ?? 0] : [y, I[en] ?? 0];
}

/** bsdiff's 8-byte integer: little-endian magnitude, the top bit for a negative sign. */
function offtout(value: number, into: Uint8Array, at: number): void {
  let y = Math.abs(value);
  for (let i = 0; i < 8; i++) {
    into[at + i] = y % 256;
    y = Math.floor(y / 256);
  }
  if (value < 0) into[at + 7] = (into[at + 7] ?? 0) | 0x80;
}

function bzip2(bytes: Uint8Array): Uint8Array {
  const done = spawnSync("bzip2", ["-c", "-9"], { input: bytes, maxBuffer: 1 << 30 });
  if (done.status !== 0)
    throw new Error(`bzip2 failed: ${done.error?.message ?? done.stderr.toString()}`);
  return new Uint8Array(done.stdout);
}

/** The BSDIFF40 patch that turns `old` into `next`. */
export function bsdiff(old: Uint8Array, next: Uint8Array): Uint8Array {
  const I = qsufsort(old);
  const oldsize = old.length;
  const newsize = next.length;
  const db = new Uint8Array(newsize + 1);
  const eb = new Uint8Array(newsize + 1);
  let dblen = 0;
  let eblen = 0;
  const ctrl: number[] = [];

  let scan = 0;
  let len = 0;
  let pos = 0;
  let lastscan = 0;
  let lastpos = 0;
  let lastoffset = 0;
  while (scan < newsize) {
    let oldscore = 0;
    scan += len;
    let scsc = scan;
    for (; scan < newsize; scan++) {
      [len, pos] = search(I, old, next, scan);
      for (; scsc < scan + len; scsc++)
        if (scsc + lastoffset < oldsize && old[scsc + lastoffset] === next[scsc]) oldscore++;
      if ((len === oldscore && len !== 0) || len > oldscore + 8) break;
      if (scan + lastoffset < oldsize && old[scan + lastoffset] === next[scan]) oldscore--;
    }
    if (len === oldscore && scan !== newsize) continue;

    let s = 0;
    let Sf = 0;
    let lenf = 0;
    for (let i = 0; lastscan + i < scan && lastpos + i < oldsize; ) {
      if (old[lastpos + i] === next[lastscan + i]) s++;
      i++;
      if (s * 2 - i > Sf * 2 - lenf) {
        Sf = s;
        lenf = i;
      }
    }
    let lenb = 0;
    if (scan < newsize) {
      s = 0;
      let Sb = 0;
      for (let i = 1; scan >= lastscan + i && pos >= i; i++) {
        if (old[pos - i] === next[scan - i]) s++;
        if (s * 2 - i > Sb * 2 - lenb) {
          Sb = s;
          lenb = i;
        }
      }
    }
    if (lastscan + lenf > scan - lenb) {
      const overlap = lastscan + lenf - (scan - lenb);
      s = 0;
      let Ss = 0;
      let lens = 0;
      for (let i = 0; i < overlap; i++) {
        if (next[lastscan + lenf - overlap + i] === old[lastpos + lenf - overlap + i]) s++;
        if (next[scan - lenb + i] === old[pos - lenb + i]) s--;
        if (s > Ss) {
          Ss = s;
          lens = i + 1;
        }
      }
      lenf += lens - overlap;
      lenb -= lens;
    }
    for (let i = 0; i < lenf; i++)
      db[dblen + i] = (next[lastscan + i] ?? 0) - (old[lastpos + i] ?? 0);
    const extra = scan - lenb - (lastscan + lenf);
    for (let i = 0; i < extra; i++) eb[eblen + i] = next[lastscan + lenf + i] ?? 0;
    dblen += lenf;
    eblen += extra;
    ctrl.push(lenf, extra, pos - lenb - (lastpos + lenf));
    lastscan = scan - lenb;
    lastpos = pos - lenb;
    lastoffset = pos - scan;
  }

  const raw = new Uint8Array(ctrl.length * 8);
  for (const [at, value] of ctrl.entries()) offtout(value, raw, at * 8);
  const ctrlBz = bzip2(raw);
  const diffBz = bzip2(db.subarray(0, dblen));
  const extraBz = bzip2(eb.subarray(0, eblen));
  const patch = new Uint8Array(32 + ctrlBz.length + diffBz.length + extraBz.length);
  patch.set(new TextEncoder().encode("BSDIFF40"), 0);
  offtout(ctrlBz.length, patch, 8);
  offtout(diffBz.length, patch, 16);
  offtout(newsize, patch, 24);
  patch.set(ctrlBz, 32);
  patch.set(diffBz, 32 + ctrlBz.length);
  patch.set(extraBz, 32 + ctrlBz.length + diffBz.length);
  return patch;
}
