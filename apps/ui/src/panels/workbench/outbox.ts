/**
 * What the person posted in Workbench (a thread, a message in one) that the server has not answered yet. It shows at
 * once where it belongs, marked "Sending…": over a slow link the answer took up to 170 s, in which the box was empty
 * and nothing said where the words had gone (on a cross-border link, Dec 22). A post goes until the server has it,
 * under one id (`postOnce`), and is kept on this device meanwhile, so it also goes on after a reload or a restart of
 * the app.
 */
import { type AppClient, picturesAhead } from "@omp-app/client";
import {
  attachedSummary,
  type ThreadId,
  type WorkDraftKey,
  type WorkThreadEntry,
  WorkThreadId,
  type WorkThreadImage,
  type WorkThreadImageUpload,
  type WorkThreadKind,
  type WorkThreadSummary,
  WorkThreadsPort,
  withNamesAlone,
  workThreadImageName,
} from "@omp-app/contracts";
import { type DraftKeeper, deviceKeeper } from "../../chat/drafts";
import { newSendId, postOnce } from "../../chat/sendOnce";
import { timedSend } from "../../perf/sends";

interface PostCommon {
  readonly text: string;
  readonly images: readonly WorkThreadImageUpload[];
  /** The box it came from, which gets the words back when it fails after a restart of the app. */
  readonly box: WorkDraftKey;
}
/** A thread from the box, whose title is the start of the message, or from the New thread form. */
export interface NewThreadPost extends PostCommon {
  readonly kind: "thread";
  readonly chat: ThreadId;
  readonly title: string;
  /** The kind given in the form, as its title was; none for one from the box, which the chat that takes it names. */
  readonly formKind?: WorkThreadKind;
}
export interface MessagePost extends PostCommon {
  readonly kind: "message";
  /** The thread it goes into: also one still on its way itself, by its stand-in id. */
  readonly thread: WorkThreadId;
}
export type Post = NewThreadPost | MessagePost;

export interface Outgoing {
  /** Stands in for the thread's (or the entry's) id until the server has given it one. */
  readonly id: WorkThreadId;
  readonly sendId: string;
  readonly at: number;
  readonly post: Post;
  /** The newest entry this page had of the thread as the message went: what is under it was there before. Not kept. */
  readonly after?: string;
  /** The server has it, and this many entries with it, more than the page holds yet: it shows until those come. */
  readonly there?: number;
}

/** Where the posts on their way are kept, in this device's keeper. */
const KEPT = "workbench-outbox";
/** A post older than this is not sent any more after a restart: its words go back to its box. */
const KEPT_FOR_MS = 24 * 60 * 60_000;
const STAND_IN = "sending";
let serial = 0;
/** A thread id of the server's own form that no server gives out. */
const standIn = (): WorkThreadId => {
  serial += 1;
  return WorkThreadId.parse(`${STAND_IN}${Date.now().toString(36)}${serial.toString(36)}`);
};
/** Whether `id` stands in for a thread or an entry the server has not answered for. */
export const isStandIn = (id: string): boolean => id.startsWith(STAND_IN);

/** A thread from the box opens by itself when the server had it within this long: later it would come as a surprise. */
export const OPENS_WITHIN_MS = 1_500;
/** In place of the time of what the server does not have yet. */
export const SENDING = "Sending…";
/** Posts whose pictures are kept after the server has them, until its entries have been drawn. */
const KEPT_WITH_PICTURES = 6;
/** This device's clock and the server's may be this far apart when a post is looked for among what the server has. */
const CLOCKS_APART_MS = 60_000;
const YOU = { kind: "person" } as const;

/** How many bytes base64 `data` stands for. */
const bytesOf = (data: string): number =>
  (data.length / 4) * 3 - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0);
const sameSizes = (
  theirs: readonly WorkThreadImage[],
  sent: readonly WorkThreadImageUpload[],
): boolean =>
  theirs.length === sent.length &&
  theirs.every(({ bytes }, index) => bytes === bytesOf(sent[index]?.data ?? ""));

