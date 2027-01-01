import { appendFile, mkdir, readdir, readFile, stat, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  attachedSummary,
  type OpenWorkThreadArgs,
  ThreadId,
  WORK_THREAD_IMAGE_BYTES_MAX,
  WORK_THREAD_WENT_AHEAD,
  WorkBriefing,
  type WorkThreadAnswer,
  type WorkThreadAuthor,
  WorkThreadEntry,
  WorkThreadId,
  type WorkThreadImage,
  type WorkThreadImageUpload,
  type WorkThreadPost,
  type WorkThreadProgress,
  type WorkThreadQuestion,
  type WorkThreadSummary,
  workThreadImageName,
} from "@omp-app/contracts";
import { z } from "zod";
import { readKeptEntries, writeFileAtomic } from "../modules/A1/fs";
import { IDLE_CLOSED_TEXTS } from "./idle";

const FOLDER = "threads";
const SUFFIX = ".jsonl";
/** A thread's images: a folder beside its file (`<id>.files`), never read as a thread. */
const FILES = ".files";
/** "1 image", "3 images": a message of images only, on the list's row. */
const imagesWord = (count: number): string => (count === 1 ? "1 image" : `${count} images`);
/** The main chat, beside the threads' files (not a `.jsonl`, so never read as a thread). */
const SETTINGS = "settings.json";
const Settings = z.object({ mainChat: ThreadId.nullable() });
/** The day's briefing, beside them too. */
const BRIEFING = "briefing.json";
/** When the person last read each thread (`seen`), beside them as well: one time per thread id. */
const SEEN = "seen.json";
/** When the person pinned each pinned thread (`setPinned`), beside them too: one time per pinned thread id. */
const PINS = "pins.json";
/** How much of the latest words a row shows. */
const LAST_TEXT_MAX = 160;

/** A change a thread cannot take, in words for the person or the agent who asked. */
export class WorkThreadRefused extends Error {}

/**
 * A thread changed: its summary now, and the entry the change added, if it added one; `quoted`: the user's words are put
 * under it next (`authority/quotes.ts`).
 */
export type WorkThreadListener = (
  summary: WorkThreadSummary,
  entry?: WorkThreadEntry,
  quoted?: boolean,
) => void;

export interface WorkThreadStoreOptions {
  readonly now?: () => number;
  /** A new thread's id; by default its time and a random tail, in base 36. */
  readonly newId?: () => string;
}

/** A thread's whole timeline, as its file has it. */
export interface WorkThreadRead {
  readonly summary: WorkThreadSummary;
  readonly entries: readonly WorkThreadEntry[];
}

/** One ask of a thread: its questions, the latest answer to each, and those already handed to the chat. */
interface Ask {
  readonly questions: ReadonlyMap<string, WorkThreadQuestion>;
  readonly answers: Map<string, WorkThreadAnswer>;
  readonly sent: Set<string>;
}

/**
 * Beside a thread's entries, its file has two kinds of lines that are none: which call an entry came from (`taken`: the
 * `sendId` of a page, or an agent's tool call), so the same one asked again posts nothing, also after the server was
 * replaced with its answer on the way; and that the entry's notice was handed to its chat (`told`), so a server that stopped
 * between the two is made up for. A server from before them skips both, as any line it cannot read.
 */
const CallLine = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("taken"),
    call: z.string().min(1).max(256),
    entry: z.string().min(1).max(64),
  }),
  z.strictObject({ type: z.literal("told"), call: z.string().min(1).max(256) }),
]);
type CallLine = z.infer<typeof CallLine>;

/**
 * A call is asked again within a day at most (a page loaded again): older ones are not taken up at a start, and go from
 * memory while the server runs.
 */
const CALLS_KEPT_MS = 3 * 24 * 60 * 60 * 1000;
const CALLS_SWEPT_MS = 24 * 60 * 60 * 1000;

/** What a call posted: the entry, in which thread, and whether its chat was told. */
export interface TakenCall {
  readonly thread: WorkThreadId;
  readonly entry: string;
  readonly at: number;
  readonly told: boolean;
}

interface Kept {
  summary: WorkThreadSummary;
  readonly entries: WorkThreadEntry[];
  readonly asks: Map<string, Ask>;
  /** The highest number an entry of its file has (`e12`: 12), a skipped line's too: the next one's id is past it. */
  newest: number;
}

