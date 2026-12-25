import { appendFile, mkdir, open, rm, stat, truncate } from "node:fs/promises";
import { dirname } from "node:path";
import type { FolderPath, ThreadId } from "@omp-app/contracts";
import { replaceFile } from "../../../modules/A1/fs";

export type Kind = "title" | "passage" | "tail";

/** A title or a piece of talk, with its vector (length 1). */
export interface Chunk {
  readonly kind: Kind;
  readonly text: string;
  readonly vector: Float32Array;
}

/** What the index holds of one chat's file. */
export interface FileState {
  readonly thread: ThreadId;
  readonly title: string;
  readonly folder: FolderPath;
  /** How far the file was read. */
  readonly doneTo: number;
  /** The last words, too few yet for a passage of their own. */
  readonly tail: string;
  readonly chunks: readonly Chunk[];
}

/** What one record of the index's file says. */
type Said =
  /** Every record from here on is of this service's model; what was before is not. */
  | { readonly service: string }
  | { readonly gone: string }
  | {
      readonly chat: string;
      readonly state: Omit<FileState, "chunks">;
      /** The kinds of the chat's chunks this record takes the place of. */
      readonly drop: readonly Kind[];
      /** The chunks it adds: kind, text and how many numbers of the record's vectors are its own. */
      readonly add: readonly (readonly [Kind, string, number])[];
    };

/** A record's head: how long its words and its vectors are, and a checksum over both. */
const HEAD = 12;
/** Read, and put in place, in one go: the server answers everybody between two of them. */
const READ_BYTES = 4 * 1024 * 1024;
/** Chunks written in one record when the file is written anew. */
const CHUNKS_AT_ONCE = 200;
/** The file is written anew once this much of it is of the past, and as much as what still counts. */
const PAST_BYTES = 32 * 1024 * 1024;

function recordOf(said: Said, vectors: readonly Float32Array[] = []): Buffer {
  const words = Buffer.from(JSON.stringify(said));
  const numbers = vectors.reduce((sum, vector) => sum + vector.byteLength, 0);
  const record = Buffer.allocUnsafe(HEAD + words.length + numbers);
  record.writeUInt32LE(words.length, 0);
  record.writeUInt32LE(numbers, 4);
  let at = HEAD + words.copy(record, HEAD);
  for (const { buffer, byteOffset, byteLength } of vectors) {
    record.set(new Uint8Array(buffer, byteOffset, byteLength), at);
    at += byteLength;
  }
  record.writeUInt32LE(Bun.hash.crc32(record.subarray(HEAD)), 8);
  return record;
}

/**
 * The search index in memory, and its file: records added at its end, each a chat's new state with the chunks that are
 * new. Every read and write goes beside the server's one thread. A database did them on it: a write there waits whenever
 * the disk is busy, and with it every chat and page, seconds at a time while another program writes a lot (2026-12-24).
 *
 * A record cut off or damaged (a power cut) ends the file: the index is then as it was before it, and what is missing is
 * read from the chats again.
 */
export class KeptIndex {
  readonly #path: string;
  readonly #chats = new Map<string, FileState>();
  #service: string | null = null;
  #size = 0;

  constructor(path: string) {
    this.#path = path;
  }

  /** What it holds of each chat, by the chat's file. */
  get chats(): ReadonlyMap<string, FileState> {
    return this.#chats;
  }

  /** The service whose vectors it holds; null for none yet. */
  get service(): string | null {
    return this.#service;
  }

