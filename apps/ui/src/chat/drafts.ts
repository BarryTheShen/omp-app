import type { AppClient } from "@omp-app/client";
import {
  type DraftChanged,
  type DraftScope,
  DraftStore,
  expandMentions,
  type Revision,
  type ThreadId,
  type WorkDraftKey,
} from "@omp-app/contracts";
import { createStore, del, get, promisifyRequest, set } from "idb-keyval";
import { afterOutage, follow } from "../follow";
import { shortenMentions } from "./mentionLabels";

/** Where a device keeps its own copy of each draft, under a key. */
export interface DraftKeeper {
  get(key: string): Promise<string | undefined>;
  set(key: string, text: string): Promise<void>;
  del(key: string): Promise<void>;
  /**
   * Reads and writes in one step, for what other windows of the browser change too: read first and written after,
   * two at the same moment lost one's change. Undefined: nothing is kept any more.
   */
  update(key: string, change: (held: string | undefined) => string | undefined): Promise<void>;
}

/** This browser's IndexedDB, opened the first time a draft is kept (not when the module loads). */
function browserKeeper(): DraftKeeper {
  const store = createStore("omp-app-ui", "drafts");
  return {
    get: (key) => get<string>(key, store),
    set: (key, text) => set(key, text, store),
    del: (key) => del(key, store),
    // (The library's own `update` keeps a key with nothing under it.)
    update: (key, change) =>
      store(
        "readwrite",
        (kept) =>
          new Promise<void>((resolve, reject) => {
            const reading: IDBRequest<string | undefined> = kept.get(key);
            reading.onerror = () => reject(reading.error);
            reading.onsuccess = () => {
              try {
                const next = change(reading.result);
                if (next === undefined) kept.delete(key);
                else kept.put(next, key);
                resolve(promisifyRequest(kept.transaction));
              } catch (error) {
                reject(error);
              }
            };
          }),
      ),
  };
}

let keeper: DraftKeeper | null = null;
/** Where this device keeps texts of its own: drafts, and what Workbench has on its way (`outbox.ts`). */
export const deviceKeeper = (): DraftKeeper => {
  keeper ??= browserKeeper();
  return keeper;
};

/** The phone app keeps its drafts in its own files: it names its keeper once, before any draft is read. */
export function keepDraftsIn(next: DraftKeeper): void {
  keeper = next;
}

/** Where this device keeps a new chat's text: under its pane's key. */
const newChatKey = (paneChat: string): string => `new-chat:${paneChat}`;
/** A scope as the app's `changed` stream names it, and as this browser keeps a Workbench box's text. */
const scopeKey = (scope: DraftScope): string =>
  scope.kind === "thread"
    ? `thread:${scope.threadId}`
    : scope.kind === "folder"
      ? `folder:${scope.folder}`
      : `work:${scope.key}`;

/**
 * This device's copy of a draft: its text, and whether the app's copy lacks it yet (`unsent`: typed here, not written
 * there). Kept as JSON; a copy kept before 2026-12-04 is the bare text, and counts as written.
 */
interface KeptHere {
  readonly text: string;
  readonly unsent: boolean;
  /** What `rewriteHere` began from, and the app's copy has by now, for all this device knows. */
  readonly from?: string;
  /** The revision of the app's copy it was typed over, when that was known; null: there was none. */
  readonly over?: Revision | null;
}
const KEPT_VERSION = 2;
const encodeKept = (kept: KeptHere): string => JSON.stringify({ v: KEPT_VERSION, ...kept });
function decodeKept(raw: string | undefined): KeptHere | undefined {
  if (raw === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null) {
      const { v, text, unsent, from, over } = parsed as Record<string, unknown>;
      if (v === KEPT_VERSION && typeof text === "string")
        return {
          text,
          unsent: unsent === true,
          ...(typeof from === "string" ? { from } : {}),
          ...(typeof over === "string" || over === null ? { over: over as Revision | null } : {}),
        };
    }
  } catch {
    // The bare text of an older copy.
  }
  return { text: raw, unsent: false };
}
/**
 * Whether another writer's text has all of `mine` in it: that one was saved from here with its answer lost, and another
 * device went on from it (or words were put before it there). Written over it, the older text took the newer one's place.
 */
const goesOnFrom = (theirs: string, mine: string): boolean =>
  mine !== "" && (theirs.startsWith(mine) || theirs.endsWith(`\n\n${mine}`));
/** How long typing pauses before the app's copy is written. */
const SERVER_DELAY_MS = 800;
/** A write that did not get through is tried again after this, doubling up to `RETRY_MAX_MS`, `RETRIES` times. */
const RETRY_MS = 2_000;
const RETRY_MAX_MS = 30_000;
const RETRIES = 20;