const defaultId = (): string =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8).padEnd(6, "0")}`;

/**
 * An entry's Markdown as one line of plain text, for the list's row and the briefing (which shows it inside its own
 * list): headings, quotes, list and task marks, code fences, emphasis, inline code and links come off; lines join.
 * Single underscores stay (they are in names: `thread_open`).
 */
export function plainLine(markdown: string): string {
  return markdown
    .replace(/^\s*(```|~~~).*$/gm, "")
    .replace(/^\s{0,3}(#{1,6}\s+|>\s?|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/gm, "")
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/~~(.+?)~~/g, "$1")
    .replace(/(^|[^\w*])\*(?=\S)([^*\n]+?)\*(?!\w)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

const cut = (markdown: string): string => {
  const text = plainLine(markdown);
  return text.length <= LAST_TEXT_MAX ? text : `${text.slice(0, LAST_TEXT_MAX - 1).trimEnd()}…`;
};

/**
 * The words an entry adds to the list's row, if it has any. The note the app leaves when it closes an idle question
 * adds none: the row keeps the thread's own last words, not the same sentence on every closed question.
 */
function wordsOf(entry: WorkThreadEntry): string | null {
  switch (entry.type) {
    case "created":
    case "message":
      return entry.text !== ""
        ? // Files sent with it by their names, not the paragraph that tells the chat where they are.
          attachedSummary(entry.text)
        : (entry.images?.length ?? 0) > 0
          ? imagesWord(entry.images?.length ?? 0)
          : null;
    case "update":
      return entry.text === "" || IDLE_CLOSED_TEXTS.has(entry.text) ? null : entry.text;
    case "question":
      return entry.questions[0]?.question ?? null;
    default:
      return null;
  }
}

/** Every word of an entry a search can find (#146): its text, its questions and their choices, an answer, a link. */
function searchText(entry: WorkThreadEntry): string {
  switch (entry.type) {
    case "created":
    case "message":
    case "update":
      return entry.text;
    case "question":
      return entry.questions
        .flatMap((question) => [
          question.header ?? "",
          question.question,
          question.context ?? "",
          ...question.options.map((option) => `${option.label} ${option.description ?? ""}`),
        ])
        .join("\n");
    case "answer":
      return [...entry.answer.picked, entry.answer.typed ?? "", entry.answer.note ?? ""].join("\n");
    case "link":
      return Object.values(entry.link)
        .filter((value): value is string => typeof value === "string")
        .join(" ");
    default:
      return "";
  }
}

/**
 * Whether an entry can be new to the person: one a chat or the app added that says or asks something, moves the
 * progress or links something (a new thread from a chat too). Their own entries, answers handed over, owner moves and
 * closes or reopens are not; neither is the note the app leaves when it closes an idle question.
 */
function heard(entry: WorkThreadEntry): boolean {
  if (entry.by.kind === "person") return false;
  switch (entry.type) {
    case "created":
    case "question":
    case "progress":
    case "link":
      return true;
    case "update":
      return wordsOf(entry) !== null || entry.progress !== undefined;
    case "message":
      return wordsOf(entry) !== null;
    default:
      return false;
  }
}

const unansweredIn = (asks: ReadonlyMap<string, Ask>): number => {
  let count = 0;
  for (const ask of asks.values()) count += ask.questions.size - ask.answers.size;
  return count;
};

/**
 * A progress that gives only its count keeps the step names the thread had, while they still name every step: an
 * agent that named its steps once and then posts "3 of 7" would otherwise wipe the list the person reads.
 */
function withSteps(
  next: WorkThreadProgress,
  previous: WorkThreadProgress | null | undefined,
): WorkThreadProgress {
  if (next.steps !== undefined || previous?.steps?.length !== next.total) return next;
  return { ...next, steps: previous.steps };
}

/** The thread after one more entry: its summary and asks follow; the entry is assumed checked (`#check`). */
function fold(kept: Kept, entry: WorkThreadEntry): void {
  kept.entries.push(entry);
  const summary = { ...kept.summary, updatedAt: Math.max(kept.summary.updatedAt, entry.at) };
  switch (entry.type) {
    case "created":
      break;
    case "update":
      if (entry.progress !== undefined)
        summary.progress = withSteps(entry.progress, summary.progress);
      break;
    case "progress":
      summary.progress = withSteps(entry.progress, summary.progress);
      break;
    case "question":
      kept.asks.set(entry.id, {
        questions: new Map(entry.questions.map((question) => [question.id, question])),
        answers: new Map(),
        sent: new Set(),
      });
      break;
    case "answer":
      kept.asks.get(entry.ask)?.answers.set(entry.questionId, entry.answer);
      break;
    case "sent": {
      const ask = kept.asks.get(entry.ask);
      for (const questionId of entry.questionIds) ask?.sent.add(questionId);
      break;
    }
    case "message":
      break;
    case "link": {
      const key = JSON.stringify(entry.link);
      if (!summary.links.some((link) => JSON.stringify(link) === key))
        summary.links = [...summary.links, entry.link];
      break;
    }
    case "state":
      summary.state = entry.state;
      // A closed thread's work is over: its steps read complete, also when its chat did not tick the last ones. Folded
      // on every read, so threads closed before show full too.
      if (
        entry.state === "closed" &&
        summary.progress != null &&
        summary.progress.done < summary.progress.total
      )
        summary.progress = { ...summary.progress, done: summary.progress.total };
      break;
    case "owner":
      summary.owner = entry.owner;
      break;
    case "kind":
      summary.kind = entry.kind;
      break;
    case "parent":
      summary.parent = entry.parent;
      break;
    case "tags":
      summary.tags = [...new Set(entry.tags)];
      break;
    case "title":
      summary.title = entry.title;
      summary.named = entry.by.kind === "person" ? "person" : "chat";
      break;
  }
  const words = wordsOf(entry);
  if (words !== null) summary.last = { type: entry.type, text: cut(words), at: entry.at };
  if (heard(entry)) summary.heardAt = Math.max(summary.heardAt ?? 0, entry.at);
  summary.unanswered = unansweredIn(kept.asks);
  summary.entries = kept.entries.length;
  kept.summary = summary;
  kept.newest = Math.max(kept.newest, numberOf(entry));
}

/** An entry as its file has it, with the call it came from on a line of its own, written together. */
function lineOf(line: WorkThreadEntry | CallLine, call?: string): string {
  const taken =
    call === undefined || !("id" in line)
      ? ""
      : `${JSON.stringify({ type: "taken", call, entry: line.id } satisfies CallLine)}\n`;
  return `${JSON.stringify(line)}\n${taken}`;
}

/** The number in an entry's id, 0 when it has none. */
function numberOf(entry: unknown): number {
  const id = (entry as { readonly id?: unknown } | null)?.id;
  return Number(/^e(\d+)$/.exec(typeof id === "string" ? id : "")?.[1] ?? 0);
}

/**
 * Adds a line to a file; one that did not get there whole (a full disk) is taken out again. Left there, the next line joined
 * it, and both were skipped at the next start.
 */
async function appendWhole(path: string, line: string): Promise<void> {
  const { size } = await stat(path);
  try {
    await appendFile(path, line, { mode: 0o600 });
  } catch (failure) {
    await truncate(path, size).catch(() => undefined);
    throw failure;
  }
}

/**
 * Whether a thread the person opened is titled with the start of their message rather than a name they gave: the box
 * says so (`fromMessage`). A thread from before it said so is taken as the box's when it came with no kind and its
 * title is how its message starts (the box cuts the first line at a word and adds "…"; a message that fits is the
 * title alone, with no text).
 */
function titledFromMessage(entry: WorkThreadEntry & { type: "created" }): boolean {
  if (entry.fromMessage !== undefined) return entry.fromMessage;
  if (entry.kind !== "new") return false;
  const start = entry.title.replace(/…$/, "").trim();
  return entry.text === "" || (start !== "" && entry.text.trimStart().startsWith(start));
}

/** A thread from its first entry, which must be `created`. */
function started(id: WorkThreadId, entry: WorkThreadEntry & { type: "created" }): Kept {
  const kept: Kept = {
    summary: {
      id,
      title: entry.title,
      kind: entry.kind,
      state: "open",
      owner: entry.owner,
      createdAt: entry.at,
      createdBy: entry.by,
      updatedAt: entry.at,
      progress: null,
      unanswered: 0,
      links: [],
      last: null,
      entries: 0,
      heardAt: null,
      parent: entry.parent ?? null,
      // A thread the person opens from the box is titled with the start of their message until its chat names it; one
      // they opened with a title of their own keeps it.
      named:
        entry.by.kind !== "person" ? "chat" : titledFromMessage(entry) ? "first-words" : "person",
    },
    entries: [],
    asks: new Map(),
    newest: 0,
  };
  fold(kept, entry);
  return kept;
}

/**
 * Workbench threads (`<app data>/threads/<id>.jsonl`): each thread a file of entries, one JSON line each, only ever
 * appended. The list is folded from the files at the start and kept in memory. Changes run one at a time: checked
 * against the thread as it is, written, and only then taken in and told to the listeners, so what they hear is on
 * disk. A last line cut short (a write the machine stopped) is dropped at the start, so the next entry starts on a line
 * of its own.
 */
export class WorkThreadStore {
  readonly folder: string;
  readonly #threads = new Map<WorkThreadId, Kept>();
  readonly #listeners = new Set<WorkThreadListener>();
  readonly #now: () => number;
  readonly #newId: () => string;
  #queue: Promise<unknown> = Promise.resolve();
  #mainChat: ThreadId | null = null;
  #briefing: WorkBriefing | null = null;
  readonly #seen = new Map<WorkThreadId, number>();
  readonly #pins = new Map<WorkThreadId, number>();
  readonly #unreadSeen = new Map<string, unknown>();
  readonly #unreadPins = new Map<string, unknown>();
  /** What was posted, by the call that did (`CallLine`). */
  readonly #calls = new Map<string, TakenCall>();
  /** When the old ones went last. */
  #callsSwept = 0;

  private constructor(folder: string, options: WorkThreadStoreOptions) {
    this.folder = folder;
    this.#now = options.now ?? Date.now;
    this.#newId = options.newId ?? defaultId;
  }

  static async open(
    appDataDir: string,
    options: WorkThreadStoreOptions = {},
  ): Promise<WorkThreadStore> {
    const folder = join(appDataDir, FOLDER);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const store = new WorkThreadStore(folder, options);
    const names = (await readdir(folder)).filter((name) => name.endsWith(SUFFIX));
    for (const name of names) {
      const id = WorkThreadId.safeParse(name.slice(0, -SUFFIX.length));
      if (!id.success) continue;
      const kept = await store.#load(id.data, join(folder, name));
      if (kept !== null) store.#threads.set(id.data, kept);
    }
    const settings = await readFile(join(folder, SETTINGS), "utf8").catch(() => null);
    if (settings !== null) {
      try {
        const parsed = Settings.safeParse(JSON.parse(settings));
        if (parsed.success) store.#mainChat = parsed.data.mainChat;
      } catch {
        // Settings it cannot read: no main chat until one is set again.
      }
    }
    const briefing = await readFile(join(folder, BRIEFING), "utf8").catch(() => null);
    if (briefing !== null) {
      try {
        const parsed = WorkBriefing.safeParse(JSON.parse(briefing));
        if (parsed.success) store.#briefing = parsed.data;
      } catch {
        // A briefing it cannot read: none until the next is written.
      }
    }
    await store.#loadSeen();
    await store.#loadPins();
    return store;
  }

  /** The chat that takes a thread no chat owns; null: none is set. */
  mainChat(): ThreadId | null {
    return this.#mainChat;
  }

  setMainChat(threadId: ThreadId | null): Promise<void> {
    return this.#serial(async () => {
      await writeFileAtomic(
        join(this.folder, SETTINGS),
        `${JSON.stringify({ mainChat: threadId })}\n`,
      );
      this.#mainChat = threadId;
    });
  }

  /** A thread's name, by what may be its id; undefined when it is none's. */
  titleOf(id: string): string | undefined {
    return this.#threads.get(id as WorkThreadId)?.summary.title;
  }

  /** The latest briefing; null before the first. */
  briefing(): WorkBriefing | null {
    return this.#briefing;
  }

  setBriefing(briefing: WorkBriefing): Promise<void> {
    return this.#serial(async () => {
      await writeFileAtomic(join(this.folder, BRIEFING), `${JSON.stringify(briefing)}\n`);
      this.#briefing = briefing;
    });
  }

  /**
   * The person read a thread up to `at`: kept for every device, and told as a change. A time before the kept one (or
   * after now) moves nothing back or ahead.
   */
  seen(id: WorkThreadId, at: number): Promise<WorkThreadSummary> {
    return this.#serial(async () => {
      const kept = this.#threads.get(id);
      if (kept === undefined) throw new WorkThreadRefused(`there is no thread ${id}`);
      const time = Math.min(at, this.#now());
      if (time <= (this.#seen.get(id) ?? 0)) return kept.summary;
      this.#seen.set(id, time);
      await this.#writeSeen();
      kept.summary = { ...kept.summary, seenAt: time };
      this.#tell(kept.summary);
      return kept.summary;
    });
  }

  /** The person pins a thread to the top of its list, or unpins it: kept for every device, and told as a change. */
  setPinned(id: WorkThreadId, pinned: boolean): Promise<WorkThreadSummary> {
    return this.#serial(async () => {
      const kept = this.#threads.get(id);
      if (kept === undefined) throw new WorkThreadRefused(`there is no thread ${id}`);
      if (pinned === this.#pins.has(id)) return kept.summary;
      if (pinned) this.#pins.set(id, this.#now());
      else this.#pins.delete(id);
      await writeFileAtomic(
        join(this.folder, PINS),
        `${JSON.stringify(Object.fromEntries([...this.#unreadPins, ...this.#pins]))}\n`,
      );
      const { pinnedAt: _was, ...rest } = kept.summary;
      const at = this.#pins.get(id);
      kept.summary = at === undefined ? rest : { ...rest, pinnedAt: at };
      this.#tell(kept.summary);
      return kept.summary;
    });
  }

  /**
   * The threads whose title, tags or any entry's words hold every word of `query` (case aside), the one with the latest
   * entry first: what the search box of Workbench finds (#146).
   */
  search(query: string): WorkThreadId[] {
    const words = query
      .toLowerCase()
      .split(/\s+/)
      .filter((word) => word !== "");
    if (words.length === 0) return [];
    return [...this.#threads.values()]
      .filter((kept) => {
        const text = [
          kept.summary.title,
          ...(kept.summary.tags ?? []),
          ...kept.entries.map(searchText),
        ]
          .join("\n")
          .toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .map((kept) => kept.summary)
      .sort((left, right) => right.updatedAt - left.updatedAt || (right.id < left.id ? -1 : 1))
      .map((summary) => summary.id);
  }

  /** The threads, the one with the latest entry first. */
  list(): WorkThreadSummary[] {
    return [...this.#threads.values()]
      .map((kept) => kept.summary)
      .sort((left, right) => right.updatedAt - left.updatedAt || (right.id < left.id ? -1 : 1));
  }

  read(id: WorkThreadId): WorkThreadRead | null {
    const kept = this.#threads.get(id);
    return kept === undefined ? null : { summary: kept.summary, entries: [...kept.entries] };
  }

  /** An ask of a thread: its questions in the order asked, the latest answer to each, and those already sent. */
  askOf(
    id: WorkThreadId,
    ask: string,
  ): {
    readonly questions: readonly WorkThreadQuestion[];
    readonly answers: ReadonlyMap<string, WorkThreadAnswer>;
    readonly sent: ReadonlySet<string>;
  } | null {
    const found = this.#threads.get(id)?.asks.get(ask);
    if (found === undefined) return null;
    return {
      questions: [...found.questions.values()],
      answers: new Map(found.answers),
      sent: new Set(found.sent),
    };
  }

  /** A thread's questions with no answer yet, in the order they were asked, each with the entry it was asked in. */
  unansweredOf(
    id: WorkThreadId,
  ): readonly { readonly ask: string; readonly question: WorkThreadQuestion }[] {
    return [...(this.#threads.get(id)?.asks ?? [])].flatMap(([ask, { questions, answers }]) =>
      [...questions.values()]
        .filter((question) => !answers.has(question.id))
        .map((question) => ({ ask, question })),
    );
  }

  /** What a call posted, if it did; null for one that is new. */
  taken(call: string): TakenCall | null {
    return this.#calls.get(call) ?? null;
  }

  /** What calls that begin so posted and no notice told of, by the call. */
  untold(beginning: string): readonly (readonly [string, TakenCall])[] {
    return [...this.#calls].filter(([call, { told }]) => !told && call.startsWith(beginning));
  }

  /** The notice of what a call posted was handed to its chat (sent, or kept for it): not again. */
  told(call: string): Promise<void> {
    return this.#serial(async () => {
      const known = this.#calls.get(call);
      if (known === undefined || known.told) return;
      await appendWhole(this.#path(known.thread), lineOf({ type: "told", call }));
      this.#calls.set(call, { ...known, told: true });
    });
  }

  /**
   * Opens a thread: its file, with the `created` entry as its first line; images sent with it, beside it. `call` opens one
   * thread, however often it is asked. `quoted`: as in `post`.
   */
  open(
    args: OpenWorkThreadArgs,
    by: WorkThreadAuthor,
    uploads: readonly WorkThreadImageUpload[] = [],
    call?: string,
    quoted = false,
  ): Promise<WorkThreadSummary> {
    return this.#serial(async () => {
      const known = call === undefined ? undefined : this.#calls.get(call);
      const there = known === undefined ? undefined : this.#threads.get(known.thread);
      if (there !== undefined) return there.summary;
      const id = WorkThreadId.parse(this.#newId());
      if (this.#threads.has(id)) throw new WorkThreadRefused(`thread ${id} exists already`);
      if (args.parent !== undefined) this.#checkParent(null, args.parent);
      const images = await this.#saveImages(id, "e1", uploads);
      const entry = WorkThreadEntry.parse({
        ...args,
        ...(images === undefined ? {} : { images }),
        id: "e1",
        at: this.#now(),
        by,
        type: "created",
      });
      await writeFile(this.#path(id), lineOf(entry, call), { flag: "wx", mode: 0o600 });
      const kept = started(id, entry as WorkThreadEntry & { type: "created" });
      this.#threads.set(id, kept);
      if (call !== undefined) this.#keepCall(call, id, entry);
      this.#tell(kept.summary, entry, quoted);
      return kept.summary;
    });
  }

  /**
   * Adds an entry to a thread, once it is checked against the thread as it is; answers the entry as written. A message's
   * images are kept beside the thread first, named after the entry. `call` posts one entry, however often it is asked.
   * `quoted`: the caller puts the user's words under it next.
   */
  post(
    id: WorkThreadId,
    post: WorkThreadPost,
    by: WorkThreadAuthor,
    uploads: readonly WorkThreadImageUpload[] = [],
    call?: string,
    quoted = false,
  ): Promise<{ readonly summary: WorkThreadSummary; readonly entry: WorkThreadEntry }> {
    return this.#serial(async () => {
      const kept = this.#threads.get(id);
      if (kept === undefined) throw new WorkThreadRefused(`there is no thread ${id}`);
      const known = call === undefined ? undefined : this.#calls.get(call);
      const before = kept.entries.find((entry) => entry.id === known?.entry);
      if (known?.thread === id && before !== undefined)
        return { summary: kept.summary, entry: before };
      check(kept, post);
      if (post.type === "answer") checkFirst(kept, post, by);
      if (post.type === "parent") this.#checkParent(id, post.parent);
      if (uploads.length > 0 && post.type !== "message")
        throw new WorkThreadRefused("only a message carries images");
      const entryId = `e${kept.newest + 1}`;
      const images = await this.#saveImages(id, entryId, uploads);
      const entry = WorkThreadEntry.parse({
        ...post,
        ...(images === undefined ? {} : { images }),
        id: entryId,
        at: this.#now(),
        by,
      });
      await appendWhole(this.#path(id), lineOf(entry, call));
      fold(kept, entry);
      if (call !== undefined) this.#keepCall(call, id, entry);
      this.#tell(kept.summary, entry, quoted);
      return { summary: kept.summary, entry };
    });
  }

  /**
   * A parent a thread may go under (`child`: the thread, null for one being opened): one that is there, not the thread
   * itself, not a sub-thread (one level), not the daily briefing; and a thread with sub-threads of its own does not
   * become one. Null (out of its parent) always may.
   */
  #checkParent(child: WorkThreadId | null, parent: WorkThreadId | null): void {
    if (parent === null) return;
    const found = this.#threads.get(parent)?.summary;
    if (found === undefined) throw new WorkThreadRefused(`there is no thread ${parent}`);
    if (parent === child) throw new WorkThreadRefused("a thread is not its own sub-thread");
    if (found.kind === "briefing")
      throw new WorkThreadRefused("the daily briefing has no sub-threads");
    if ((found.parent ?? null) !== null)
      throw new WorkThreadRefused(
        `thread ${parent} is a sub-thread of ${found.parent}: put it under that one (one level)`,
      );
    if (child === null) return;
    if (this.#threads.get(child)?.summary.kind === "briefing")
      throw new WorkThreadRefused("the daily briefing is no sub-thread");
    for (const kept of this.#threads.values())
      if (kept.summary.parent === child)
        throw new WorkThreadRefused(
          `thread ${child} has sub-threads of its own: it cannot become one (one level)`,
        );
  }

  /** Where an image of a thread is kept (`<id>.files/<name>`), for a chat to read it with its own tools. */
  imagePath(id: WorkThreadId, name: string): string {
    return join(this.#filesOf(id), name);
  }

  /** One image a message of the thread carried, in base64; null when the thread has none of that name. */
  async image(
    id: WorkThreadId,
    name: string,
  ): Promise<{ readonly data: string; readonly mimeType: WorkThreadImage["mimeType"] } | null> {
    const kept = this.#threads.get(id);
    const image = kept?.entries
      .flatMap((entry) =>
        entry.type === "message" || entry.type === "created" ? (entry.images ?? []) : [],
      )
      .find((each) => each.name === name);
    if (image === undefined) return null;
    const bytes = await readFile(this.imagePath(id, image.name)).catch(() => null);
    return bytes === null ? null : { data: bytes.toString("base64"), mimeType: image.mimeType };
  }

  #filesOf(id: WorkThreadId): string {
    return join(this.folder, `${id}${FILES}`);
  }

  /**
   * Writes a message's images beside its thread, `<entry>-<n>.<ext>`; refused, with nothing written, past 10 MB
   * together or when one is empty. Undefined for none.
   */
  async #saveImages(
    id: WorkThreadId,
    entryId: string,
    uploads: readonly WorkThreadImageUpload[],
  ): Promise<WorkThreadImage[] | undefined> {
    if (uploads.length === 0) return undefined;
    const decoded = uploads.map((upload) => ({
      upload,
      bytes: Buffer.from(upload.data, "base64"),
    }));
    if (decoded.some(({ bytes }) => bytes.length === 0))
      throw new WorkThreadRefused("an image is empty");
    const total = decoded.reduce((sum, { bytes }) => sum + bytes.length, 0);
    if (total > WORK_THREAD_IMAGE_BYTES_MAX)
      throw new WorkThreadRefused(
        `the images are ${(total / 1024 / 1024).toFixed(1)} MB together; a message takes ${WORK_THREAD_IMAGE_BYTES_MAX / 1024 / 1024} MB`,
      );
    const folder = this.#filesOf(id);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    const images: WorkThreadImage[] = [];
    for (const [index, { upload, bytes }] of decoded.entries()) {
      const name = workThreadImageName(entryId, index, upload.mimeType);
      await writeFile(join(folder, name), bytes, { mode: 0o600 });
      images.push({ name, mimeType: upload.mimeType, bytes: bytes.length });
    }
    return images;
  }

  subscribe(listener: WorkThreadListener): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Waits for the changes so far (tests, and the server's stop). */
  settled(): Promise<unknown> {
    return this.#queue.catch(() => undefined);
  }

  #path(id: WorkThreadId): string {
    return join(this.folder, `${id}${SUFFIX}`);
  }

  #serial<T>(change: () => Promise<T>): Promise<T> {
    const run = this.#queue.catch(() => undefined).then(change);
    this.#queue = run;
    return run;
  }

  #tell(summary: WorkThreadSummary, entry?: WorkThreadEntry, quoted = false): void {
    for (const listener of [...this.#listeners]) listener(summary, entry, quoted);
  }

  /**
   * The times the person read the threads. Without the file (a server from before it), every thread counts as read up
   * to its latest news, so nothing lights up at once after the update; then it is written.
   */
  async #loadSeen(): Promise<void> {
    const read = await this.#loadTimes(SEEN, this.#seen, this.#unreadSeen);
    if (!read) {
      for (const [id, kept] of this.#threads)
        if (kept.summary.heardAt != null) this.#seen.set(id, kept.summary.heardAt);
      await this.#writeSeen();
    }
    for (const [id, time] of this.#seen) {
      const kept = this.#threads.get(id);
      if (kept !== undefined) kept.summary = { ...kept.summary, seenAt: time };
    }
  }

  /** The pinned threads; a file it cannot read pins none. */
  async #loadPins(): Promise<void> {
    await this.#loadTimes(PINS, this.#pins, this.#unreadPins);
    for (const [id, time] of this.#pins) {
      const kept = this.#threads.get(id);
      if (kept !== undefined) kept.summary = { ...kept.summary, pinnedAt: time };
    }
  }

  /**
   * The times kept in `file`, by thread; false when it keeps none that can be read. One of a thread this version cannot
   * read goes to `unread`, and is written back as it was.
   */
  async #loadTimes(
    file: string,
    times: Map<WorkThreadId, number>,
    unread: Map<string, unknown>,
  ): Promise<boolean> {
    const kept = await readKeptEntries(join(this.folder, file), "record", z.number());
    for (const [id, time] of kept?.unread ?? []) unread.set(id, time);
    for (const [id, time] of kept?.read ?? []) {
      const thread = this.#threads.get(id as WorkThreadId);
      if (thread === undefined) unread.set(id, time);
      else times.set(thread.summary.id, time);
    }
    return kept !== null;
  }

  async #writeSeen(): Promise<void> {
    await writeFileAtomic(
      join(this.folder, SEEN),
      `${JSON.stringify(Object.fromEntries([...this.#unreadSeen, ...this.#seen]))}\n`,
      // A message waits behind it.
      { unflushed: true },
    );
  }

  #keepCall(call: string, thread: WorkThreadId, entry: WorkThreadEntry): void {
    this.#calls.set(call, { thread, entry: entry.id, at: entry.at, told: false });
    const now = this.#now();
    if (now - this.#callsSwept < CALLS_SWEPT_MS) return;
    this.#callsSwept = now;
    for (const [old, { at }] of this.#calls) if (now - at > CALLS_KEPT_MS) this.#calls.delete(old);
  }

  /** Takes up what a call posted, from the line after its entry; one of days ago is asked no more. */
  #loadCall(id: WorkThreadId, kept: Kept | null, line: CallLine): void {
    const at = kept?.summary.updatedAt;
    if (at === undefined || this.#now() - at > CALLS_KEPT_MS) return;
    if (line.type === "taken")
      this.#calls.set(line.call, { thread: id, entry: line.entry, at, told: false });
    else {
      const known = this.#calls.get(line.call);
      if (known !== undefined) this.#calls.set(line.call, { ...known, told: true });
    }
  }

  /** A thread's file folded; a last line cut short is dropped from the file; a line it cannot read is skipped. */
  async #load(id: WorkThreadId, path: string): Promise<Kept | null> {
    let text = await readFile(path, "utf8");
    if (text !== "" && !text.endsWith("\n")) {
      text = text.slice(0, text.lastIndexOf("\n") + 1);
      await writeFileAtomic(path, text);
    }
    let kept: Kept | null = null;
    // A line skipped keeps its number: the next entry must not take it, or pages take the one for the other.
    const skipped = (line: unknown): void => {
      if (kept !== null) kept.newest = Math.max(kept.newest, numberOf(line));
    };
    for (const line of text.split("\n")) {
      if (line.trim() === "") continue;
      let read: unknown;
      try {
        read = JSON.parse(line);
      } catch {
        continue;
      }
      const parsed = WorkThreadEntry.safeParse(read);
      if (!parsed.success) {
        const call = CallLine.safeParse(read);
        if (call.success) this.#loadCall(id, kept, call.data);
        else skipped(read);
        continue;
      }
      const entry = parsed.data;
      if (kept === null) {
        if (entry.type !== "created") return null;
        kept = started(id, entry);
        continue;
      }
      if (entry.type === "created") {
        skipped(entry);
        continue;
      }
      try {
        check(kept, entry);
      } catch {
        skipped(entry);
        continue;
      }
      fold(kept, entry);
    }
    return kept;
  }
}

/**
 * The person's answer and the app's, for a question whose time is over, can come at the same moment: the first one is the
 * answer, as the chat goes on with it at once.
 */
function checkFirst(
  kept: Kept,
  { ask, questionId }: Extract<WorkThreadPost, { type: "answer" }>,
  by: WorkThreadAuthor,
): void {
  const given = kept.asks.get(ask)?.answers.get(questionId);
  if (given === undefined) return;
  if (by.kind === "app") throw new WorkThreadRefused(`question "${questionId}" has its answer`);
  if (given.note?.startsWith(WORK_THREAD_WENT_AHEAD) === true)
    throw new WorkThreadRefused(
      `nobody had answered in time, so it just went ahead with "${given.picked.join(", ")}": write in the thread what you want instead`,
    );
}

/** Refuses a post the thread cannot take: an answer to no question, or one already handed over, and the like. */
function check(kept: Kept, post: WorkThreadPost): void {
  switch (post.type) {
    case "question": {
      const ids = new Set<string>();
      for (const question of post.questions) {
        if (ids.has(question.id))
          throw new WorkThreadRefused(`two questions have the id "${question.id}"`);
        ids.add(question.id);
        const labels = new Set(question.options.map((option) => option.label));
        if (labels.size !== question.options.length)
          throw new WorkThreadRefused(
            `question "${question.id}" has two choices of the same label`,
          );
        if (question.recommended !== undefined && question.recommended >= question.options.length)
          throw new WorkThreadRefused(
            `question "${question.id}" recommends a choice it does not have`,
          );
      }
      return;
    }
    case "answer": {
      const ask = kept.asks.get(post.ask);
      const question = ask?.questions.get(post.questionId);
      if (ask === undefined || question === undefined)
        throw new WorkThreadRefused(`there is no question "${post.questionId}" in ${post.ask}`);
      if (ask.sent.has(post.questionId))
        throw new WorkThreadRefused(`question "${post.questionId}" was answered and sent already`);
      const labels = new Set(question.options.map((option) => option.label));
      for (const label of post.answer.picked)
        if (!labels.has(label))
          throw new WorkThreadRefused(`question "${post.questionId}" has no choice "${label}"`);
      if (!question.multi && post.answer.picked.length > 1)
        throw new WorkThreadRefused(`question "${post.questionId}" takes one choice`);
      if (post.answer.skipped && (post.answer.picked.length > 0 || post.answer.typed !== undefined))
        throw new WorkThreadRefused("a skipped question has no answer");
      if (
        !post.answer.skipped &&
        post.answer.picked.length === 0 &&
        (post.answer.typed === undefined || post.answer.typed.trim() === "")
      )
        throw new WorkThreadRefused(`the answer to "${post.questionId}" is empty`);
      return;
    }
    case "sent": {
      const ask = kept.asks.get(post.ask);
      if (ask === undefined) throw new WorkThreadRefused(`there is no ask ${post.ask}`);
      for (const questionId of post.questionIds) {
        if (!ask.answers.has(questionId))
          throw new WorkThreadRefused(`question "${questionId}" has no answer to send`);
        if (ask.sent.has(questionId))
          throw new WorkThreadRefused(`question "${questionId}" was sent already`);
      }
      return;
    }
    case "kind":
      if (kept.summary.kind === "briefing")
        throw new WorkThreadRefused("the daily briefing keeps its own kind");
      return;
    default:
      return;
  }
}
