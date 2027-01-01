/**
 * Who may use the person's own browser, and whose tab each is. A chat's first call asks the person, on all their devices:
 * for its task, always, or no. What they said holds over a cut line, a closed browser and a restart, and ends with the
 * task, with Stop, or with the chat. An allowed chat may use every tab no other chat is using; a tab is one chat's at a
 * time. What a chat reads here are the errors of its calls and the notices that end its waiting, so it goes on by itself.
 */

import { ThreadId } from "@omp-app/contracts";
import type { ApproveAnswer, ApproveDialog } from "@omp-app/contracts/chat-host";
import type { Logger } from "../logging";
import type { Asked, Verdict, Wait } from "./chat-line";
import type { KeptTab, KeptUse, UsesBook } from "./uses-book";

const HOUR = 3_600_000;
/** A task's permission ends once the chat rests and did nothing in the browser for this long, and this long after it began. */
const UNUSED_MS = 2 * HOUR;
const TASK_MS = 8 * HOUR;
/** Another chat may take a tab that its own has not touched for this long, unless that one is at work. */
const TAB_FREE_MS = HOUR / 2;
/** How long a "no" keeps the chat from asking again, if the person writes nothing in it. */
const NO_MS = HOUR / 2;
/** A use is written down again no sooner than this after the last time: each call would be a write otherwise. */
const NOTE_MS = 60_000;
const LOOK_MS = 60_000;

export const ASKED =
  "The user was asked to let this chat use their browser and has not answered yet. Their answer comes into this chat as a notice. Do not try again until then: go on with what does not need the browser, or end your turn.";
const NO =
  "The user did not let this chat use their browser. Do not ask for it again unless they say so: work without it, or ask them what to do.";
const STOPPED =
  "The user stopped this chat's use of their browser. Do not use it or ask for it again unless they say so.";
const NO_CHAT =
  "The user's browser is there for the chats of the omp app only, each after the user allowed it.";
const takenBy = (title: string) =>
  `Another chat of the user, “${title}”, works in this tab. Leave the tab alone and open one of your own: browser.open with a url.`;

/** The person's browser, for the question: what it is called and where it is ("Edge on laptop"); null while it is away. */
export type Where = () => string | null;

export interface BrowserUsesOptions {
  readonly book: UsesBook;
  readonly where: Where;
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
  /** Programs without a chat's address are a chat's of the version before, which runs on over an update. */
  readonly olderChats?: () => boolean;
  readonly now?: () => number;
  readonly logger?: Logger;
}

export class BrowserUses {
  readonly #options: BrowserUsesOptions;
  readonly #now: () => number;
  /** The questions put to the person now: how to take each back. */
  readonly #asking = new Map<ThreadId, () => void>();
  /** The chats' names, for the words another chat reads. */
  readonly #titles = new Map<ThreadId, string>();
  readonly #timer: ReturnType<typeof setInterval>;
  /** The browser was there at the last look. */
  #there = false;

  constructor(options: BrowserUsesOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#timer = setInterval(() => this.look(), LOOK_MS);
    this.#timer.unref();
  }

  /** Puts to the person again what they were asked when the server before stopped: those chats still wait for it. */
  start(): void {
    for (const { chat, answer } of this.#options.book.list()) {
      void this.#name(chat);
      if (answer === null) this.#ask(chat);
    }
  }