/** The entry a post will be, under `id`: a thread's first, or a message in one. Its pictures are `picturesOf`. */
export function entryOf(
  { at, post, ...going }: Outgoing,
  id: string = going.id,
): WorkThreadEntry & { readonly type: "created" | "message" } {
  const images = post.images.map(({ data, mimeType }, index) => ({
    name: workThreadImageName(id, index, mimeType),
    mimeType,
    bytes: bytesOf(data),
  }));
  const head = { id, at, by: YOU, text: post.text, ...(images.length === 0 ? {} : { images }) };
  return post.kind === "message"
    ? { ...head, type: "message" }
    : {
        ...head,
        type: "created",
        title: post.title,
        kind: post.formKind ?? "new",
        owner: post.chat,
      };
}

/** The thread a post will be, as the list shows it. */
export function threadOf(going: Outgoing & { readonly post: NewThreadPost }): WorkThreadSummary {
  const { id, at, post } = going;
  return {
    id,
    title: post.title,
    kind: post.formKind ?? "new",
    state: "open",
    owner: post.chat,
    createdAt: at,
    createdBy: YOU,
    updatedAt: at,
    progress: null,
    unanswered: 0,
    links: [],
    // As the server says it: chats by their names, and files, not the paragraph that tells the chat where they are.
    last:
      post.text === ""
        ? null
        : { type: "created", text: attachedSummary(withNamesAlone(post.text)), at },
    entries: 1,
    ...(post.formKind === undefined ? { named: "first-words" } : {}),
  };
}

const opens = (going: Outgoing): going is Outgoing & { readonly post: NewThreadPost } =>
  going.post.kind === "thread";

/** The threads on their way to `owner`'s Workbench (null: every chat's) that `threads` does not hold yet. */
export function threadsOnTheWay(
  posts: readonly Outgoing[],
  owner: ThreadId | null,
  threads: readonly WorkThreadSummary[],
): readonly WorkThreadSummary[] {
  return posts
    .filter(opens)
    .filter(
      ({ at, post }) =>
        (owner === null || post.chat === owner) &&
        // The server tells of a new thread just before it answers for it.
        !threads.some(
          (thread) =>
            thread.createdBy.kind === "person" &&
            thread.title === post.title &&
            thread.createdAt > at - CLOCKS_APART_MS,
        ),
    )
    .map(threadOf);
}

/**
 * The messages on their way into the thread `id` that `entries` does not hold yet. The server tells of a message just
 * before it answers for it: its entry is one with the same words, and of no other message here that says the same.
 */
export function messagesOnTheWay(
  posts: readonly Outgoing[],
  id: WorkThreadId,
  entries: readonly WorkThreadEntry[],
): readonly WorkThreadEntry[] {
  const taken = new Set<string>();
  return posts
    .filter((going) => {
      if (going.post.kind !== "message" || going.post.thread !== id) return false;
      if (going.there !== undefined && entries.length >= going.there) return false;
      const its = entryIn(entries, going, taken);
      if (its !== undefined) taken.add(its.id);
      return its === undefined;
    })
    .map((going) => entryOf(going));
}

/** The entry a message became, but for those `taken` by others; undefined while it is not among `entries`. */
function entryIn(
  entries: readonly WorkThreadEntry[],
  { at, after, post }: Outgoing,
  taken: ReadonlySet<string>,
): WorkThreadEntry | undefined {
  const before = after === undefined ? -1 : entries.findIndex((entry) => entry.id === after);
  return entries.find(
    (entry, index) =>
      entry.type === "message" &&
      entry.by.kind === "person" &&
      entry.text === post.text &&
      (before === -1 ? entry.at > at - CLOCKS_APART_MS : index > before) &&
      !taken.has(entry.id),
  );
}

export class Outbox {
  readonly #client: AppClient;
  readonly #keeper: () => DraftKeeper;
  readonly #on: OutboxHooks;
  #posts: readonly Outgoing[] = [];
  readonly #listeners = new Set<() => void>();
  /** The threads that were shown under a stand-in, by it, and who waits for one. */
  readonly #arrived = new Map<WorkThreadId, WorkThreadId>();
  readonly #opening = new Map<WorkThreadId, Promise<WorkThreadId>>();
  /** The last posts with pictures that the server has: their entries come from it, the pictures are here. */
  #withPictures: readonly Outgoing[] = [];
  /** The writes of the kept copy, one after the other. */
  #kept: Promise<unknown> = Promise.resolve();

