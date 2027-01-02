/**
 * Who may use the person's own browser, and whose tab each is. A chat's first call asks the person, on all their devices:
 * for its task, always, or no. What they said holds over a cut line, a closed browser and a restart, and ends with the
 * task, with Stop, or with the chat. An allowed chat may use every tab no other chat is using; a tab is one chat's at a
 * time, and shows a bar with its name while it works there (`bars.ts`). The person may take the browser over from it and
 * give it back. Once the chat has rested for a while, the tabs it opened are closed, but for those that hold something for
 * the person. What a chat reads here are the errors of its calls and the notices that end its waiting, so it goes on by
 * itself.
 */

import {
  type BrowserUse,
  type BrowserUseDoes,
  type BrowserUses,
  ThreadId,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import type { ApproveAnswer, ApproveDialog } from "@omp-app/contracts/chat-host";
import { oneLine } from "../devices/access/words";
import type { Logger } from "../logging";
import type { BarOf, TabBars } from "./bars";
import {
  type Answered,
  type Asked,
  type CdpCall,
  tabOf,
  type Verdict,
  type Wait,
} from "./chat-line";
import type { EdgeTab } from "./edge-relay";
import type { OwnTabs } from "./own-tabs";
import type { KeptTab, KeptUse, UsesBook } from "./uses-book";

const HOUR = 3_600_000;
/** A task's permission ends once the chat rests and did nothing in the browser for this long, and this long after it began. */
const UNUSED_MS = 2 * HOUR;
const TASK_MS = 8 * HOUR;
/** Another chat may take a tab that its own has not touched for this long, unless that one is at work. */
const TAB_FREE_MS = HOUR / 2;
/** A chat that rests this long is finished: the tabs it opened close. One that asks the person something is at work. */
const FINISH_MS = HOUR / 6;
/** How long a "no" keeps the chat from asking again, if the person writes nothing in it. */
const NO_MS = HOUR / 2;
/** A use is written down again no sooner than this after the last time: each call would be a write otherwise. */
const NOTE_MS = 60_000;
const LOOK_MS = 60_000;
/** After a start, how long the questions of before wait for the browser, which they name. */
const ASK_AGAIN_MS = 20_000;
/** A page that a chat's press opened is in the list of tabs by then, at its address. */
const OPENS_MS = 10_000;
/** What a chat says it does is its own text: one short line of it, or it could look like words of the app. */
const reasonOf = (doing: string | null): string | null =>
  oneLine(doing ?? "").slice(0, 200) || null;

export const ASKED =
  "The user was asked to let this chat use their browser and has not answered yet. Their answer comes into this chat as a notice. Do not try again until then: go on with what does not need the browser, or end your turn.";
const NO =
  "The user did not let this chat use their browser. Do not ask for it again unless they say so: work without it, or ask them what to do.";
const STOPPED =
  "The user stopped this chat's use of their browser. Do not use it or ask for it again unless they say so.";
const TAKEN_OVER =
  "The user has taken over the browser and works in it now. A notice comes into this chat once they give it back. Do not try again until then: go on with what does not need the browser, or end your turn.";
const GIVEN_BACK =
  "The user gave the browser back. Look at the page again before you go on: they may have changed it.";
const BUSY_PAGE =
  "The page does not answer: it is busy, or shows a dialog that waits for an answer. Look at the tab before you go on.";
const OVER =
  "The permission to use the user's browser has ended: it lasts eight hours at most. If you still need the browser, use it again. The user is then asked again.";
const NO_CHAT = `The user's browser is there for the chats of ${brand.name} only, each after the user allowed it.`;
const takenBy = (title: string) =>
  `Another chat of the user, “${title}”, works in this tab. Leave the tab alone and open one of your own: browser.open with a url.`;

const TYPED =
  "Something was typed in this tab and not sent. Leave it open, or ask the user to close it themselves.";

/** Whether a call enters something into the page; omp fills a field by its own script, which tells the page of it. */
const enters = ({ method, params }: CdpCall): boolean =>
  method === "Input.insertText" ||
  method === "DOM.setFileInputFiles" ||
  (method === "Input.dispatchKeyEvent" && Boolean(params?.text)) ||
  (method === "Runtime.callFunctionOn" &&
    String(params?.functionDeclaration).includes("dispatchEvent("));
const isStopped = ({ answer }: KeptUse): boolean => answer === "stopped" || answer === "halted";
/** The person's answers from a page of the app, as the question in the chat has them. */
const ANSWERS = { allow: "once", always: "session", deny: "deny" } as const;
/** The calls that close a tab. */
const CLOSES: ReadonlySet<string> = new Set(["Target.closeTarget", "Page.close"]);
/** The calls by which a chat puts a tab before the person. */
const FRONTS: ReadonlySet<string> = new Set(["Page.bringToFront", "Target.activateTarget"]);

export interface ChatsInBrowserOptions {
  readonly book: UsesBook;
  /** The bars in the tabs. */
  readonly bars: Pick<
    TabBars,
    "at" | "lets" | "show" | "resume" | "asked" | "pause" | "end" | "says"
  >;
  readonly tabs: Pick<OwnTabs, "close" | "filled" | "films">;
  /** The person's browser as they know it: what it is called and where it is ("Edge on laptop"); null while it is away. */
  readonly where: () => string | null;
  /** The computer of the browser while it says that it stays awake (`needsComputer`). */
  readonly awake: () => string | null;
  /** Whether a chat is at work now. */
  readonly busy: (chat: ThreadId) => boolean;
  /** What a chat does now, in its own words. */
  readonly doing: (chat: ThreadId) => string | null;
  readonly titleOf: (chat: ThreadId) => Promise<string>;
  /** Puts a question to the person in the chat; undefined while the chat runs nowhere. Its answer is null once it is gone. */
  readonly ask: (
    chat: ThreadId,
    dialog: ApproveDialog,
  ) => { readonly answer: Promise<ApproveAnswer | null>; withdraw(): void } | undefined;
  /** Puts a notice into the chat; it begins a turn. */
  readonly tell: (chat: ThreadId, text: string) => void;
  /** What calls wait for has changed. */
  readonly changed: () => void;
  /** Ends what the chats have of the browser under these addresses of the door; calls under way read why. */
  readonly unlink: (chats: readonly string[], why: string) => void;
  /** Programs without a chat's address are a chat's of the version before, which runs on over an update. */
  readonly olderChats?: () => boolean;
  readonly now?: () => number;
  readonly logger?: Logger;
}

export class ChatsInBrowser {
  readonly #options: ChatsInBrowserOptions;
  readonly #now: () => number;
  /** The questions put to the person now: how to take each back. */
  readonly #asking = new Map<ThreadId, () => void>();
  /** The chats' names, for the words another chat reads. */
  readonly #titles = new Map<ThreadId, string>();
  readonly #timer: ReturnType<typeof setInterval>;
  /** When each chat's turn ended, since the server started. */
  readonly #restedAt = new Map<ThreadId, number>();
  /** The browser was there at the last look, with these tabs. */
  #there = false;
  #open: ReadonlyMap<string | null, EdgeTab> = new Map();
  readonly #listeners = new Set<() => void>();
  /** The tabs looked into for a chat that closes them, and what their pages said. */
  readonly #typed = new Map<string, boolean | undefined>();
  /** What chats left behind while the browser was away: to be closed once it is back. */
  #left: KeptTab[] = [];
  /** The chat that each program went on with, by the one it had before. */
  readonly #goesAs = new Map<ThreadId, ThreadId>();
  /** The pages that chats' presses opened in new tabs, and the tabs there were before. */
  #opening: {
    readonly chat: ThreadId;
    readonly url: string;
    readonly before: ReadonlyMap<string | null, EdgeTab>;
    readonly at: number;
  }[] = [];
  /** The chats that had tabs when the server before stopped, and did nothing there since. */
  readonly #resuming = new Set<ThreadId>();
  #askAgain: ReturnType<typeof setTimeout> | undefined;

  constructor(options: ChatsInBrowserOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#timer = setInterval(() => void this.look(), LOOK_MS);
    this.#timer.unref();
  }

  /** Puts to the person again what they were asked when the server before stopped: those chats still wait for it. */
  start(): void {
    for (const { chat, answer, tabs } of this.#options.book.list()) {
      void this.#name(chat);
      if ((answer === "task" || answer === "always") && tabs.length > 0) this.#resuming.add(chat);
    }
    this.#askAgain = setTimeout(() => this.#askOpen(), ASK_AGAIN_MS);
    this.#askAgain.unref();
  }

  #askOpen(): void {
    for (const { chat, answer } of this.#options.book.list()) if (answer === null) this.#ask(chat);
  }

  /** Calls `listener` when what `list` says may have changed. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** A bar says something else, or a turn began: `list` does too. */
  readonly listed = (): void => {
    for (const listener of this.#listeners) listener();
  };

  /** The chats the person allowed their browser, or is asked to, for the person. */
  list(): BrowserUses {
    const uses = this.#options.book.list().flatMap((use): BrowserUse[] => {
      if (use.answer === "no" || use.answer === "stopped") return [];
      const asked = use.answer === null;
      const tabs = use.tabs.flatMap(({ id }) => this.#open.get(id) ?? []);
      const last = use.tabs.at(-1);
      const at = last && this.#open.get(last.id);
      const busy = this.#options.busy(use.chat);
      const works = busy || use.paused;
      return [
        {
          chat: use.chat,
          title: this.#titleOf(use.chat),
          state: asked
            ? "asked"
            : use.answer === "halted"
              ? "stopped"
              : use.paused
                ? "paused"
                : busy
                  ? "works"
                  : use.finished === null
                    ? "rests"
                    : "finished",
          always: use.answer === "always" || use.answer === "halted",
          at: at?.id ?? null,
          doing: asked ? use.reason : works && last ? this.#options.bars.says(last.id) : null,
          tabs: tabs.map(({ id, url, title }) => ({ id, url, title })),
          finished: use.finished,
        },
      ];
    });
    return { where: this.#options.where(), awake: this.#options.awake(), uses };
  }

  /** Whether a chat is at work in the browser, or left tabs there that close soon: its computer must not fall asleep. */
  needsComputer(): boolean {
    return this.#options.book.list().some((use) => {
      const last = use.tabs.at(-1);
      if (last === undefined || use.paused || use.finished !== null || isStopped(use)) return false;
      if (use.answer === null) return false;
      // One that asks the person something in its turn, or hangs, does not keep it awake all night.
      if (this.#options.busy(use.chat))
        return this.#options.bars.says(last.id) !== null && this.#now() - use.usedAt < TAB_FREE_MS;
      return use.tabs.some(({ opened }) => opened);
    });
  }

  /** What the person decides about a chat on a page of the app; nothing where it is settled already. */
  does(chat: ThreadId, does: BrowserUseDoes): void {
    if (does === "allow" || does === "always" || does === "deny") {
      if (this.#options.book.get(chat)?.answer === null) this.#ask(chat);
      const withdraw = this.#asking.get(chat);
      if (withdraw === undefined) return;
      this.#answered(chat, withdraw, ANSWERS[does]);
      withdraw();
    } else if (does === "close") this.#closeKept(chat);
    else this[does](chat);
  }

  #closeKept(chat: ThreadId): void {
    const use = this.#options.book.get(chat);
    if (use === undefined || this.#options.busy(chat)) return;
    this.#put({ ...use, tabs: [], finished: null });
    for (const { id, opened } of use.tabs)
      if (opened) void this.#options.tabs.close(id).catch(() => undefined);
  }

  /** Whether a call may go on, as far as the person and the other chats decide it. */
  judge(chat: string | null, { call, tab, connects }: Asked): Verdict {
    if (chat === null) return this.#judgeOlder(tab);
    const id = this.#chatAt(chat);
    if (id === undefined) return { no: NO_CHAT };
    const use = this.#options.book.get(id);
    if (use !== undefined && isStopped(use)) {
      // Now it knows, and would read of a tab that closed by itself otherwise.
      this.#clear(use);
      return { no: STOPPED };
    }
    if (use?.answer === "no" && this.#now() - use.since < NO_MS) return { no: NO };
    if ((use?.answer !== "task" && use?.answer !== "always") || this.#isOver(use)) {
      this.#ask(id);
      return { wait: ASKED, for: "answer" };
    }
    // What the person pressed while the line was cut comes before whatever the chat does next.
    if (!this.#heardPresses(use)) return { wait: BUSY_PAGE, for: "tab" };
    if (connects) return "go";
    if (use.paused) return { wait: TAKEN_OVER, for: "tab" };
    if (tab === null) return "go";
    const other = this.#holder(tab, id);
    if (other !== undefined) return { no: takenBy(this.#titleOf(other.chat)) };
    // The chat may tidy up for the person, but not throw away what they wrote.
    if (CLOSES.has(call.method) && !use.tabs.some(({ id, opened }) => id === tab && opened)) {
      const typed = this.#typedIn(tab);
      if (typed === undefined) return { wait: BUSY_PAGE, for: "tab" };
      if (typed) return { no: TYPED };
    }
    return this.#options.bars.lets(tab, call) ? "go" : { wait: BUSY_PAGE, for: "tab" };
  }

  /** Whether the chat's bars have said what was pressed in them while nobody heard it. */
  #heardPresses(use: KeptUse): boolean {
    if (this.#options.busy(use.chat) && this.#resuming.delete(use.chat))
      for (const { id } of use.tabs) this.#options.bars.resume(id, this.#barOf(use));
    return this.#options.bars.asked(use.chat);
  }

  /** Whether a tab holds something typed and not sent; undefined until its page has said so, and then asked anew. */
  #typedIn(tab: string): boolean | undefined {
    if (!this.#typed.has(tab)) {
      this.#typed.set(tab, undefined);
      void this.#options.tabs.filled(tab).then((typed) => {
        this.#typed.set(tab, typed);
        this.#options.changed();
        this.#typed.delete(tab);
      });
    }
    return this.#typed.get(tab);
  }

  /** Whether a chat hears what happens in the browser: not while the person has it, or once it may not use it. */
  hears(chat: string | null): boolean {
    if (chat === null) return true;
    const id = this.#chatAt(chat);
    const use = id && this.#options.book.get(id);
    return use !== undefined && !use.paused && !isStopped(use) && use.answer !== "no";
  }

  /** Whether the chat at this address is at work. */
  works(chat: string | null): boolean {
    const id = this.#chatAt(chat);
    return id !== undefined && this.#options.busy(id);
  }

  /** A chat of the version before, known by no address, asks nobody; the tabs of the others are theirs all the same. */
  #judgeOlder(tab: string | null): Verdict {
    if (!this.#options.olderChats?.()) return { no: NO_CHAT };
    const holder = tab === null ? undefined : this.#holder(tab, null);
    if (holder === undefined) return "go";
    this.#options.logger?.info("browser_uses.older_refused", { chat: holder.chat });
    return { no: takenBy(this.#titleOf(holder.chat)) };
  }

  /** A call goes on to the browser: its tab is the chat's now, shows its bar, and the task goes on. */
  used(chat: string | null, asked: Asked): Answered | undefined {
    const { call, tab, connects } = asked;
    const id = connects ? undefined : this.#chatAt(chat);
    const use = id && this.#options.book.get(id);
    if (use === undefined) return undefined;
    this.#touch(use, asked);
    if (this.#restedAt.delete(use.chat)) this.listed();
    const closes = CLOSES.has(call.method);
    if (call.method === "Target.createTarget")
      return (read) => {
        const opened = tabOf(read().result?.targetId);
        if (opened !== null) this.opened(use.chat, opened);
      };
    if (tab === null) return undefined;
    if (call.method === "Page.startScreencast") this.#options.tabs.films(tab, true);
    if (call.method === "Page.stopScreencast") this.#options.tabs.films(tab, false);
    if (closes) this.#options.bars.end(use.chat, tab);
    // What omp does between the chat's turns is not the chat at work.
    else if (this.#options.busy(use.chat))
      return this.#options.bars.at(tab, this.#barOf(use), call);
    return undefined;
  }

  /** A call gave up waiting: the chat was told why, and is told once that is over. */
  gaveUp(chat: string | null, wait: Wait): void {
    const id = this.#chatAt(chat);
    const use = id && this.#options.book.get(id);
    // The next look that finds the browser tells the chat, also when no look saw it gone.
    if (wait.for === "browser") this.#there = false;
    if (use === undefined) return;
    this.#put({ ...use, waits: wait.for });
    // A chat that had the browser before hears nothing of it while the person decides anew.
    if (wait.for === "answer") this.#unlink(use.chat, ASKED);
  }

  /** The chat opened this tab. */
  opened(chat: ThreadId, tab: string): void {
    const use = this.#options.book.get(chat);
    if (use === undefined) return;
    const held = use.tabs.find(({ id }) => id === tab);
    const made: KeptTab = {
      kept: false,
      entered: null,
      ...held,
      id: tab,
      opened: true,
      at: this.#now(),
    };
    this.#put({ ...use, tabs: [...use.tabs.filter((each) => each !== held), made] });
  }

  /** A press of the chat opened a page in a new tab: that one is the chat's once the browser lists it. */
  opensPage(chat: ThreadId, url: string): void {
    this.#opening.push({ chat, url, before: this.#open, at: this.#now() });
  }

  /** The person did something in a tab: it is theirs now when its chat is finished. */
  usedByPerson(tab: string): void {
    this.#change(tab, { kept: true });
  }

  /** Another page is in a tab: what the chat entered went with the one before. */
  navigated(tab: string): void {
    this.#change(tab, { entered: null });
  }

  /** Whether a tab is in use by a chat other than this one: it is not in this one's list. */
  isOthers(tab: string, chat: string | null): boolean {
    return this.#holder(tab, this.#chatAt(chat) ?? null) !== undefined;
  }

  /** Whether the chat may look at the list of tabs; asks the person if it may not yet. */
  mayLook(chat: string | null): string | null {
    const verdict = this.judge(chat, {
      call: { method: "Target.getTargets" },
      tab: null,
      framed: false,
      connects: true,
      waited: false,
    });
    if (verdict === "go") return null;
    if ("no" in verdict) return verdict.no;
    this.gaveUp(chat, verdict);
    return verdict.wait;
  }

  /** The person takes the browser over from the chat: what it calls there waits until they give it back. */
  take(chat: ThreadId): void {
    const use = this.#options.book.get(chat);
    if (use === undefined || use.paused) return;
    // One that still asks, or was stopped, has nothing to take over.
    if (use.answer !== "task" && use.answer !== "always") return;
    this.#put({ ...use, paused: true });
    this.#options.bars.pause(chat, true);
  }

  give(chat: ThreadId): void {
    const use = this.#options.book.get(chat);
    if (!use?.paused) return;
    const told = use.waits === "tab";
    this.#put({ ...use, paused: false, waits: told ? null : use.waits });
    this.#options.bars.pause(chat, false);
    this.#options.changed();
    if (told) this.#options.tell(chat, GIVEN_BACK);
    else if (!this.#options.busy(chat)) this.#options.bars.end(chat);
  }

  /** The person stops what a chat does in the browser. One that is always allowed may go on once they write in it. */
  stop(chat: ThreadId): void {
    const answer = this.#options.book.get(chat)?.answer;
    // A bar says it again until it knows that it was heard.
    if (answer === "halted" || answer === "stopped") return;
    this.#stop(chat, answer === "always" ? "halted" : "stopped");
  }

  /** The person takes a chat's permission back. */
  end(chat: ThreadId): void {
    this.#stop(chat, "stopped");
  }

  #stop(chat: ThreadId, answer: "stopped" | "halted"): void {
    const use = this.#options.book.get(chat);
    if (use === undefined) return;
    this.#withdraw(chat);
    this.#put({
      ...use,
      answer,
      since: this.#now(),
      paused: false,
      waits: null,
      finished: null,
    });
    this.#options.bars.end(chat);
    if (!this.#options.busy(chat)) this.#clear(use);
    this.#options.logger?.info("browser_uses.stopped", { chat, answer });
    // Its calls that wait read why first.
    this.#options.changed();
    this.#unlink(chat, STOPPED);
  }

  /** The person wrote in the chat: after a "no" or a Stop it may ask again, or go on if it is always allowed. */
  heard(chat: ThreadId): void {
    const use = this.#options.book.get(chat);
    if (use === undefined) return;
    if (isStopped(use)) this.#clear(use);
    if (use.answer === "halted") this.#put({ ...use, answer: "always", tabs: [] });
    else if (use.answer === "no" || use.answer === "stopped") this.#remove(chat);
  }

  /** The chat's turn ended. */
  rested(chat: ThreadId): void {
    const use = this.#options.book.get(chat);
    if (use === undefined) return;
    this.#restedAt.set(chat, this.#now());
    this.listed();
    if (!use.paused) this.#options.bars.end(chat);
    if (isStopped(use)) this.#clear(use);
    // A turn that was stopped while the person was asked: nothing waits for the answer.
    if (use.answer === null && use.waits === null) {
      this.#withdraw(chat);
      this.#remove(chat);
      void this.#leave(use.tabs);
    } else if (use.waits === "browser" && this.#there) this.#tellBack(use);
  }

  /** A chat has another id now, and its permission goes with it. What the person said of that id already stays. */
  moved(from: ThreadId, to: ThreadId): void {
    this.#goOnAs(from, to);
    const use = this.#options.book.get(from);
    if (use === undefined) return;
    if (this.#options.book.get(to) !== undefined) {
      this.left(from, to);
      return;
    }
    this.#withdraw(from);
    this.#options.bars.end(from);
    this.#options.book.remove(from);
    this.#put({ ...use, chat: to });
    if (use.answer === null) this.#ask(to);
  }

  /** A chat's program goes on with another chat, which has a permission of its own to ask for. */
  left(from: ThreadId, to: ThreadId): void {
    this.#goOnAs(from, to);
    this.#options.unlink([from], NO_CHAT);
    this.rested(from);
    const use = this.#options.book.get(from);
    if (use?.answer !== null) return;
    this.#withdraw(from);
    this.#remove(from);
    void this.#leave(use.tabs);
  }

  /** Ends the chat's connections to the browser, also those it has under the address of a chat before it. */
  #unlink(chat: ThreadId, why: string): void {
    const before = [...this.#goesAs.keys()].filter((from) => this.#chatAt(from) === chat);
    this.#options.unlink([chat, ...before], why);
  }

  #goOnAs(from: ThreadId, to: ThreadId): void {
    this.#goesAs.delete(to);
    this.#goesAs.set(from, to);
  }

  /**
   * The chat that calls from an address of the door. A program that went on with another chat keeps the connections it
   * has, under the address of the one before; that one may be at work again in a program of its own.
   */
  #chatAt(address: string | null): ThreadId | undefined {
    let chat = ThreadId.safeParse(address).data;
    for (;;) {
      if (chat === undefined || this.#options.busy(chat)) return chat;
      const next = this.#goesAs.get(chat);
      if (next === undefined) return chat;
      chat = next;
    }
  }

  forgotten(chat: ThreadId): void {
    const tabs = this.#options.book.get(chat)?.tabs ?? [];
    this.#withdraw(chat);
    this.#options.bars.end(chat);
    this.#remove(chat);
    this.#options.changed();
    this.#unlink(chat, STOPPED);
    void this.#leave(tabs);
  }

  /** The browser's tabs as they are now; null while it is away. */
  seen(tabs: readonly EdgeTab[] | null): void {
    this.#open = new Map(tabs?.map((tab) => [tabOf(tab.id), tab]));
    this.#opening = this.#opening.filter(({ chat, url, before, at }) => {
      const [id] =
        [...this.#open].find(([each, tab]) => tab.url === url && !before.has(each)) ?? [];
      if (id) this.opened(chat, id);
      return !id && this.#now() - at < OPENS_MS;
    });
    // Whoever looks at a tab of a chat that rests, it is the person.
    for (const { chat, tabs: held } of this.#options.book.list())
      if (!this.#options.busy(chat))
        for (const { id } of held) if (this.#open.get(id)?.active) this.usedByPerson(id);
    this.linked(tabs !== null);
    if (this.#canClose()) void this.#leave(this.#left.splice(0));
    this.listed();
  }

  /** The browser came or went. */
  linked(there: boolean): void {
    if (there === this.#there) return;
    this.#there = there;
    if (!there) return;
    this.#askOpen();
    for (const use of this.#options.book.list()) {
      if (use.waits === "browser" && !this.#options.busy(use.chat)) this.#tellBack(use);
      // Only the bar in the page gives the browser back there.
      if (use.paused)
        for (const { id } of use.tabs.slice(-1)) this.#options.bars.show(id, this.#barOf(use));
    }
  }

  /** What time ends: a task that is over, and before that what a chat at rest left open. */
  async look(): Promise<void> {
    const now = this.#now();
    this.#heedClock(now);
    for (const use of this.#options.book.list()) {
      const { chat, answer, since, usedAt } = use;
      if ((answer !== "task" && answer !== "always") || this.#options.busy(chat)) continue;
      const quiet = now - Math.max(usedAt, this.#restedAt.get(chat) ?? 0);
      if (this.#canClose() && use.finished === null && !use.paused && quiet > FINISH_MS)
        if (use.tabs.length > 0) await this.#finish(use);
      // A chat that waits for the browser, or for the person to give it back, would use it.
      const held = use.paused || use.waits === "browser";
      const unused = !held && now - Math.max(usedAt, since) > UNUSED_MS;
      if (answer === "always") {
        // What was kept for the person is theirs, and no news any more.
        if (unused && use.finished !== null) this.#put({ ...use, tabs: [], finished: null });
        continue;
      }
      if (!unused && !this.#isOver(use)) continue;
      this.#options.logger?.info("browser_uses.over", { chat });
      this.#options.bars.end(chat);
      this.#remove(chat);
      this.#unlink(chat, OVER);
      // It was told to wait for a notice.
      if (held && use.waits !== null) this.#options.tell(chat, OVER);
    }
  }

  /** Whether a task had its eight hours, at work or not. */
  #isOver({ answer, since }: KeptUse): boolean {
    return answer === "task" && this.#now() - since > TASK_MS;
  }

  /** What lies ahead of a clock that was set back counts as now: a permission would last the longer for it. */
  #heedClock(now: number): void {
    for (const [chat, at] of this.#restedAt) if (at > now) this.#restedAt.set(chat, now);
    for (const use of this.#options.book.list())
      if (Math.max(use.since, use.usedAt, ...use.tabs.map(({ at }) => at)) > now)
        this.#put({
          ...use,
          since: Math.min(use.since, now),
          usedAt: Math.min(use.usedAt, now),
          tabs: use.tabs.map((tab) => ({ ...tab, at: Math.min(tab.at, now) })),
        });
  }

  /** Stops with the server: what is asked stays asked, and is put to the person again by the next one. */
  close(): void {
    clearInterval(this.#timer);
    clearTimeout(this.#askAgain);
    this.#asking.clear();
  }

  #holder(tab: string, chat: ThreadId | null): KeptUse | undefined {
    return this.#options.book.list().find((use) => {
      if (use.chat === chat || isStopped(use)) return false;
      const held = use.tabs.find(({ id }) => id === tab);
      if (held === undefined) return false;
      // What the person took over is theirs, however long ago the chat was there.
      if (use.paused) return true;
      return this.#now() - held.at < TAB_FREE_MS || this.#options.busy(use.chat);
    });
  }

  /** Writes down that the chat used the browser, and the tab, unless that was written a moment ago. */
  #touch(use: KeptUse, { call, tab, framed, waited }: Asked): void {
    const now = this.#now();
    const closes = CLOSES.has(call.method);
    const held = tab === null ? undefined : use.tabs.find(({ id }) => id === tab);
    // One that waited may be omp's own after a call that gave up: the chat itself knows of nothing yet.
    const waits = waited ? use.waits : null;
    const entered = enters(call) ? (framed ? "frame" : "page") : (held?.entered ?? null);
    const kept = FRONTS.has(call.method) || (held?.kept ?? false);
    const stale =
      waits !== use.waits ||
      use.finished !== null ||
      now - use.usedAt > NOTE_MS ||
      closes ||
      (tab !== null &&
        (held === undefined ||
          now - held.at > NOTE_MS ||
          kept !== held.kept ||
          // Another tab than the one before: it is in this one now.
          use.tabs.at(-1) !== held ||
          (entered !== held.entered && held.entered !== "frame")));
    if (!stale) return;
    void this.#name(use.chat);
    const others = use.tabs.filter(({ id }) => id !== tab);
    const touched: KeptTab[] =
      tab === null || closes
        ? []
        : [{ id: tab, opened: held?.opened ?? false, at: now, kept, entered }];
    // A tab another chat left is this one's now.
    if (touched.length > 0 && held === undefined)
      for (const other of this.#options.book.list())
        if (other.chat !== use.chat && other.tabs.some(({ id }) => id === tab))
          this.#options.book.put({ ...other, tabs: other.tabs.filter(({ id }) => id !== tab) });
    this.#put({ ...use, waits, usedAt: now, tabs: [...others, ...touched], finished: null });
  }

  #ask(chat: ThreadId): void {
    if (this.#asking.has(chat)) return;
    const { book, where, doing } = this.#options;
    const before = book.get(chat);
    const reason = before?.answer === null ? before.reason : reasonOf(doing(chat));
    const question = this.#options.ask(chat, questionOf(where(), reason));
    if (question === undefined) {
      // No chat there to be answered.
      if (before !== undefined) this.#remove(chat);
      return;
    }
    this.#asking.set(chat, question.withdraw);
    if (before === undefined || before.answer !== null) {
      if (before?.tabs.length) this.#options.bars.end(chat);
      this.#put({
        chat,
        answer: null,
        since: this.#now(),
        usedAt: before?.usedAt ?? 0,
        paused: false,
        waits: null,
        reason,
        // A chat that is asked about again goes on in the tabs it has.
        tabs: before?.tabs ?? [],
        finished: null,
      });
    }
    void this.#name(chat);
    this.#options.logger?.info("browser_uses.asked", { chat });
    void question.answer.then((answer) => this.#answered(chat, question.withdraw, answer));
  }

  #answered(chat: ThreadId, asked: () => void, answer: ApproveAnswer | null): void {
    // Taken back meanwhile, or the server stops.
    if (this.#asking.get(chat) !== asked) return;
    this.#asking.delete(chat);
    const use = this.#options.book.get(chat);
    if (use === undefined) return;
    if (answer === null) {
      // The chat's program ended: what it asked for is over.
      this.#remove(chat);
      void this.#leave(use.tabs);
      return;
    }
    const said = answer === "once" ? "task" : answer === "session" ? "always" : "no";
    const told = use.waits === "answer";
    this.#put({ ...use, answer: said, since: this.#now(), waits: null });
    this.#options.logger?.info("browser_uses.answered", { chat, said });
    if (said === "no") this.#clear(use);
    this.#options.changed();
    if (said === "no") this.#unlink(chat, NO);
    if (told) this.#options.tell(chat, NOTICES[said]);
  }

  #withdraw(chat: ThreadId): void {
    const withdraw = this.#asking.get(chat);
    this.#asking.delete(chat);
    withdraw?.();
  }

  /** The tabs of a chat that was stopped are its own no more: what it opened goes. */
  #clear({ chat, tabs }: KeptUse): void {
    const use = this.#options.book.get(chat);
    if (use === undefined || tabs.length === 0) return;
    this.#put({ ...use, tabs: [] });
    void this.#leave(tabs);
  }

  /** Whether it is known which tabs are open: none at all is a list that did not come. */
  #canClose(): boolean {
    return this.#there && this.#open.size > 0;
  }

  /** Closes what a chat at rest left open, and says so in the list. */
  async #finish(use: KeptUse): Promise<void> {
    const { closed, kept } = await this.#leave(use.tabs, () => this.#options.busy(use.chat));
    const now = this.#options.book.get(use.chat);
    // It went on meanwhile.
    if (now === undefined || now.usedAt !== use.usedAt) return;
    this.#options.logger?.info("browser_uses.finished", { chat: use.chat, closed });
    this.#put({ ...now, tabs: kept, finished: { at: this.#now(), closed } });
  }

  /**
   * Closes the tabs a chat opened, but for those that hold something for the person: one they used or look at, one the
   * chat put before them, and one with a form that was filled in and not sent.
   */
  async #leave(
    tabs: readonly KeptTab[],
    goesOn = () => false,
  ): Promise<{ closed: number; kept: KeptTab[] }> {
    const kept: KeptTab[] = [];
    let closed = 0;
    if (!this.#canClose()) {
      this.#left.push(...tabs.filter(({ opened }) => opened));
      return { closed, kept };
    }
    for (const tab of tabs) {
      const open = this.#open.get(tab.id);
      if (!tab.opened || open === undefined) continue;
      const stays =
        goesOn() ||
        tab.kept ||
        open.active ||
        tab.entered === "frame" ||
        (tab.entered === "page" && (await this.#options.tabs.filled(tab.id)));
      const gone =
        !stays &&
        (await this.#options.tabs.close(tab.id).then(
          () => true,
          () => false,
        ));
      if (gone) closed += 1;
      else kept.push(tab);
    }
    return { closed, kept };
  }

  /** Something is known of a tab that a chat has. */
  #change(tab: string, known: Partial<KeptTab>): void {
    for (const use of this.#options.book.list()) {
      const held = use.tabs.find(({ id }) => id === tab);
      if (held === undefined) continue;
      const changed = { ...held, ...known };
      if (changed.kept === held.kept && changed.entered === held.entered) continue;
      this.#put({ ...use, tabs: use.tabs.map((each) => (each === held ? changed : each)) });
    }
  }

  #put(use: KeptUse): void {
    this.#options.book.put(use);
    this.listed();
  }

  #remove(chat: ThreadId): void {
    this.#options.book.remove(chat);
    this.listed();
  }

  #tellBack(use: KeptUse): void {
    this.#put({ ...use, waits: null });
    this.#options.tell(
      use.chat,
      `The user's browser is connected to ${brand.name} again. Go on with what you wanted to do there. The tabs of before are still yours.`,
    );
  }

  #barOf({ chat, paused }: KeptUse): BarOf {
    return { chat, title: this.#titleOf(chat), paused };
  }

  #titleOf(chat: ThreadId): string {
    return this.#titles.get(chat) ?? "A chat";
  }

  async #name(chat: ThreadId): Promise<void> {
    this.#titles.set(chat, await this.#options.titleOf(chat));
  }
}

const NOTICES = {
  task: "The user lets this chat use their browser for this task. Go on with what you wanted to do there.",
  always:
    "The user lets this chat use their browser from now on. Go on with what you wanted to do there.",
  no: NO,
} as const;

/** The question, as the chat and every device show it. */
function questionOf(where: string | null, reason: string | null): ApproveDialog {
  const why = reason === null ? "" : ` Reason: ${/[.!?…]$/.test(reason) ? reason : `${reason}.`}`;
  const lines = [
    "This chat requests access to your browser",
    where === null
      ? `Your browser is not connected now. The chat continues when you open it.${why}`
      : `${where}.${why}`,
    "It can use every open tab that no other chat uses, with your sign-ins. Allow is for this task, 8 hours at most.",
  ];
  const text = lines.join("\n");
  return { prompt: { full: text, compact: text, session: "Always allow this chat" }, access: true };
}
