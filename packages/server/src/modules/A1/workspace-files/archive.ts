import type { FileHandle } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { createGunzip } from "node:zlib";
import {
  ARCHIVE_ENDINGS,
  type FolderPath,
  MAX_ARCHIVE_ENTRIES,
  type WorkspaceArchiveEntry,
  type WorkspaceArchiveResult,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { folderRoot, followInside, invalidFailure } from "./paths";
import { openFile } from "./read";

/** How long the server reads one TAR, which has its names all over it; a TAR.GZ is unpacked as it is read. */
export const ARCHIVE_MS = 10_000;
/** All names of one answer together, in letters: an archive may hold ten thousand long ones. */
const MOST_LETTERS = 1_000_000;
const MOST_NAME_LETTERS = 1_000;
const READ_BYTES = 8 * 1024;
/** What a TAR may say about one file in a block of its own (a long name). */
const MOST_ABOUT_BYTES = 1024 * 1024;

/** It is no archive of its kind, or ends too early. */
class Damaged extends Error {}
/** Its time is over. */
class Stopped extends Error {}

/** The bytes of an archive in their order. */
interface Source {
  /** The next `length` bytes; fewer only where they end. */
  take(length: number): Promise<Buffer>;
  skip(length: number): Promise<void>;
}

/** A file from `at` on, up to `end`. */
class FileSource implements Source {
  readonly #handle: FileHandle;
  readonly #end: number;
  #at: number;
  #held: Buffer = Buffer.alloc(0);

  constructor(handle: FileHandle, at: number, end: number) {
    this.#handle = handle;
    this.#at = at;
    this.#end = end;
  }

  async take(length: number): Promise<Buffer> {
    if (this.#held.length < length) {
      const wanted = Math.min(Math.max(length, READ_BYTES), this.#end - this.#at);
      const read = Buffer.alloc(Math.max(0, wanted));
      let got = 0;
      while (got < read.length) {
        const { bytesRead } = await this.#handle.read(read, got, read.length - got, this.#at + got);
        if (bytesRead === 0) break;
        got += bytesRead;
      }
      this.#held = read.subarray(0, got);
    }
    const taken = this.#held.subarray(0, length);
    this.#held = this.#held.subarray(taken.length);
    this.#at += taken.length;
    return taken;
  }

  async skip(length: number): Promise<void> {
    this.#at += length;
    this.#held = this.#held.subarray(length);
    if (this.#at > this.#end) throw new Damaged();
  }
}

/** What a stream gives, in its order, while there is time. */
class StreamSource implements Source {
  readonly #chunks: AsyncIterator<Buffer>;
  readonly #until: number;
  #held: Buffer = Buffer.alloc(0);

  constructor(chunks: AsyncIterable<Buffer>, until: number) {
    this.#chunks = chunks[Symbol.asyncIterator]();
    this.#until = until;
  }

  /** The stream's next bytes; null at its end. */
  async #next(): Promise<Buffer | null> {
    if (performance.now() > this.#until) throw new Stopped();
    const next = await this.#chunks.next();
    return next.done === true ? null : next.value;
  }

  async take(length: number): Promise<Buffer> {
    const parts = [this.#held];
    let got = this.#held.length;
    while (got < length) {
      const next = await this.#next();
      if (next === null) break;
      parts.push(next);
      got += next.length;
    }
    const all = parts.length === 1 ? this.#held : Buffer.concat(parts);
    this.#held = all.subarray(length);
    return all.subarray(0, length);
  }

  async skip(length: number): Promise<void> {
    let left = length;
    while (left > this.#held.length) {
      left -= this.#held.length;
      const next = await this.#next();
      if (next === null) throw new Damaged();
      this.#held = next;
    }
    this.#held = this.#held.subarray(left);
  }
}

async function exactly(source: Source, length: number): Promise<Buffer> {
  const bytes = await source.take(length);
  if (bytes.length < length) throw new Damaged();
  return bytes;
}

/** The names found so far. */
class Listing {
  readonly entries: WorkspaceArchiveEntry[] = [];
  #letters = 0;

  /** Whether one more has its place. */
  get full(): boolean {
    return this.entries.length === MAX_ARCHIVE_ENTRIES || this.#letters > MOST_LETTERS;
  }

  add(name: string, size: number, modifiedMs: number | null): void {
    const path = shownName(name);
    const directory = path.endsWith("/");
    this.#letters += path.length;
    this.entries.push({
      path,
      size: directory ? 0 : Math.min(size, Number.MAX_SAFE_INTEGER),
      ...(modifiedMs !== null && Number.isSafeInteger(modifiedMs) && modifiedMs > 0
        ? { modifiedMs }
        : {}),
      ...(directory ? { directory } : {}),
    });
  }
}

/** A name as it may stand on a page: it is only read, never a path; what would hide or turn its letters shows as `�`. */
const shownName = (name: string): string =>
  name
    .slice(0, MOST_NAME_LETTERS)
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
    .replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "\ufffd") ||
  "\ufffd";

/** What is inside a ZIP, TAR or TAR.GZ file, read from its list of names: nothing is unpacked to the disk. */
export async function listArchive(
  args: { readonly folder: FolderPath; readonly path: WorkspaceRelativePath },
  within = ARCHIVE_MS,
): Promise<WorkspaceArchiveResult> {
  const name = args.path.toLowerCase();
  if (!ARCHIVE_ENDINGS.some((ending) => name.endsWith(`.${ending}`)))
    throw invalidFailure(`${args.path} is not an archive.`);
  const at = await followInside(await folderRoot(args.folder), args.path);
  if (!at.info.isFile()) throw invalidFailure(`${args.path} is not a file.`);
  const { handle, info } = await openFile(at.real, args.path);
  const until = performance.now() + within;
  const listing = new Listing();
  const listed = (more: boolean): WorkspaceArchiveResult => ({
    state: "listed",
    entries: listing.entries,
    more,
  });
  try {
    if (name.endsWith(".zip")) return listed(await listZip(handle, info.size, listing));
    if (name.endsWith(".tar"))
      return listed(await listTar(new FileSource(handle, 0, info.size), listing, until));
    return listed(await listTarGz(handle, listing, until));
  } catch (error) {
    if (error instanceof Stopped) return listed(true);
    if (error instanceof Damaged) return { state: "damaged" };
    throw error;
  } finally {
    await handle.close();
  }
}

const ZIP_END = 0x06054b50;
const ZIP_END_BYTES = 22;
const ZIP64_PLACE = 0x07064b50;
const ZIP64_PLACE_BYTES = 20;
const ZIP64_END = 0x06064b50;
const ZIP64_END_BYTES = 56;
const ZIP_ENTRY = 0x02014b50;
const ZIP_ENTRY_BYTES = 46;
/** This in a size's or a place's four bytes: the number stands in the entry's ZIP64 part. */
const ZIP64_THERE = 0xffffffff;

/**
 * A ZIP ends with the list of what it holds, and after that, where the list is: a comment of up to 64 KB may follow.
 * Returns whether it holds more than `listing` took, as the others here do.
 */
async function listZip(handle: FileHandle, size: number, listing: Listing): Promise<boolean> {
  const tailFrom = Math.max(0, size - ZIP_END_BYTES - 0xffff - ZIP64_PLACE_BYTES - ZIP64_END_BYTES);
  const tail = await new FileSource(handle, tailFrom, size).take(size - tailFrom);
  let end = tail.length - ZIP_END_BYTES;
  while (end >= 0 && tail.readUInt32LE(end) !== ZIP_END) end -= 1;
  if (end < 0) throw new Damaged();
  let length = tail.readUInt32LE(end + 12);
  // The list stands just before what tells of it, also where a program was put before the ZIP.
  const place = end - ZIP64_PLACE_BYTES;
  const zip64 = place - ZIP64_END_BYTES;
  if (
    zip64 >= 0 &&
    tail.readUInt32LE(place) === ZIP64_PLACE &&
    tail.readUInt32LE(zip64) === ZIP64_END
  ) {
    length = Number(tail.readBigUInt64LE(zip64 + 40));
    end = zip64;
  }
  const listEnd = tailFrom + end;
  if (length > listEnd) throw new Damaged();
  const list = new FileSource(handle, listEnd - length, listEnd);
  for (let read = 0; read < length; ) {
    if (listing.full) return true;
    const entry = await exactly(list, ZIP_ENTRY_BYTES);
    if (entry.readUInt32LE(0) !== ZIP_ENTRY) throw new Damaged();
    const nameBytes = entry.readUInt16LE(28);
    const extraBytes = entry.readUInt16LE(30);
    const commentBytes = entry.readUInt16LE(32);
    const rest = await exactly(list, nameBytes + extraBytes);
    const name = zipName(rest.subarray(0, nameBytes));
    const extra = extraOf(rest.subarray(nameBytes));
    const long = extra.get(0x0001);
    const stated = entry.readUInt32LE(24);
    const size =
      stated === ZIP64_THERE && long !== undefined && long.length >= 8
        ? Number(long.readBigUInt64LE(0))
        : stated;
    const time = extra.get(0x5455);
    listing.add(
      name,
      size,
      time !== undefined && time.length >= 5 && ((time[0] ?? 0) & 1) === 1
        ? time.readInt32LE(1) * 1000
        : zipTime(entry.readUInt16LE(14), entry.readUInt16LE(12)),
    );
    await list.skip(commentBytes);
    read += ZIP_ENTRY_BYTES + nameBytes + extraBytes + commentBytes;
  }
  return false;
}

/** An entry's further parts, by their numbers. */
function extraOf(bytes: Buffer): ReadonlyMap<number, Buffer> {
  const parts = new Map<number, Buffer>();
  for (let at = 0; at + 4 <= bytes.length; ) {
    const length = bytes.readUInt16LE(at + 2);
    parts.set(bytes.readUInt16LE(at), bytes.subarray(at + 4, at + 4 + length));
    at += 4 + length;
  }
  return parts;
}

/** Names are UTF-8 now, and were each computer's own letters before: those of Western Europe are read. */
function zipName(bytes: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** A ZIP's own time: what the clock said, without its zone, to two seconds. */
const zipTime = (date: number, time: number): number | null =>
  date === 0
    ? null
    : new Date(
        1980 + (date >> 9),
        ((date >> 5) & 15) - 1,
        date & 31,
        time >> 11,
        (time >> 5) & 63,
        (time & 31) * 2,
      ).getTime();

async function listTarGz(handle: FileHandle, listing: Listing, until: number): Promise<boolean> {
  const unpacked = createGunzip();
  // Its failure reaches the reader below, which is at the stream's end.
  const packed = pipeline(handle.createReadStream({ start: 0, autoClose: false }), unpacked).catch(
    () => undefined,
  );
  try {
    return await listTar(new StreamSource(unpacked, until), listing, until);
  } catch (error) {
    // zlib's own words for what is no GZIP, or is cut.
    if (/^Z_|^ERR_STREAM_PREMATURE_CLOSE$/.test((error as { code?: string }).code ?? ""))
      throw new Damaged();
    throw error;
  } finally {
    unpacked.destroy();
    await packed;
  }
}

const TAR_BLOCK = 512;

/** A TAR is one file after another, each after a block that tells of it; blocks that say more come before that one. */
async function listTar(source: Source, listing: Listing, until: number): Promise<boolean> {
  /** What the blocks before said of the next file. */
  let about: { path?: string; size?: number; modifiedMs?: number } = {};
  for (;;) {
    if (performance.now() > until) throw new Stopped();
    const head = await source.take(TAR_BLOCK);
    // It ends with empty blocks, or just ends.
    if (head.length === 0 || (head.length === TAR_BLOCK && head.every((byte) => byte === 0)))
      return false;
    if (listing.full) return true;
    if (head.length < TAR_BLOCK || tarSum(head) !== tarNumber(head.subarray(148, 156)))
      throw new Damaged();
    const kind = String.fromCharCode(head[156] ?? 0);
    const size = about.size ?? tarNumber(head.subarray(124, 136));
    // Links and folders hold nothing, whatever size they state.
    const held = "123456".includes(kind) ? 0 : size;
    const padding = (TAR_BLOCK - (held % TAR_BLOCK)) % TAR_BLOCK;
    if (kind === "L" || kind === "x") {
      if (size > MOST_ABOUT_BYTES) throw new Damaged();
      const said = await exactly(source, size);
      about = kind === "L" ? { ...about, path: tarText(said) } : { ...about, ...paxOf(said) };
      await source.skip(padding);
      continue;
    }
    await source.skip(held + padding);
    // What is said of all files (`g`), or of a link's target (`K`), names no file.
    if (kind === "g" || kind === "K") continue;
    const prefix =
      head.toString("latin1", 257, 263) === "ustar\0" ? tarText(head.subarray(345, 500)) : "";
    const path = about.path ?? (prefix && `${prefix}/`) + tarText(head.subarray(0, 100));
    listing.add(
      kind === "5" && !path.endsWith("/") ? `${path}/` : path,
      held,
      about.modifiedMs ?? tarNumber(head.subarray(136, 148)) * 1000,
    );
    about = {};
  }
}

/** Text up to its first zero byte. */
function tarText(bytes: Buffer): string {
  const end = bytes.indexOf(0);
  return bytes.toString("utf8", 0, end === -1 ? bytes.length : end);
}

/** A number in octal digits, or, for one too large for its place, in bytes after a first one that is no digit. */
function tarNumber(bytes: Buffer): number {
  if ((bytes[0] ?? 0) >= 0x80) return bytes.subarray(1).reduce((sum, byte) => sum * 256 + byte, 0);
  const text = tarText(bytes).trim();
  if (!/^[0-7]*$/.test(text)) throw new Damaged();
  return text === "" ? 0 : Number.parseInt(text, 8);
}

/** The sum of a head's bytes, with spaces where it stands itself. */
const tarSum = (head: Buffer): number =>
  head.reduce((sum, byte, at) => sum + (at >= 148 && at < 156 ? 32 : byte), 0);

/** Lines like `30 path=a/long/name`, each with its own length first. */
function paxOf(bytes: Buffer): { path?: string; size?: number; modifiedMs?: number } {
  const about: { path?: string; size?: number; modifiedMs?: number } = {};
  for (let at = 0; at < bytes.length; ) {
    const space = bytes.indexOf(0x20, at);
    if (space === -1) throw new Damaged();
    const length = Number(bytes.toString("latin1", at, space));
    // Shorter than its own number, it would be read again for ever.
    if (!Number.isSafeInteger(length) || length <= space - at) throw new Damaged();
    const line = bytes.toString("utf8", space + 1, at + length - 1);
    const equals = line.indexOf("=");
    const value = line.slice(equals + 1);
    const number = Number(value);
    const key = line.slice(0, equals);
    if (key === "path") about.path = value;
    else if (key === "size" && Number.isSafeInteger(number) && number >= 0) about.size = number;
    else if (key === "mtime" && Number.isFinite(number))
      about.modifiedMs = Math.round(number * 1000);
    at += length;
  }
  return about;
}