  constructor(client: AppClient, on: OutboxHooks, keeper: () => DraftKeeper = deviceKeeper) {
    this.#client = client;
    this.#on = on;
    this.#keeper = keeper;
  }

  readonly getSnapshot = (): readonly Outgoing[] => this.#posts;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** The thread `id` stands in for, once the server has it; else `id` itself. */
  realId(id: WorkThreadId): WorkThreadId {
    return this.#arrived.get(id) ?? id;
  }

  /** The pictures of `entry` in `thread`, when they were sent from here a while ago or are on their way. */
  picturesOf(
    thread: WorkThreadId,
    entry: WorkThreadEntry & { readonly type: "created" | "message" },
  ): readonly WorkThreadImageUpload[] | undefined {
    const theirs = entry.images ?? [];
    return [...this.#posts, ...this.#withPictures].find(
      ({ id, post }) =>
        entry.id === id ||
        (entry.by.kind === "person" &&
          (entry.type === "message") === (post.kind === "message") &&
          entry.text === post.text &&
          this.realId(post.kind === "message" ? post.thread : id) === thread &&
          // Two messages of a picture each may say the same; their pictures' sizes tell them apart.
          sameSizes(theirs, post.images)),
    )?.post.images;
  }

  /** Sends `post`, which shows until the answer; a failure takes it off again and is the caller's. */
  send(post: Post): Promise<WorkThreadSummary> {
    const going: Outgoing = { id: standIn(), sendId: newSendId(), at: Date.now(), post };
    const after = post.kind === "message" ? this.#on.held(post.thread)?.at(-1)?.id : undefined;
    this.#show([...this.#posts, after === undefined ? going : { ...going, after }]);
    this.#keep((kept) => [...kept, going]);
    return this.#go(going);
  }

  /** The page holds these entries of `thread` now: what the server has of it already shows as one of them. */
  holds(thread: WorkThreadId, entries: readonly WorkThreadEntry[]): void {
    for (const going of this.#posts) {
      const { post, there } = going;
      if (post.kind === "message" && post.thread === thread && there !== undefined)
        if (there <= entries.length) this.#shows(going, entries);
    }
  }