  /** Whether a call may go on, as far as the person and the other chats decide it. */
  judge(chat: string | null, { tab, connects }: Asked): Verdict {
    if (chat === null) return this.#options.olderChats?.() ? "go" : { no: NO_CHAT };
    const id = ThreadId.safeParse(chat).data;
    if (id === undefined) return { no: NO_CHAT };
    const use = this.#options.book.get(id);
    if (use?.answer === "stopped") return { no: STOPPED };
    if (use?.answer === "no" && this.#now() - use.since < NO_MS) return { no: NO };
    if (use?.answer !== "task" && use?.answer !== "always") {
      this.#ask(id);
      return { wait: ASKED, for: "answer" };
    }
    const other = connects || tab === null ? undefined : this.#holder(tab, id);
    return other === undefined
      ? "go"
      : { no: takenBy(this.#titles.get(other.chat) ?? "another chat") };
  }

  /** A call goes on to the browser: its tab is the chat's now, and the task goes on. */
  used(chat: string | null, { call, tab, connects, waited }: Asked): void {
    const use = connects || chat === null ? undefined : this.#options.book.get(chat as ThreadId);
    if (use === undefined) return;
    // One that waited may be omp's own after a call that gave up: the chat itself knows of nothing yet.
    const waits = waited ? use.waits : null;
    this.#touch({ ...use, waits }, tab, call.method === "Target.closeTarget", waits !== use.waits);
  }

  /** A call gave up waiting: the chat was told why, and is told once that is over. */
  gaveUp(chat: string | null, wait: Wait): void {
    const use = chat === null ? undefined : this.#options.book.get(chat as ThreadId);
    // The next look that finds the browser tells the chat, also when no look saw it gone.
    if (wait.for === "browser") this.#there = false;
    if (use !== undefined) this.#options.book.put({ ...use, waits: wait.for });
  }

  /** The chat opened this tab. */
  opened(chat: string | null, tab: string): void {
    const use = chat === null ? undefined : this.#options.book.get(chat as ThreadId);
    if (use === undefined) return;
    const tabs = use.tabs.filter(({ id }) => id !== tab);
    this.#options.book.put({ ...use, tabs: [...tabs, { id: tab, opened: true, at: this.#now() }] });
  }

  /** Whether a tab is in use by a chat other than this one: it is not in this one's list. */
  isOthers(tab: string, chat: string | null): boolean {
    return this.#holder(tab, chat) !== undefined;
  }

  /** Whether the chat may look at the list of tabs; asks the person if it may not yet. */
  mayLook(chat: string | null): string | null {
    const verdict = this.judge(chat, {
      call: { method: "Target.getTargets" },
      tab: null,
      connects: true,
      waited: false,
    });
    if (verdict === "go") return null;
    if ("no" in verdict) return verdict.no;
    this.gaveUp(chat, verdict);
    return verdict.wait;
  }

  /** The person ends a chat's use, from a page or from the bar in the tab. */
  stop(chat: ThreadId): void {
    const use = this.#options.book.get(chat);
    if (use === undefined) return;
    this.#withdraw(chat);
    this.#options.book.put({
      ...use,
      answer: "stopped",
      since: this.#now(),
      waits: null,
      tabs: [],
    });
    this.#options.logger?.info("browser_uses.stopped", { chat });
    this.#options.changed();
  }

  /** The person wrote in the chat: it may ask again after a "no" or a Stop. */
  heard(chat: ThreadId): void {
    const use = this.#options.book.get(chat);
    if (use?.answer === "no" || use?.answer === "stopped") this.#options.book.remove(chat);
  }

  /** The chat's turn ended. */
  rested(chat: ThreadId): void {
    const use = this.#options.book.get(chat);
    if (use === undefined) return;
    // A turn that was stopped while the person was asked: nothing waits for the answer.
    if (use.answer === null && use.waits === null) {
      this.#withdraw(chat);
      this.#options.book.remove(chat);
    } else if (use.waits === "browser" && this.#there) this.#tellBack(use);
  }

  moved(from: ThreadId, to: ThreadId): void {
    const use = this.#options.book.get(from);
    if (use === undefined) return;
    this.#withdraw(from);
    this.#options.book.remove(from);
    this.#options.book.put({ ...use, chat: to });
    if (use.answer === null) this.#ask(to);
  }

  forgotten(chat: ThreadId): void {
    this.#withdraw(chat);
    this.#options.book.remove(chat);
    this.#options.changed();
  }

  /** The browser came or went. */
  linked(there: boolean): void {
    if (there === this.#there) return;
    this.#there = there;
    if (!there) return;
    for (const use of this.#options.book.list())
      if (use.waits === "browser" && !this.#options.busy(use.chat)) this.#tellBack(use);
  }

  /** What time ends: a task that is over, tabs nobody came back to. */
  look(): void {
    const now = this.#now();
    for (const use of this.#options.book.list()) {
      if (use.answer === "task" && !this.#options.busy(use.chat)) {
        const over = now - Math.max(use.usedAt, use.since) > UNUSED_MS || now - use.since > TASK_MS;
        if (over) {
          this.#options.logger?.info("browser_uses.over", { chat: use.chat });
          this.#options.book.remove(use.chat);
        }
      }
    }
  }

  /** Stops with the server: what is asked stays asked, and is put to the person again by the next one. */
  close(): void {
    clearInterval(this.#timer);
    this.#asking.clear();
  }

  #holder(tab: string, chat: string | null): KeptUse | undefined {
    return this.#options.book.list().find((use) => {
      if (use.chat === chat) return false;
      const held = use.tabs.find(({ id }) => id === tab);
      if (held === undefined) return false;
      return this.#now() - held.at < TAB_FREE_MS || this.#options.busy(use.chat);
    });
  }

  #touch(use: KeptUse, tab: string | null, closes: boolean, changed: boolean): void {
    const now = this.#now();
    const held = tab === null ? undefined : use.tabs.find(({ id }) => id === tab);
    const stale =
      changed ||
      now - use.usedAt > NOTE_MS ||
      closes ||
      (tab !== null && (held === undefined || now - held.at > NOTE_MS));
    if (!stale) return;
    const others = use.tabs.filter(({ id }) => id !== tab);
    const touched: KeptTab[] =
      tab === null || closes ? [] : [{ id: tab, opened: held?.opened ?? false, at: now }];
    // A tab another chat left is this one's now.
    if (touched.length > 0 && held === undefined)
      for (const other of this.#options.book.list())
        if (other.chat !== use.chat && other.tabs.some(({ id }) => id === tab))
          this.#options.book.put({ ...other, tabs: other.tabs.filter(({ id }) => id !== tab) });
    this.#options.book.put({ ...use, usedAt: now, tabs: [...others, ...touched] });
  }

  #ask(chat: ThreadId): void {
    if (this.#asking.has(chat)) return;
    const { book, where, doing } = this.#options;
    const before = book.get(chat);
    const reason = before?.reason ?? doing(chat);
    const question = this.#options.ask(chat, questionOf(where(), reason));
    if (question === undefined) {
      // No chat there to be answered.
      if (before !== undefined) book.remove(chat);
      return;
    }
    this.#asking.set(chat, question.withdraw);
    if (before === undefined || before.answer !== null)
      book.put({
        chat,
        answer: null,
        since: this.#now(),
        usedAt: 0,
        waits: null,
        reason,
        tabs: [],
      });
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
      this.#options.book.remove(chat);
      return;
    }
    const said = answer === "once" ? "task" : answer === "session" ? "always" : "no";
    const told = use.waits === "answer";
    this.#options.book.put({ ...use, answer: said, since: this.#now(), waits: null });
    this.#options.logger?.info("browser_uses.answered", { chat, said });
    this.#options.changed();
    if (told) this.#options.tell(chat, NOTICES[said]);
  }

  #withdraw(chat: ThreadId): void {
    const withdraw = this.#asking.get(chat);
    this.#asking.delete(chat);
    withdraw?.();
  }

  #tellBack(use: KeptUse): void {
    this.#options.book.put({ ...use, waits: null });
    this.#options.tell(
      use.chat,
      "The user's browser is connected to the omp app again. Go on with what you wanted to do there. The tabs of before are still yours.",
    );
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
    "The chat can use every open tab that no other chat uses, with your sign-ins. Access ends when its task is finished, after 8 hours at the latest.",
  ];
  const text = lines.join("\n");
  return { prompt: { full: text, compact: text, session: "Always allow this chat" } };
}