/** A change to a kept text, from what is held as the box shows it. */
type Change = (held: string) => string;

const LEFT_KEY = "omp-app:left-in-box";
interface LeftInBox {
  readonly keys: readonly string[];
  readonly text: string;
}
/** By the page's client: null once it was told, or there was nothing. */
const LEFT = new WeakMap<AppClient, LeftInBox | null>();
/**
 * What the box of this chat held as the page before went (`noteLeft`), if this one is that page loaded again; told once.
 * The tab's own storage answers at once, where the device's copy comes after the page is painted: the box stood empty,
 * then the text came in and it grew.
 */
function leftInBox(client: AppClient, key: string): string | null {
  let left = LEFT.get(client);
  if (left === undefined) {
    try {
      left = JSON.parse(sessionStorage.getItem(LEFT_KEY) ?? "null") as LeftInBox | null;
      sessionStorage.removeItem(LEFT_KEY);
    } catch {
      left = null;
    }
    LEFT.set(client, left);
  }
  if (left === null || !left.keys.includes(key)) return null;
  LEFT.set(client, null);
  return left.text;
}

/** What the boxes that went are still writing to the app's copy, by the scope's key. */
const LEAVING = new WeakMap<AppClient, Map<string, Promise<void>>>();

/**
 * A chat's unsent text, kept so typed text is never lost (H2): every change goes to this device's own copy at once (a
 * browser's IndexedDB, the phone app's files: `keepDraftsIn`), and to the app's draft store a moment later, where
 * another device finds it. This device's copy wins only while the app's copy lacks it (typed here and not written
 * there yet) or cannot be read; otherwise the app's copy is the newer one, so a text sent or cleared on another device
 * does not come back here (2026-12-04: typed on a phone, finished and sent on the desktop, back in the phone's box).
 * While a window is open it follows the app's copy too (`follow`), so a text another window or browser saved, sent or
 * cleared shows in its box while nothing of its own waits to be written.
 *
 * A new chat has no id until omp opens it, so its text is kept under its pane's key (`forNewChat`) and, once the chat
 * has an id, under that id too (`keepFor`): a reload that opens the same pane finds it by the pane's key, and one that
 * opens the saved chat finds it by the id.
 *
 * The copies hold each mention as its link and the box shows its label (`links`), so a text that comes back after a
 * reload or on another device still says which page was meant.
 */
export class ChatDraft {
  readonly #client: AppClient;
  readonly links: Map<string, string>;
  /** Where this browser keeps the text: the pane's key for a new chat, and each id the chat has had. */
  readonly #keys: string[];
  /** Where `load` reads from: the first key. */
  #loadKey: string;
  /** Whether it is a new chat's, kept under its pane's key. */
  #isNew = false;
  /** The app's copy `load` reads: a saved chat's own, none for a new chat without an id. */
  #loadScope: DraftScope | null;
  /** The app's copy changes are written to; null for a new chat that has no id yet. */
  #scope: DraftScope | null;
  /** The app's copy's revision; null when it has none, undefined while that is not known (it could not be read). */
  #revision: Revision | null | undefined = null;
  #pending: string | null = null;
  /**
   * What put words in (`put`) since the app's copy last held this text, to be done again on the text another device wrote
   * there meanwhile; null when something was typed as well, which stands as it is.
   */
  #puts: readonly Change[] | null = null;
  /** Writes that did not get through since the last that did. */
  #failures = 0;
  /** The texts of those writes: one may stand in the app's copy, as only its answer was lost. */
  #tried: string[] = [];
  /** The text this draft holds: the last typed, or what `load` found. Null until one of them. */
  #text: string | null = null;
  /** How often it was changed here: a text typed while `load` was on its way is newer than what that found. */
  #changes = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  /** A write to the app's copy is under way: what the app says meanwhile may be that write. */
  #writing = false;
  /** The writes under way, until the last of them is through. */
  #writes: Promise<void> | null = null;
  /**
   * What the box before this one wrote as it went. Read ahead of it, the app's copy looked empty: a message sent at once
   * from the box shown again then cleared nothing there, and came back in the box later.
   */
  #before: Promise<void> | undefined;
  /** This device's copy holds text typed here that the app's copy may lack (`KeptHere.unsent`). */
  #unsentHere = false;
  /** The changes `rewrite` made here that the app's copy lacks, and what this device's copy held before the first. */
  #changed: { readonly was: KeptHere | undefined; readonly changes: Change[] } | null = null;
  /** `rewrite`'s steps on this device's copy, one after the other: each reads it and writes it anew. */
  #steps: Promise<void> = Promise.resolve();
  /** `rewrite`'s changes on their way to the app's copy. */
  #rewriting: Promise<void> | null = null;
  /** What another writer left in the app's copy while something of this one's own waited to go there. */
  #unheard: DraftChanged | null = null;
  /** Who hears texts other writers saved (`follow`), and the stop of the subscription for the scope followed now. */
  #follower: ((before: string, next: string) => void) | null = null;
  #stopFollowing: (() => void) | null = null;
  /** It was let go of (`dispose`). */
  #gone = false;
  /** The box on the screen that shows it (`showIn`). */
  #box: ((text: string) => void) | null = null;