  /** The entry of `going` stands in its thread: the next message that says the same is another one. */
  #shows({ id: sent }: Outgoing, entries: readonly WorkThreadEntry[]): void {
    const going = this.#posts.find(({ id }) => id === sent);
    if (going?.post.kind !== "message") return;
    const { text, thread } = going.post;
    const its = entryIn(entries, going, new Set());
    const isLater = (after: string | undefined): boolean =>
      its !== undefined && entries.indexOf(its) > entries.findIndex((entry) => entry.id === after);
    this.#show(
      this.#posts
        .filter(({ id }) => id !== sent)
        .map((each) =>
          isLater(each.after) &&
          each.post.kind === "message" &&
          each.post.text === text &&
          each.post.thread === thread
            ? { ...each, after: its?.id ?? "" }
            : each,
        ),
    );
  }

  /**
   * Sends what an earlier run of the page still had on its way: the server may have it already, and then takes it once.
   * One that fails for good gives its words back to its box.
   */
  async resume(): Promise<void> {
    const kept = (await this.#readKept().catch(() => [])).filter(
      ({ id }) => !this.#posts.some((shown) => shown.id === id),
    );
    if (kept.length === 0) return;
    const late = kept.filter(({ at }) => Date.now() - at > KEPT_FOR_MS);
    const going = kept.filter((each) => !late.includes(each));
    this.#show([...going, ...this.#posts]);
    for (const each of late) this.#return(each);
    for (const each of going) this.#go(each).catch(() => this.#return(each));
  }

  #return(going: Outgoing): void {
    this.#forget(going);
    this.#on.failed(going.post);
  }

  async #go(going: Outgoing): Promise<WorkThreadSummary> {
    const { post, sendId } = going;
    const port = this.#client.port(WorkThreadsPort);
    const pictures = picturesAhead(this.#client);
    // Said before its box is emptied, which would leave the rest of a picture here.
    pictures.claim(post.images);
    const put = <T>(
      line: string,
      send: (more: { images?: WorkThreadImageUpload[]; sendId?: string }) => Promise<T>,
    ): Promise<T> =>
      pictures.send(line, post.images, (named) =>
        postOnce(
          this.#client,
          (once) => send({ ...(named.length === 0 ? {} : { images: [...named] }), ...once }),
          sendId,
        ),
      );
    const sent =
      post.kind === "thread"
        ? timedSend(
            this.#client,
            "workbench thread",
            put(post.chat, (more) =>
              port.open({
                title: post.title,
                // Not always a question: the chat that takes it sorts it (bug, feature, task, question).
                kind: post.formKind ?? "new",
                ...(post.formKind === undefined ? { fromMessage: true } : {}),
                text: post.text,
                to: { kind: "chat", threadId: post.chat },
                ...more,
              }),
            ),
          )
        : timedSend(
            this.#client,
            "workbench reply",
            // A message written in a thread that is still on its way goes once that has arrived.
            Promise.resolve(this.#opening.get(post.thread) ?? this.realId(post.thread)).then((id) =>
              put(id, (more) => port.message({ id, text: post.text, ...more })),
            ),
          );
    if (post.kind === "thread") {
      const opening = sent.then((thread) => thread.id);
      opening.catch(() => undefined);
      this.#opening.set(going.id, opening);
    }
    let there: number | undefined;
    try {
      const thread = await sent;
      if (post.images.length > 0)
        this.#withPictures = [going, ...this.#withPictures.slice(0, KEPT_WITH_PICTURES - 1)];
      if (post.kind === "thread") {
        this.#arrived.set(going.id, thread.id);
        // The messages written in it meanwhile are the real thread's: under the id that stood in for it they would be
        // shown nowhere, and after a restart go nowhere.
        const inIt = (each: Outgoing): Outgoing =>
          each.post.kind === "message" && each.post.thread === going.id
            ? { ...each, post: { ...each.post, thread: thread.id, box: `reply:${thread.id}` } }
            : each;
        this.#posts = this.#posts.map(inIt);
        this.#keep((kept) => kept.map(inIt));
        this.#on.opened(thread, entryOf(going, "e1"), going.id);
      } else {
        // A page that missed something (its line had dropped) reads the thread before it shows the entry: until then the
        // message stays as it is.
        const entries = this.#on.held(thread.id);
        if (entries === null || entries.length < thread.entries) there = thread.entries;
        else this.#shows(going, entries);
      }
      return thread;
    } finally {
      this.#opening.delete(going.id);
      this.#forget(going, there);
    }
  }

  #forget(going: Outgoing, there?: number): void {
    this.#show(
      there === undefined
        ? this.#posts.filter(({ id }) => id !== going.id)
        : this.#posts.map((each) => (each.id === going.id ? { ...each, there } : each)),
    );
    this.#keep((kept) => kept.filter(({ id }) => id !== going.id));
  }

  #show(posts: readonly Outgoing[]): void {
    this.#posts = posts;
    for (const listener of this.#listeners) listener();
  }

  /** The kept copy, changed: read with each change, as another window of the same browser keeps its posts there too. */
  #keep(change: (kept: readonly Outgoing[]) => readonly Outgoing[]): void {
    // A server that does not take a post once would get it twice after a restart.
    if (!this.#client.hasCapability("host.threads-send-once")) return;
    this.#kept = this.#kept
      .then(() =>
        this.#keeper().update(KEPT, (raw) => {
          const next = change(keptIn(raw));
          return next.length === 0 ? undefined : JSON.stringify(next);
        }),
      )
      // Kept nowhere (a private window): it goes on its way all the same.
      .catch(() => undefined);
  }

  async #readKept(): Promise<readonly Outgoing[]> {
    return keptIn(await this.#keeper().get(KEPT));
  }
}

function keptIn(raw: string | undefined): readonly Outgoing[] {
  try {
    const kept: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(kept) ? (kept as Outgoing[]) : [];
  } catch {
    return [];
  }
}

export interface OutboxHooks {
  /** A thread that was on its way is there now, with its first entry; `standIn`: the id it was shown under. */
  readonly opened: (
    thread: WorkThreadSummary,
    first: WorkThreadEntry,
    standIn: WorkThreadId,
  ) => void;
  /** A post of an earlier run did not go: its words go back into the box they came from. */
  readonly failed: (post: Post) => void;
  /** The entries the page holds of a thread; null: none. */
  readonly held: (thread: WorkThreadId) => readonly WorkThreadEntry[] | null;
}
