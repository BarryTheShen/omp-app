/**
 * A chat's file, written by the app's own program for every harness but omp, which writes its own. It has omp's form, the
 * one the app reads (`modules/A1/sessions`): a title line of fixed width that is written over in place; the chat's head;
 * then an entry a line, each naming the one it follows. Pictures lie beside the chats under their hash (`blobs/`), and an
 * entry has the hash in their place.
 *
 * A new chat knows its file from the start and writes it with its first message: one nobody wrote to leaves nothing.
 */
import {
  closeSync,
  constants,
  ftruncateSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { ChatMessage, EntryBase, ImageContent, SessionEntry } from "@omp-app/contracts/chat";
import { parseSessionContent } from "../modules/A1/sessions/parser";
import { sessionBucketPath } from "../modules/A1/sessions/paths";
import type { SessionTitleSource } from "../modules/A1/sessions/types";

type WithoutBase<Entry> = Entry extends EntryBase ? Omit<Entry, keyof EntryBase> : never;
/** What is said of an entry. Its time and the entry it follows come with writing it, and an id where it has none yet. */
export type NewEntry = WithoutBase<SessionEntry> & {
  /** What the chat's harness has of it beside: kept as it is, for the harness alone. */
  readonly harness?: unknown;
  readonly id?: string;
};

/**
 * What a harness still needs of the entries once one of them sums the chat up. The others stand in the file alone: a chat
 * goes on for months, and grows far past what a program should hold.
 */
export type Counting = (entries: readonly SessionEntry[]) => readonly SessionEntry[];
const all: Counting = (entries) => entries;

type Hidden = <Said>(said: Said) => Said;
const asItIs: Hidden = (said) => said;

/** The title line, its newline included. */
const TITLE_BYTES = 256;
/** A picture stands in an entry as this and the hash of its bytes. */
const PICTURE = "blob:sha256:";
/** A file is read so much at a time. */
const READ_BYTES = 1 << 20;
const NEWLINE = 10;

export class ChatFile {
  readonly id: string;
  readonly path: string;
  /** The folder the chat works in. */
  readonly folder: string;
  /** Where the transcripts of those that help in the chat lie, as omp has them. */
  readonly helpers: string;
  /** ISO 8601. */
  readonly startedAt: string;
  /** Where the chats' pictures lie: beside the folder of all chats, which holds one for each folder worked in. */
  readonly #pictures: string;
  readonly #failed: (error: Error) => void;
  readonly #counting: Counting;
  readonly #hidden: Hidden;
  #entries: SessionEntry[] = [];
  /** How many messages the chat has, those included that are in the file alone. */
  #messageCount = 0;
  /** How many of the entries, from the first, are on the disk. */
  #saved = 0;
  /** The file's bytes up to its last whole line; 0 until there is a file. */
  #size = 0;
  /** A line was cut off after them, by a disk that took no more or a program that ended. */
  #torn = false;
  #title = "";
  #named: SessionTitleSource = "user";

  private constructor(
    of: Pick<ChatFile, "id" | "path" | "folder" | "startedAt"> & { readonly pictures?: string },
    failed: (error: Error) => void,
    counting: Counting,
    hidden: Hidden,
  ) {
    this.id = of.id;
    this.path = of.path;
    this.folder = of.folder;
    this.helpers = of.path.slice(0, -".jsonl".length);
    this.startedAt = of.startedAt;
    this.#pictures = of.pictures ?? join(dirname(dirname(dirname(of.path))), "blobs");
    this.#failed = failed;
    this.#counting = counting;
    this.#hidden = hidden;
  }

  /**
   * A new chat's, among those of its harness (`root`). `failed` hears of an entry the disk did not take; it is written
   * with the next. `hidden`: takes out of an entry what is not to stand there, the saved secrets' values (`secrets.ts`).
   */
  static begin(
    root: string,
    folder: string,
    failed: (error: Error) => void,
    counting: Counting = all,
    hidden: Hidden = asItIs,
  ): ChatFile {
    const id = Bun.randomUUIDv7();
    const startedAt = new Date().toISOString();
    const name = `${startedAt.replace(/[:.]/g, "-")}_${id}.jsonl`;
    const path = join(sessionBucketPath(folder, root), name);
    return new ChatFile({ id, path, folder, startedAt }, failed, counting, hidden);
  }

  /** A saved chat's, which goes on. */
  static open(
    path: string,
    failed: (error: Error) => void,
    counting: Counting = all,
    hidden: Hidden = asItIs,
  ): ChatFile {
    const lines = wholeLines(path);
    const first = [lines.next().value, lines.next().value].map((line) => line?.text ?? "");
    const { header, titleSlot } = parseSessionContent(`${first.join("\n")}\n`);
    if (header === undefined || titleSlot === undefined)
      throw new Error(`${path} is no chat this program wrote.`);
    const file = new ChatFile(
      {
        id: header.id,
        path: resolve(path),
        folder: header.cwd,
        startedAt: header.timestamp ?? titleSlot.updatedAt,
      },
      failed,
      counting,
      hidden,
    );
    file.#size = Buffer.byteLength(first.join("\n")) + 1;
    for (const { text, end } of lines) {
      file.#size = end;
      const entry = entryOf(text);
      if (entry === undefined) continue;
      file.#add(entry);
      if (entry.type === "compaction") file.#entries = [...counting(file.#entries)];
    }
    file.#entries = file.#entries.map((entry) =>
      withPictures(entry, (picture) => file.#pictureOf(picture)),
    );
    file.#saved = file.#entries.length;
    file.#torn = statSync(path).size > file.#size;
    file.#title = titleSlot.title;
    file.#named = titleSlot.source ?? "user";
    return file;
  }

  /** The transcript of one that helps in the chat, by its name. For who looks at it: nothing is read back from here. */
  helper(name: string): ChatFile {
    return new ChatFile(
      {
        id: Bun.randomUUIDv7(),
        path: join(this.helpers, `${name}.jsonl`),
        folder: this.folder,
        startedAt: new Date().toISOString(),
        pictures: this.#pictures,
      },
      this.#failed,
      (entries) => entries.slice(-1),
      this.#hidden,
    );
  }

  /** The chat's name; empty while it has none. */
  get title(): string {
    return this.#title;
  }

  /** Those that count: once the chat was summed up, its harness says which. */
  get entries(): readonly SessionEntry[] {
    return this.#entries;
  }

  get messageCount(): number {
    return this.#messageCount;
  }

  /** What was said in the entries that count, with its pictures. */
  get messages(): readonly ChatMessage[] {
    return this.#entries.flatMap((entry) => (entry.type === "message" ? [entry.message] : []));
  }

  /** The entry the chat goes on from. */
  get leafId(): string | null {
    return this.#entries.at(-1)?.id ?? null;
  }

  /** Adds an entry to the chat, and to its file once that has a message; its id. */
  append(entry: NewEntry): string {
    const { type, id = crypto.randomUUID(), ...said } = this.#hidden(entry);
    this.#add({
      type,
      id,
      parentId: this.leafId,
      timestamp: new Date().toISOString(),
      ...said,
    } as SessionEntry);
    if (this.#size === 0 && type !== "message") return id;
    try {
      this.#save();
      this.#torn = false;
      if (type === "compaction") this.#entries = [...this.#counting(this.#entries)];
      this.#saved = this.#entries.length;
    } catch (error) {
      this.#torn = true;
      this.#failed(error instanceof Error ? error : new Error(String(error)));
    }
    return id;
  }

  #add(entry: SessionEntry): void {
    this.#entries.push(entry);
    if (entry.type === "message") this.#messageCount++;
  }

  /** Names the chat; a name longer than its line is cut. `by`: the person or the chat itself, or nobody (`auto`). */
  rename(title: string, by: SessionTitleSource = "user"): void {
    const line = titleLine(title, by);
    if (this.#size > 0) {
      const file = openSync(this.path, constants.O_WRONLY);
      try {
        writeSync(file, line.bytes, 0, TITLE_BYTES, 0);
      } finally {
        closeSync(file);
      }
    }
    this.#title = line.title;
    this.#named = by;
  }

  #save(): void {
    const lines = this.#entries
      .slice(this.#saved)
      .map((entry) => json(withPictures(entry, (picture) => this.#keep(picture))))
      .join("");
    if (this.#size === 0) {
      const head = { type: "session", version: 3, id: this.id, timestamp: this.startedAt };
      const whole = Buffer.concat([
        titleLine(this.#title, this.#named).bytes,
        Buffer.from(json({ ...head, cwd: this.folder }) + lines),
      ]);
      mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
      writeFileSync(this.path, whole, { mode: 0o600 });
      this.#size = whole.length;
    } else {
      const added = Buffer.from(lines);
      // Never made anew: a chat that was deleted under the program stays deleted. Not to append (`O_APPEND`): Windows
      // lets no file opened so be made shorter, and a chat with a line cut off was then never saved again.
      const file = openSync(this.path, constants.O_WRONLY);
      try {
        if (this.#torn) ftruncateSync(file, this.#size);
        for (let at = 0; at < added.length; )
          at += writeSync(file, added, at, added.length - at, this.#size + at);
      } finally {
        closeSync(file);
      }
      this.#size += added.length;
    }
  }

  /** Puts a picture's bytes beside the chats; what the entry has in its place. */
  #keep(picture: ImageContent): ImageContent {
    const bytes = Buffer.from(picture.data, "base64");
    const hash = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
    const path = join(this.#pictures, hash);
    if (statSync(path, { throwIfNoEntry: false })?.size !== bytes.length) {
      mkdirSync(this.#pictures, { recursive: true, mode: 0o700 });
      const unfinished = `${path}.${crypto.randomUUID()}.tmp`;
      writeFileSync(unfinished, bytes, { mode: 0o600 });
      renameSync(unfinished, path);
    }
    return { ...picture, data: `${PICTURE}${hash}` };
  }

  /** A saved picture with its bytes again; null when they are gone. */
  #pictureOf(picture: ImageContent): ImageContent | null {
    const hash = /^blob:sha256:([0-9a-f]{64})$/.exec(picture.data)?.[1];
    if (hash === undefined) return picture;
    try {
      return {
        ...picture,
        data: readFileSync(join(this.#pictures, hash)).toString("base64"),
      };
    } catch {
      return null;
    }
  }
}

/** The whole lines of a file, each with where it ends in it; a last one that was cut off is none. */
function* wholeLines(path: string): Generator<{ readonly text: string; readonly end: number }> {
  const file = openSync(path, "r");
  try {
    let held = Buffer.allocUnsafe(READ_BYTES);
    let filled = 0;
    let end = 0;
    for (;;) {
      if (filled === held.length) held = Buffer.concat([held], 2 * held.length);
      const read = readSync(file, held, filled, held.length - filled, null);
      if (read === 0) return;
      const bytes = held.subarray(0, filled + read);
      let from = 0;
      for (
        let at = bytes.indexOf(NEWLINE, filled);
        at >= 0;
        from = at + 1, at = bytes.indexOf(NEWLINE, from)
      ) {
        end += at + 1 - from;
        yield { text: bytes.toString("utf8", from, at), end };
      }
      held.copyWithin(0, from, bytes.length);
      filled = bytes.length - from;
    }
  } finally {
    closeSync(file);
  }
}

/** The entry a line of the file is; none for one that cannot be read. */
function entryOf(line: string): SessionEntry | undefined {
  try {
    const entry = JSON.parse(line) as SessionEntry | null;
    return typeof entry?.id === "string" ? entry : undefined;
  } catch {
    return undefined;
  }
}

const json = (value: unknown): string => `${JSON.stringify(value)}\n`;

/** The title line, and the title as it fits there. */
function titleLine(
  title: string,
  source: SessionTitleSource,
): { readonly title: string; readonly bytes: Buffer } {
  const at = new Date().toISOString();
  const line = (text: string, pad: string): Buffer =>
    Buffer.from(
      json({
        type: "title",
        v: 1,
        title: text,
        ...(text === "" ? {} : { source }),
        updatedAt: at,
        pad,
      }),
    );
  // Each letter takes a byte at least: past the line's width none can fit.
  const letters = [...title.slice(0, 2 * TITLE_BYTES)].slice(0, TITLE_BYTES);
  while (line(letters.join(""), "").length > TITLE_BYTES) letters.pop();
  const text = letters.join("");
  return { title: text, bytes: line(text, " ".repeat(TITLE_BYTES - line(text, "").length)) };
}

/** An entry with each picture of its message as `change` gives it; one it has nothing for is left out. */
function withPictures(
  entry: SessionEntry,
  change: (picture: ImageContent) => ImageContent | null,
): SessionEntry {
  const holder = entry.type === "message" ? entry.message : entry;
  if (!("content" in holder) || !Array.isArray(holder.content)) return entry;
  const parts = holder.content as readonly { readonly type: string }[];
  if (!parts.some(isPicture)) return entry;
  const content = parts.flatMap((part) => (isPicture(part) ? (change(part) ?? []) : [part]));
  return (
    entry.type === "message"
      ? { ...entry, message: { ...entry.message, content } }
      : { ...entry, content }
  ) as SessionEntry;
}

const isPicture = (part: { readonly type: string }): part is ImageContent => part.type === "image";
