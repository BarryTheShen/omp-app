/**
 * A chat's file, written by the app's own program for every harness but omp, which writes its own. It has omp's form, the
 * one the app reads (`modules/A1/sessions`): a title line of fixed width that is written over in place; the chat's head;
 * then an entry a line, each naming the one it follows. Pictures lie beside the chats under their hash (`blobs/`), and an
 * entry has the hash in their place.
 *
 * A new chat knows its file from the start and writes it with its first message, said or waiting: one nobody wrote to
 * leaves nothing.
 *
 * Nothing is ever taken out of the file. A chat that goes back (`rewind`) goes on from an earlier entry, and what came
 * after that one stays there on a branch of its own.
 */
import {
  closeSync,
  constants,
  existsSync,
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
import type {
  ChatMessage,
  EntryBase,
  ImageContent,
  SessionEntry,
  UserMessage,
} from "@omp-app/contracts/chat";
import { parseSessionContent } from "../modules/A1/sessions/parser";
import { sessionBucketPath } from "../modules/A1/sessions/paths";
import type { SessionTitleSource } from "../modules/A1/sessions/types";

type WithoutBase<Entry> = Entry extends EntryBase ? Omit<Entry, keyof EntryBase> : never;
/** What is said of an entry. The entry it follows comes with writing it, and a time and an id where it has none yet. */
export type NewEntry = WithoutBase<SessionEntry> & {
  /** What the chat's harness has of it beside: kept as it is, for the harness alone. */
  readonly harness?: unknown;
  readonly id?: string;
  readonly timestamp?: string;
};

/**
 * What a harness still needs of the entries once one of them sums the chat up. The others stand in the file alone: a chat
 * goes on for months, and grows far past what a program should hold.
 */
export type Counting = (entries: readonly SessionEntry[]) => readonly SessionEntry[];
const all: Counting = (entries) => entries;

type Hidden = <Said>(said: Said) => Said;
const asItIs: Hidden = (said) => said;

/** The kind of the entry that says a chat went back: it follows the one the chat goes on from, and is the file's last. */
export const WENT_BACK = "went-back";
/** The kind of the entry that says what a request beside the chat used (`data.usage`): the chat paid for it. */
export const SPENT = "spent";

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
  /** What is not on the disk yet. */
  #unsaved: SessionEntry[] = [];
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

  /** A saved chat's, which goes on. `pictures`: where its pictures lie, if not where a chat's do. */
  static open(
    path: string,
    failed: (error: Error) => void,
    counting: Counting = all,
    hidden: Hidden = asItIs,
    pictures?: string,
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
        ...(pictures === undefined ? {} : { pictures }),
      },
      failed,
      counting,
      hidden,
    );
    file.#size = Buffer.byteLength(first.join("\n")) + 1;
    file.#read(lines);
    file.#torn = statSync(path).size > file.#size;
    file.#title = titleSlot.title;
    file.#named = titleSlot.source ?? "user";
    return file;
  }

  /** The transcript of one that helps in the chat, by its name: the one there is, or that of a new one in `folder`. */
  helper(name: string, folder = this.folder): ChatFile {
    const path = join(this.helpers, `${name}.jsonl`);
    const pictures = this.#pictures;
    if (existsSync(path))
      return ChatFile.open(path, this.#failed, this.#counting, this.#hidden, pictures);
    const id = Bun.randomUUIDv7();
    return new ChatFile(
      { id, path, folder, startedAt: new Date().toISOString(), pictures },
      this.#failed,
      this.#counting,
      this.#hidden,
    );
  }

  /** The chat's name; empty while it has none. */
  get title(): string {
    return this.#title;
  }

  /** Who named it; `auto`: nobody. */
  get namedBy(): SessionTitleSource {
    return this.#named;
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

  /** What the chat is set to: the model chosen last or, where none was, the last to answer; and how much it thinks. */
  get setTo(): { readonly model?: string; readonly thinkingLevel?: string | null } {
    const chosen = this.#entries.findLast((entry) => entry.type === "model_change");
    const level = this.#entries.findLast((entry) => entry.type === "thinking_level_change");
    const answer = this.messages.findLast((message) => message.role === "assistant");
    const model = chosen?.model ?? (answer?.model && `${answer.provider}/${answer.model}`);
    return {
      ...(model === undefined ? {} : { model }),
      ...(level === undefined ? {} : { thinkingLevel: level.thinkingLevel }),
    };
  }

  /** The entry the chat goes on from. */
  get leafId(): string | null {
    return this.#entries.at(-1)?.id ?? null;
  }

  /** Adds an entry to the chat, and to its file once that has a message; its id. */
  append(said: NewEntry): string {
    this.#takeInOthers();
    const { type, id = crypto.randomUUID(), ...more } = this.#hidden(said);
    const entry = {
      type,
      id,
      parentId: this.leafId,
      timestamp: new Date().toISOString(),
      ...more,
    } as SessionEntry;
    this.#unsaved.push(entry);
    this.#add(entry);
    if (this.#size > 0 || type === "message") this.#trySave();
    return id;
  }

  /** Makes the file of a chat that has none yet: a message waits in it, and is brought back to it by the file. */
  make(): void {
    if (this.#size === 0) this.#trySave();
  }

  #trySave(): void {
    try {
      this.#save();
    } catch (error) {
      this.#failed(error instanceof Error ? error : new Error(String(error)));
    }
  }

  /**
   * Goes back in the chat: to before a message of a person's, which it gives, or to after any other entry (null). Fails
   * where the chat has no such entry.
   */
  rewind(id: string): UserMessage | null {
    // What it goes back to may stand in the file alone.
    if (this.#size > 0) this.#save();
    if (!this.#goBackTo(id)) throw new Error("The chat has no such message.");
    const entry = this.#entries.at(-1);
    const said = entry?.type === "message" && entry.message.role === "user" ? entry.message : null;
    if (said !== null) this.#goBackTo(entry?.parentId ?? null);
    this.append({ type: "custom", customType: WENT_BACK });
    return said;
  }

  /**
   * Takes in what another program of the chat wrote to the file since. There are two where the first said nothing as a new
   * server started, and the chat was then opened in another: neither may write over what was said in the other.
   */
  #takeInOthers(): void {
    if (this.#size === 0 || this.#unsaved.length > 0) return;
    const there = statSync(this.path, { throwIfNoEntry: false })?.size ?? 0;
    if (!this.#torn && there > this.#size) this.#read(wholeLines(this.path, this.#size));
  }

  /** Takes in an entry, where it belongs: one that does not follow the last goes on from an earlier one. */
  #add(entry: SessionEntry): void {
    const { parentId = null } = entry;
    if (parentId !== this.leafId) this.#goBackTo(parentId);
    this.#entries.push(entry);
    if (entry.type === "message") this.#messageCount++;
    if (entry.type === "compaction") this.#entries = [...this.#counting(this.#entries)];
  }

  /** Has the chat end with this entry again, or with none; false, and the chat as it is, where there is no such one. */
  #goBackTo(id: string | null): boolean {
    if (id === null) {
      this.#entries = [];
      this.#messageCount = 0;
      return true;
    }
    const end = this.#entries.findLastIndex((entry) => entry.id === id) + 1;
    const later = this.#entries.slice(end);
    if (end > 0 && !later.some(({ type }) => type === "compaction")) {
      this.#entries = this.#entries.slice(0, end);
      this.#messageCount -= later.filter(({ type }) => type === "message").length;
      return true;
    }
    // From before a summary: what it stood for counts again, and that is in the file alone.
    const then = this.#asOf(id);
    if (then === undefined) return false;
    this.#entries = then.#entries;
    this.#messageCount = then.#messageCount;
    return true;
  }

  /** The chat as it was when this entry was its last; undefined where the file has none such. */
  #asOf(id: string): ChatFile | undefined {
    if (this.#size === 0) return undefined;
    const then = new ChatFile(this, this.#failed, this.#counting, this.#hidden);
    const lines = wholeLines(this.path);
    // The name and the head.
    lines.next();
    lines.next();
    // As far as this one was read or written: an entry stands after the one it follows.
    return then.#read(lines, id, this.#size) ? then : undefined;
  }

  /** Takes in what these lines of the file hold: all of it, or as far as this entry; whether that one is the last now. */
  #read(
    lines: ReturnType<typeof wholeLines>,
    id?: string,
    until = Number.POSITIVE_INFINITY,
  ): boolean {
    for (const { text, end } of lines) {
      if (end > until) break;
      const entry = entryOf(text);
      if (entry !== undefined) this.#add(entry);
      this.#size = end;
      if (entry !== undefined && entry.id === id) break;
    }
    this.#entries = this.#entries.map((entry) =>
      withPictures(entry, (picture) => this.#pictureOf(picture)),
    );
    return this.leafId === id;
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

  /** Writes what is not on the disk yet. */
  #save(): void {
    const lines = this.#unsaved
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
        this.#torn = true;
        for (let at = 0; at < added.length; )
          at += writeSync(file, added, at, added.length - at, this.#size + at);
      } finally {
        closeSync(file);
      }
      this.#torn = false;
      this.#size += added.length;
    }
    this.#unsaved = [];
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

/** The whole lines of a file from this byte on, each with where it ends in it; a last one that was cut off is none. */
function* wholeLines(
  path: string,
  start = 0,
): Generator<{ readonly text: string; readonly end: number }> {
  const file = openSync(path, "r");
  try {
    let held = Buffer.allocUnsafe(READ_BYTES);
    let filled = 0;
    let end = start;
    for (;;) {
      if (filled === held.length) held = Buffer.concat([held], 2 * held.length);
      const read = readSync(file, held, filled, held.length - filled, end + filled);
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