  /** Reads the file, a little at a time; `stopped` ends it early. */
  async load(stopped: () => boolean): Promise<void> {
    await mkdir(dirname(this.#path), { recursive: true });
    const size = (await stat(this.#path).catch(() => null))?.size ?? 0;
    if (size === 0) return;
    const file = await open(this.#path, "r");
    let end = 0;
    try {
      let held = Buffer.alloc(0);
      for (; !stopped(); ) {
        const need = held.length < HEAD ? HEAD : HEAD + held.readUInt32LE(0) + held.readUInt32LE(4);
        if (held.length >= need) {
          if (!this.#take(held.subarray(0, need))) break;
          held = held.subarray(need);
          end += need;
          continue;
        }
        const from = end + held.length;
        if (end + need > size) break;
        const piece = Buffer.allocUnsafe(
          Math.min(Math.max(need - held.length, READ_BYTES), size - from),
        );
        const { bytesRead } = await file.read(piece, 0, piece.length, from);
        if (bytesRead === 0) break;
        held = Buffer.concat([held, piece.subarray(0, bytesRead)]);
      }
    } finally {
      await file.close();
    }
    this.#size = end;
    if (end < size && !stopped()) await truncate(this.#path, end);
  }

  /** Takes in one whole record; false for one that is damaged. */
  #take(record: Buffer): boolean {
    const words = HEAD + record.readUInt32LE(0);
    if (words === HEAD || Bun.hash.crc32(record.subarray(HEAD)) !== record.readUInt32LE(8))
      return false;
    const said = JSON.parse(record.toString("utf8", HEAD, words)) as Said;
    if ("service" in said) {
      this.#service = said.service;
      this.#chats.clear();
    } else if ("gone" in said) this.#chats.delete(said.gone);
    else {
      const { buffer, byteOffset, byteLength } = record;
      const numbers = new Float32Array(
        buffer.slice(byteOffset + words, byteOffset + byteLength) as ArrayBuffer,
      );
      let at = 0;
      const add = said.add.map(([kind, text, length]): Chunk => {
        at += length;
        return { kind, text, vector: numbers.subarray(at - length, at) };
      });
      this.#put(said.chat, said.state, said.drop, add);
    }
    return true;
  }

  #put(
    file: string,
    state: Omit<FileState, "chunks">,
    drop: readonly Kind[],
    add: readonly Chunk[],
  ): FileState {
    const kept = (this.#chats.get(file)?.chunks ?? []).filter(({ kind }) => !drop.includes(kind));
    const next = { ...state, chunks: [...kept, ...add] };
    this.#chats.set(file, next);
    return next;
  }

  /** Adds a record; one that did not get there whole (a full disk) is taken out again, as the next would follow it. */
  async #write(record: Buffer): Promise<void> {
    try {
      await appendFile(this.#path, record, { mode: 0o600 });
    } catch (failure) {
      await truncate(this.#path, this.#size).catch(() => undefined);
      throw failure;
    }
    this.#size += record.length;
  }

  /** Starts anew for another service: its vectors do not compare with those of the one before. */
  async restart(service: string): Promise<void> {
    await rm(this.#path, { force: true });
    this.#size = 0;
    this.#chats.clear();
    await this.#write(recordOf({ service }));
    this.#service = service;
  }

  /** Forgets a chat. */
  async forget(file: string): Promise<void> {
    if (!this.#chats.has(file)) return;
    await this.#write(recordOf({ gone: file }));
    this.#chats.delete(file);
  }

  /** Keeps a chat's new state, with the chunks that are new and without those of the kinds in `drop`. */
  async keep(
    file: string,
    { thread, title, folder, doneTo, tail }: Omit<FileState, "chunks">,
    add: readonly Chunk[],
    drop: readonly Kind[],
  ): Promise<FileState> {
    const state = { thread, title, folder, doneTo, tail };
    const chunks = add.map(({ kind, text, vector }) => [kind, text, vector.length] as const);
    const vectors = add.map(({ vector }) => vector);
    await this.#write(recordOf({ chat: file, state, drop, add: chunks }, vectors));
    return this.#put(file, state, drop, add);
  }

  /** Writes the file anew once most of it is of the past (words since said otherwise, chats that are gone). */
  async tidy(): Promise<void> {
    let counts = 0;
    for (const { chunks } of this.#chats.values())
      for (const { text, vector } of chunks) counts += text.length + vector.byteLength;
    if (this.#size - counts > Math.max(PAST_BYTES, counts)) await this.rewrite();
  }

  /** Writes the file anew from what is in memory, beside the one there is until it is whole. */
  async rewrite(): Promise<void> {
    if (this.#service === null) return;
    const path = `${this.#path}.new`;
    await rm(path, { force: true });
    const fresh = new KeptIndex(path);
    await fresh.restart(this.#service);
    for (const [file, state] of this.#chats)
      for (let at = 0; at === 0 || at < state.chunks.length; at += CHUNKS_AT_ONCE)
        await fresh.keep(file, state, state.chunks.slice(at, at + CHUNKS_AT_ONCE), []);
    await replaceFile(path, this.#path);
    this.#size = fresh.#size;
  }

  /** Takes in what an index kept another way held, and writes it. */
  async takeOver(service: string, chats: ReadonlyMap<string, FileState>): Promise<void> {
    this.#service = service;
    for (const [file, state] of chats) this.#chats.set(file, state);
    await this.rewrite();
  }
}