  /**
   * The draft of a saved chat, under its id; with a pane key, of a new chat that has no id yet, or has had this one
   * since the app ran last (`threadId`); or of one of Workbench's boxes (`{ work: key }`). `links`: what each mention's
   * label in the box stands for, which the box adds to as its `@` menu puts one in (`mentionLabels.ts`).
   */
  constructor(
    client: AppClient,
    home:
      | ThreadId
      | { readonly paneChat: string; readonly threadId?: ThreadId }
      | { readonly work: WorkDraftKey },
    links: Map<string, string> = new Map(),
  ) {
    this.#client = client;
    this.links = links;
    if (typeof home === "string") {
      this.#loadKey = home;
      this.#scope = { kind: "thread", threadId: home };
    } else if ("work" in home) {
      this.#scope = { kind: "work", key: home.work };
      this.#loadKey = scopeKey(this.#scope);
    } else {
      const { paneChat, threadId } = home;
      this.#isNew = true;
      this.#loadKey = newChatKey(paneChat);
      this.#scope = threadId === undefined ? null : { kind: "thread", threadId };
    }
    this.#keys = [this.#loadKey];
    if (this.#isNew && this.#scope?.kind === "thread") this.#keys.push(this.#scope.threadId);
    this.#text = leftInBox(client, this.#loadKey);
    this.#loadScope = this.#scope;
    // Not known before `load` has read it: taken as "no copy", a message sent before that stayed in the app's copy.
    if (this.#scope !== null) this.#revision = undefined;
    this.#before =
      this.#scope === null ? undefined : LEAVING.get(client)?.get(scopeKey(this.#scope));
  }

  /** The draft of a new chat: kept under its pane's key, which the saved layout keeps across a reload. */
  static forNewChat(client: AppClient, paneChat: string, threadId?: ThreadId): ChatDraft {
    return new ChatDraft(client, { paneChat, ...(threadId === undefined ? {} : { threadId }) });
  }

  /** The text of one of Workbench's boxes, kept as a chat's is until it is sent. */
  static forWork(client: AppClient, key: WorkDraftKey, links?: Map<string, string>): ChatDraft {
    return new ChatDraft(client, { work: key }, links);
  }

  /** A kept text as the box shows it: its links as their labels. */
  #shown(text: string): string {
    return shortenMentions(text, 0, this.links).text;
  }

  /** `puts` done on a kept text, as the box shows it. */
  #on(text: string, puts: readonly Change[]): string {
    return puts.reduce((held, change) => change(held), this.#shown(text));
  }

  /** The text it holds now, as the box shows it: a box drawn anew has it before `load` has read anything. */
  get shown(): string {
    return this.#shown(this.#text ?? "");
  }

  /** Whether it was typed in here: what `load` finds then does not take that text's place. */
  get isTyped(): boolean {
    return this.#changes > 0;
  }

  /** The page goes: its next load has the text in the box from its first picture on. */
  noteLeft(): void {
    try {
      sessionStorage.removeItem(LEFT_KEY);
      if (this.#text === null || this.#text === "") return;
      const noted: LeftInBox = { keys: this.#keys, text: this.#text };
      sessionStorage.setItem(LEFT_KEY, JSON.stringify(noted));
    } catch {
      // No session storage, or a text too long for it: the device's copy comes a moment later.
    }
  }

  /** Goes on where the draft of the same chat's box left off: the chat was opened afresh under it (`useOpenedChat`). */
  goesOnFrom(before: ChatDraft): void {
    for (const [label, link] of before.links) this.links.set(label, link);
    this.#text = before.#text;
  }

  /**
   * The text the box shows. `early` hears this device's copy as soon as it is read, before the app's copy answers: over a
   * slow link that answer takes seconds, in which the box looked empty and typing in it wrote over the kept text (Dec 22).
   */
  async load(early?: (text: string) => void): Promise<string> {
    const loadScope = this.#loadScope;
    const changes = this.#changes;
    this.#gone = false;
    const here = this.#rawHere();
    if (early !== undefined)
      void here.then((raw) => {
        const text = decodeKept(raw)?.text ?? "";
        if (text !== "") early(this.#shown(text));
      });
    const ask = async () =>
      loadScope === null
        ? null
        : await this.#afterBefore()
            .then(() => this.#port().get({ scope: loadScope }))
            .catch(() => null);
    const [raw, answer] = await Promise.all([here, ask()]);
    let theirs = answer;
    const asRead = decodeKept(raw);
    // What waits here for the app's copy may have had words put in while that answered (`rewrite`).
    const mine =
      loadScope !== null && asRead?.unsent === true ? ((await this.#here()) ?? asRead) : asRead;
    // Written there by now, it is newer than that answer, or another device has written over it since.
    if (asRead?.unsent === true && mine?.unsent === false && theirs !== null) theirs = await ask();
    if (loadScope !== null)
      this.#revision = theirs === null ? undefined : (theirs.draft?.revision ?? null);
    const isOlder =
      mine?.over !== undefined &&
      theirs?.draft != null &&
      theirs.draft.revision !== mine.over &&
      goesOnFrom(theirs.draft.text, mine.text);
    const fromHere = mine !== undefined && !isOlder && (mine.unsent || theirs === null);
    const kept = fromHere ? mine.text : (theirs?.draft?.text ?? "");
    // Its box went before the answer: one shown since has read the same, and what was sent from that came back.
    if (this.#gone) return this.#shown(kept);
    if (!fromHere && mine !== undefined && mine.text !== kept) this.#keepHere(kept, false);
    // Loaded again as its chat is shown again, it may hold what the box had before: with the older text kept here, a text
    // finished and sent on another device stayed in this box, ready to go twice (2026-12-24).
    if (changes === this.#changes && this.#pending === null && !this.#writing) this.#text = kept;
    // Typed (or sent, which empties it) here while the app's copy was out of reach: it goes there now, or once that can be
    // reached again, so another device, and this one's next open, do not find the older text, and the older text heard
    // meanwhile (`#theirs`) does not take its place. What was typed or sent since this load began goes there by itself.
    const lacks = theirs === null ? mine?.unsent === true : kept !== (theirs.draft?.text ?? "");
    const isNewest = changes === this.#changes && this.#pending === null;
    if (fromHere && loadScope !== null && lacks && isNewest) {
      this.#unsentHere = true;
      this.#queue(kept);
    }
    // The chat had its id before this was read, and nothing yet to keep under it (`keepFor`): begun then by a quick
    // prompt, its box was empty the next time it was shown.
    if (loadScope === null && this.#scope !== null && kept !== "" && isNewest) {
      this.#unsentHere = true;
      this.#keepHere(kept, true);
      this.#queue(kept);
    }
    // A message sent while this waited for the app's copy is not in the box again.
    return changes === this.#changes ? this.#shown(kept) : this.shown;
  }

  change(shown: string): void {
    this.#set(shown, null);
  }

  /**
   * As `change`, for words that are put in rather than typed: `shown` is what `change` made of the box. Words that came
   * back in the same box on two devices, or while the other one was typed on, took the other's place.
   */
  put(change: Change, shown: string): void {
    const waits = this.#pending !== null || this.#writing;
    const puts = waits ? this.#puts : [];
    this.#set(shown, puts === null ? null : [...puts, change]);
  }

  #set(shown: string, puts: readonly Change[] | null): void {
    const text = expandMentions(shown, this.links);
    this.#puts = puts;
    this.#changes += 1;
    this.#text = text;
    this.#unsentHere = true;
    this.#failures = 0;
    this.#keepHere(text, true);
    this.#queue(text);
    if (this.#gone) this.#writesAsItGoes();
    this.#box?.(shown);
  }

  /**
   * `box` hears each text put in with `change`, whoever puts it: what comes back seconds later (a message that did not
   * go, a queued one taken back) is put in by the box that sent it, which may be gone and another one shown by then. That
   * one knew nothing of it, and the next key pressed in it wrote over it. Returns the stop.
   */
  showIn(box: (text: string) => void): () => void {
    this.#box = box;
    return () => {
      if (this.#box === box) this.#box = null;
    };
  }

  /**
   * Changes the text while no box shows it. This device's copy has the change at once, whatever the line does: made only
   * once the app's copy had answered, it was lost with an app that ended while the line was down. The app's copy gets it
   * after that, on top of what it holds when it is the newer one, so `change` may run twice.
   */
  async rewrite(change: Change): Promise<void> {
    await this.#step(async () => {
      const mine = await this.#here();
      const from = mine?.from;
      this.#changed ??= {
        was: from === undefined ? mine : { text: from, unsent: false },
        changes: [],
      };
      this.#changed.changes.push(change);
      await this.#changeHere(mine, change);
    });
    // Another change's way there may have taken this one along.
    if (this.#changed !== null) this.#rewriting ??= this.#rewriteTheirs();
    await this.#rewriting;
  }

  /**
   * `rewrite` in this device's copy alone, for words that are still being written: an app that ends has them the next
   * time it reads them, and no other window hears of half of them. The change is to come again, by `rewrite`.
   */
  rewriteHere(change: Change): Promise<void> {
    this.#unsentHere = true;
    return this.#step(async () => {
      const mine = await this.#here();
      await this.#changeHere(mine, change, mine?.unsent ? mine.from : (mine?.text ?? ""));
    });
  }

  async #changeHere(mine: KeptHere | undefined, change: Change, from?: string): Promise<void> {
    const held = this.#shown(mine?.text ?? "");
    const next = change(held);
    if (next === held) return;
    // Typed and taken out again: there is nothing the app's copy could lack.
    const kept = { text: expandMentions(next, this.links), unsent: next !== from };
    await deviceKeeper()
      .set(this.#loadKey, encodeKept(from === undefined ? kept : { ...kept, from }))
      .catch(() => undefined);
  }

  async #rewriteTheirs(): Promise<void> {
    const scope = this.#loadScope;
    try {
      while (this.#changed !== null) {
        const theirs =
          scope === null
            ? null
            : await this.#afterBefore()
                .then(() => this.#port().get({ scope }))
                .catch(() => null);
        await this.#step(async () => {
          if (this.#changed === null) return;
          const { was, changes } = this.#changed;
          this.#changed = null;
          this.#revision = theirs === null ? undefined : (theirs.draft?.revision ?? null);
          const before = was?.text ?? "";
          const app = theirs === null ? before : (theirs.draft?.text ?? "");
          // As in `load`: what was typed here and not written there wins, else the app's copy is the newer one.
          const text =
            was?.unsent === true || app === before
              ? ((await this.#here())?.text ?? "")
              : expandMentions(this.#on(app, changes), this.links);
          // The change before this one may still be on its way there, over what was just read: this one goes after it.
          const going = this.#pending !== null || this.#writing;
          if (text !== app || going || (theirs === null && was?.unsent === true))
            this.#set(this.#shown(text), was?.unsent === true || going ? null : changes);
          else if (theirs !== null) this.#keepHere(app, false);
        });
      }
    } finally {
      this.#rewriting = null;
    }
  }

  #step(run: () => Promise<void>): Promise<void> {
    const done = this.#steps.then(run);
    this.#steps = done.catch(() => undefined);
    return done;
  }

  /** This device's copy as it is kept. One emptied under a new chat's key says so under the id alone (`#keepHere`). */
  async #rawHere(key?: string): Promise<string | undefined> {
    const keeper = deviceKeeper();
    if (this.#moved !== null) await this.#moved;
    try {
      const kept = await keeper.get(key ?? this.#loadKey);
      if (kept !== undefined || key !== undefined || this.#loadScope?.kind !== "thread")
        return kept;
      return await keeper.get(this.#loadScope.threadId);
    } catch {
      return undefined;
    }
  }
  async #here(key?: string): Promise<KeptHere | undefined> {
    return decodeKept(await this.#rawHere(key));
  }

  /**
   * Keeps what was typed here for a new chat once more, as its page is shown again: two tabs share New chat's box, and
   * what was written in the other one stands over this one's words, or was sent and took them along.
   */
  keepAgain(): void {
    if (this.#scope === null && this.#unsentHere && this.#text) this.#keepHere(this.#text, true);
  }

  /**
   * The chat has this id now (omp opened it, or moved it to its real one): from here every change is kept under it
   * too, and the text held now is written there. Called again with another id, it adds that one.
   */
  keepFor(threadId: ThreadId): void {
    if (!this.#keys.includes(threadId)) this.#keys.push(threadId);
    this.#scope = { kind: "thread", threadId };
    this.#revision = null;
    this.#followScope();
    if (this.#text === null) return;
    // It is kept here from now on, and read here. (A new chat's under its pane's key, until something was said in it.)
    if (!this.#isNew) {
      this.#loadKey = threadId;
      this.#loadScope = this.#scope;
    }
    // An empty box (untouched, or emptied) is nothing the app's copy could lack.
    const unsent = this.#text !== "";
    if (unsent) this.#unsentHere = true;
    void deviceKeeper()
      .set(threadId, encodeKept({ text: this.#text, unsent }))
      .catch(() => undefined);
    this.#queue(this.#text);
  }

  /**
   * A new chat that has an id and a message in it: its text is no longer kept under the pane's key, and the copy there
   * goes. The phone shows every new chat under one key, so text left in this chat's box would otherwise come back in
   * the next new chat's (native CI, 2026-12-11). Before an id, or for a saved chat's draft, it does nothing.
   *
   * `isTaken`: the next new chat is there by now and reads the copy as its own. What stands under the pane's key is that
   * one's, and nothing of it is this chat's.
   */
  leaveNewChatKey(isTaken = false): void {
    if (!this.#isNew || this.#keys.length < 2 || this.#keys[0] !== this.#loadKey) return;
    const left = this.#loadKey;
    this.#keys.shift();
    // Shown again after another chat, its box is read as any chat's: under the key it left it was empty.
    this.#loadKey = this.#keys[0] ?? left;
    this.#loadScope = this.#scope;
    this.#isNew = false;
    if (isTaken) {
      if (this.#text) this.#set("", null);
      return;
    }
    const id = this.#keys[0];
    // Not read yet, after a relaunch: what stands there goes along, or it was in the next new chat's box as well.
    if (this.#text === null && id !== undefined)
      this.#moved = this.#moves(left, id).catch(() => undefined);
    else {
      // Read from under that name, it may stand there alone: under the id is what the first message left of the box.
      if (this.#text !== null) this.#keepHere(this.#text, this.#unsentHere);
      void deviceKeeper()
        .del(left)
        .catch(() => undefined);
    }
  }
  /** This device's copy on its way to the id, from the pane's key it was never read under. */
  #moved: Promise<void> | null = null;
  async #moves(from: string, id: string): Promise<void> {
    const keeper = deviceKeeper();
    let raw: string | undefined;
    // Read and taken away at once: the next new chat's box is read by now, and had the same words in it.
    await keeper.update(from, (has) => {
      raw = has;
      return undefined;
    });
    if (raw === undefined) return;
    // Empty there, it is what the first message left: words typed since, with the line gone, went with that.
    await keeper.update(id, (has) => ((decodeKept(has)?.text ?? "") === "" ? raw : has));
  }

  /**
   * Follows the app's copy of this chat's draft while a window shows it: a text another window or browser saved, sent or
   * cleared becomes this draft's while nothing of this window's own waits to be written (what is typed here wins, as its
   * write would), and `listener` hears the text held before and the new one, so the box takes it only while it still
   * shows the old one. Call it once `load` has answered; a new chat follows once `keepFor` gives it an id. Returns the
   * stop.
   */
  follow(listener: (before: string, next: string) => void): () => void {
    this.#follower = listener;
    this.#followScope();
    return () => {
      if (this.#follower !== listener) return;
      this.#follower = null;
      this.#stopFollowing?.();
      this.#stopFollowing = null;
    };
  }

  /** Writes the app's copy now and stops following it; the chat is being closed. */
  dispose(): void {
    this.#gone = true;
    this.#follower = null;
    this.#stopFollowing?.();
    this.#stopFollowing = null;
    this.#writesAsItGoes();
  }

  /** Writes what waits now, and the next draft of the same box waits for it: also what its box had for it as it went. */
  #writesAsItGoes(): void {
    clearTimeout(this.#timer);
    if (this.#timer !== undefined) void this.#flush();
    const going = this.#writes;
    if (going === null || this.#scope === null) return;
    const key = scopeKey(this.#scope);
    const leaving = LEAVING.get(this.#client) ?? new Map<string, Promise<void>>();
    LEAVING.set(this.#client, leaving);
    leaving.set(key, going);
    void going.finally(() => {
      if (leaving.get(key) === going) leaving.delete(key);
    });
  }

  async #afterBefore(): Promise<void> {
    if (this.#before === undefined) return;
    await this.#before;
    this.#before = undefined;
  }

  #followScope(): void {
    this.#stopFollowing?.();
    this.#stopFollowing = null;
    const scope = this.#scope;
    if (this.#follower === null || scope === null) return;
    const started = this.#client.subscribe(DraftStore, "changed", { scope: scopeKey(scope) });
    const stopChanges = follow(started, (changed) => this.#theirs(changed));
    const readAgain = async (): Promise<void> => {
      const changes = this.#changes;
      const { draft } = await this.#port().get({ scope });
      // What was typed meanwhile is newer than what this read found.
      if (changes === this.#changes) this.#theirs({ scope, draft });
    };
    // A change made between `load`'s read and the subscription's start is read once more, and so is one made while the
    // link was down: a stream that had brought nothing yet, or a server started anew, does not tell of it.
    void started.then(readAgain).catch(() => undefined);
    const stopOutages = afterOutage(this.#client, () => void readAgain().catch(() => undefined));
    this.#stopFollowing = () => {
      stopChanges();
      stopOutages();
    };
  }

  /** The app's copy as another writer left it; see `follow`. */
  #theirs(changed: DraftChanged): void {
    const scope = this.#scope;
    if (this.#follower === null || scope === null) return;
    if (scopeKey(changed.scope) !== scopeKey(scope)) return;
    const revision = changed.draft?.revision ?? null;
    // This window's own write, or a text it holds already.
    if (revision === this.#revision) return;
    // The app's copy has what waits here already, from another device that put the same words back: written once more, they
    // came back after they were sent from there.
    if (!this.#writing && this.#pending !== null && changed.draft?.text === this.#pending) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
      this.#pending = null;
      this.#puts = null;
      this.#revision = revision;
      this.#unsentHere = false;
      this.#markSent(changed.draft.text);
      return;
    }
    // Something typed here waits to be written, or is being written: it wins, as its write will.
    if (this.#pending !== null || this.#writing || this.#timer !== undefined) {
      this.#unheard = changed;
      return;
    }
    const before = this.#text ?? "";
    const next = changed.draft?.text ?? "";
    this.#revision = revision;
    this.#text = next;
    this.#keepHere(next, false);
    if (next !== before) this.#follower(this.#shown(before), this.#shown(next));
  }

  #port() {
    return this.#client.port(DraftStore);
  }

  /**
   * This device's copy, under each key the draft has. An emptied new chat has none: nothing else would ever clear it, and
   * no copy of the app's has to hear of it.
   */
  #keepHere(text: string, unsent: boolean): void {
    const over = unsent ? this.#revision : undefined;
    const kept = encodeKept(over === undefined ? { text, unsent } : { text, unsent, over });
    for (const key of this.#keys) {
      const nothing = text === "" && this.#isNew && key === this.#loadKey;
      void (nothing ? deviceKeeper().del(key) : deviceKeeper().set(key, kept)).catch(
        () => undefined,
      );
    }
  }

  /**
   * The app's copy has `text` now: each copy here that still holds it is marked written. A copy gone meanwhile (a new
   * chat's pane closed, `forgetNewChatDraft`) stays gone, and one typed on since keeps its `unsent`. Reading it takes a
   * moment: what was typed, sent or let go in it (`leaveNewChatKey`) stands, or a message just sent came back in the box
   * of the next new chat. In one step, as another draft of the same box may let go of it at that moment (`changeKept`):
   * an answer that had gone into its thread as a message stood in the thread's reply box as well.
   *
   * Not under a new chat's name: the phone's next new chat has the words from there, and the app's copy of that one never
   * had them. Marked written, they gave way to its empty copy once the app was started again.
   */
  #markSent(text: string): void {
    const keys = this.#isNew ? this.#keys.filter((key) => key !== this.#loadKey) : this.#keys;
    for (const key of keys)
      void deviceKeeper()
        .update(key, (raw) => {
          const kept = decodeKept(raw);
          if (this.#text !== text || !this.#keys.includes(key)) return raw;
          return kept?.unsent === true && kept.text === text
            ? encodeKept({ text, unsent: false })
            : raw;
        })
        .catch(() => undefined);
  }

  #queue(text: string): void {
    this.#pending = text;
    clearTimeout(this.#timer);
    // Sent or cleared: nothing more is typed to it, and with a page that goes just then the app's copy kept the text.
    this.#timer = setTimeout(() => void this.#flush(), text === "" ? 0 : SERVER_DELAY_MS);
  }

  #flush(): Promise<void> {
    this.#timer = undefined;
    // One write at a time: a second one sent before the first's answer carried the revision before it and always lost
    // the race ("the draft changed in another window"), costing a read and a write more on every slow link. What is typed
    // meanwhile waits in `#pending` and goes when the write under way has answered.
    this.#writes ??= this.#writeOut().finally(() => {
      this.#writes = null;
    });
    return this.#writes;
  }

  /**
   * One that was let go of tries on while this device's copy is still what it holds: shown again since, the box has a
   * draft of its own, and what was sent from that came back in it as the older words got through.
   */
  async #writeAgain(): Promise<void> {
    if (this.#gone) {
      const here = await this.#here(this.#keys.at(-1));
      if (here?.unsent !== true || here.text !== this.#pending) return;
    }
    await this.#flush();
  }

  async #writeOut(): Promise<void> {
    let text = this.#pending;
    const scope = this.#scope;
    // A new chat without an id has no app copy to write; `keepFor` queues its text again once it has one.
    if (text === null || scope === null) return;
    this.#pending = null;
    this.#writing = true;
    let written = false;
    /** False: there was nothing to clear. */
    let wrote = true;
    let puts = this.#puts?.length ?? 0;
    try {
      if (this.#before !== undefined) {
        await this.#afterBefore();
        this.#revision = undefined;
      }
      wrote = await this.#write(scope, text);
      written = true;
    } catch {
      // Another writer moved the app's copy on: take its revision and write once more. Out of reach (a slow or
      // dropped link), the revision stays as it was: taken as "no copy", a clear counted as done left a sent message in
      // the app's copy, and it came back in the box (2026-12-18, on a cross-border link).
      const current = await this.#port()
        .get({ scope })
        .catch(() => undefined);
      const theirs = current?.draft?.text ?? "";
      // The message went as the line did, and by now another device writes in this box: its words are not what was sent.
      const isTheirs =
        text === "" &&
        theirs !== "" &&
        this.#revision !== undefined &&
        current?.draft?.revision !== this.#revision &&
        !this.#tried.includes(theirs);
      // Another device went on from this text, which had got there with its answer lost.
      const wentOn =
        this.#pending === null &&
        theirs !== text &&
        this.#revision !== undefined &&
        current?.draft?.revision !== this.#revision &&
        goesOnFrom(theirs, text);
      if (isTheirs || wentOn) {
        this.#unheard = { scope, draft: current?.draft ?? null };
        written = true;
        wrote = false;
      } else if (current !== undefined) {
        this.#revision = current.draft?.revision ?? null;
        if (this.#puts !== null && theirs !== text) {
          puts = this.#puts.length;
          text = this.#putOn(theirs, this.#puts);
        }
        written = await this.#write(scope, text).then(
          () => true,
          () => false,
        );
      }
      if (!written && text !== "") this.#tried.push(text);
    } finally {
      this.#writing = false;
    }
    if (written) {
      this.#failures = 0;
      this.#tried = [];
      this.#puts = this.#puts?.slice(puts) ?? null;
    } else if (this.#pending === null && this.#failures < RETRIES) {
      // Not written, and nothing typed since: the same text goes again a while later.
      this.#pending = text;
      this.#timer = setTimeout(
        () => void this.#writeAgain(),
        Math.min(RETRY_MS * 2 ** this.#failures, RETRY_MAX_MS),
      );
      this.#failures += 1;
    }
    // Typed (or sent) while the write was under way and its wait is over: written now.
    if (this.#pending !== null && this.#timer === undefined) await this.#writeOut();
    // The app's copy has what was typed here now: from here a newer one written elsewhere wins over this device's.
    if (written && this.#unsentHere && this.#pending === null && this.#text === text) {
      this.#unsentHere = false;
      this.#markSent(text);
    }
    // Cleared here, and there was no text of this one's there: what another writer left there stands in the box.
    const unheard = this.#unheard;
    if (this.#pending !== null || unheard === null) return;
    this.#unheard = null;
    if (!wrote) this.#theirs(unheard);
  }

  /** The box holds what another writer left in the app's copy with `puts` done on it; the answer is that text. */
  #putOn(theirs: string, puts: readonly Change[]): string {
    const before = this.shown;
    const next = this.#on(theirs, puts);
    const text = expandMentions(next, this.links);
    this.#pending = null;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#text = text;
    this.#keepHere(text, true);
    if (next !== before) this.#follower?.(before, next);
    return text;
  }

  /** Answers whether there was anything to write. */
  async #write(scope: DraftScope, text: string): Promise<boolean> {
    if (text === "") {
      if (this.#revision === undefined)
        this.#revision = (await this.#port().get({ scope })).draft?.revision ?? null;
      if (this.#revision === null) return false;
      const cleared = await this.#port().clear({
        scope,
        expectedRevision: this.#revision,
      });
      this.#revision = cleared.revision;
      return true;
    }
    const saved = await this.#port().save({
      scope,
      draft: { text, attachments: [], failedSends: [] },
      expectedRevision: this.#revision ?? null,
    });
    this.#revision = saved.revision;
    return true;
  }
}

/** The words kept on this device for the new chat `paneChat`; empty when there are none. */
export async function newChatText(paneChat: string): Promise<string> {
  const kept = await deviceKeeper()
    .get(newChatKey(paneChat))
    .catch(() => undefined);
  return decodeKept(kept)?.text ?? "";
}

/** The words kept on this device for the new chat `paneChat` go: nobody comes back to its box. */
export function forgetNewChatDraft(paneChat: string): Promise<void> {
  return deviceKeeper()
    .del(newChatKey(paneChat))
    .catch(() => undefined);
}
