/**
 * A random course for the message box of a chat: a machine with a few chats, a phone and a browser with their real boxes,
 * and what happens to them. Every word, picture, file and mention has a name of its own, so where each stands can be
 * asked at any moment: in a box, in a chat, or nowhere.
 *
 * What has to hold, while it goes on:
 * - What leaves a box without its person's doing was sent, taken out or written over on another device.
 * - What was sent is not in a box again while its chat has it.
 * - Nothing stands in a box twice, and no box shows a mention's link.
 * - While somebody types, his box changes by that and by what comes back to it alone.
 * And at rest, with every chat opened on every device:
 * - The box of a chat holds the same words on all of them. (Two windows of one browser have one box for the new chat, and
 *   each shows what was typed in it: the last one's is what a window opened next finds.)
 * - What was typed, picked or named is in one place, once: in the box of the chat it was put in, or in that chat. What
 *   was taken out is nowhere. A picture and a file are in the box on the device they were added on.
 * - A mention went out as its link.
 *
 * What the app does on purpose: a quick prompt that omp refuses is told of and is in no box, as it stands among the quick
 * prompts still. A command and a side question whose server was started anew before they answered are in the box again
 * and may have run: nothing knows, and the box says so.
 *
 * Two devices that write in one box before either has heard of the other's words are the one case with a loss: the app
 * keeps the text that is written to the server last. So a word may go when another device wrote without it and had not
 * been read where the word was typed, and one that was sent or taken out may stay in the text of a device that wrote on
 * with it before it heard. (`#isApart` tells those apart.)
 */

import { type Chat, World } from "../lists/world";
import { type Clock, numbers, whose } from "../pages/clock";
import { createDraftStoreRegistration, Drafts } from "../pages/drafts";
import { type Json, textOf } from "../pages/omp";
import { newRuns } from "../pages/own";
import { Folders } from "./folders";
import { BOXES_CAN, nameOfPicture, newDevices, type Page, Phone, type Shown } from "./page";
import { Browser } from "./web";

/** What can happen, and how often against the others. */
const STEPS = {
  "a chat goes on": 14,
  "the page is left alone": 2,
  types: 26,
  "takes words out": 6,
  "empties the box": 2,
  "names a page": 3,
  "names a chat": 2,
  "adds a picture": 3,
  "adds a file": 3,
  "takes a picture or file out": 2,
  sends: 16,
  "sends for after the reply": 3,
  "asks a side question": 1,
  "runs a command": 1,
  "types /pause": 1,
  "pauses or goes on": 2,
  "a quick prompt": 2,
  speaks: 3,
  "stops the reply": 4,
  "takes a waiting message back": 4,
  "goes back to an earlier message": 4,
  "goes to another chat": 7,
  "begins a new chat": 4,
  "omp refuses a message": 2,
  "a chat's program ends": 1,
  drops: 6,
  "loses the network": 2,
  "stands still": 2,
  "has a slow line": 2,
  "is left or comes back": 2,
  "is started anew": 3,
  "the server is started anew": 2,
} as const;
export type What = keyof typeof STEPS;

export interface Step {
  readonly what: What;
  readonly after: number;
  readonly by: number;
  readonly also: number;
}
export interface Plan {
  readonly seed: number;
  readonly phone: boolean;
  /** The phone is an iPad: chats stand side by side in it. */
  readonly isPad: boolean;
  readonly browser: boolean;
  /** Another window of the same browser. */
  readonly window: boolean;
  /** How many chats there are as it begins. */
  readonly chats: number;
  readonly isReadyAhead: boolean;
  /** Whether the phone's list is full, so that a chat it lacks may be there all the same. */
  readonly isListFull: boolean;
  readonly steps: readonly Step[];
}

const WAITS = [4, 40, 200, 200, 500, 900, 1_500, 3_000, 5_000];
const pick = <T>(of: readonly T[], by: number): T | undefined => of[Math.floor(by * of.length)];

const { ONLY, LESS } = process.env;
const ALLOWED = (Object.keys(STEPS) as What[]).filter(
  (what) =>
    (ONLY === undefined || ONLY.split(",").includes(what)) &&
    LESS?.split(",").includes(what) !== true,
);

export function planOf(seed: number): Plan {
  const next = numbers(seed);
  const pages = next();
  const all = ALLOWED.flatMap((what) => Array.from({ length: STEPS[what] }, () => what));
  return {
    seed,
    phone: pages < 0.9,
    isPad: seed % 4 === 3 || process.env.PAD !== undefined,
    browser: pages > 0.3,
    window: pages > 0.75,
    chats: Math.floor(next() * 3),
    isReadyAhead: next() < 0.5,
    isListFull: next() < 0.2,
    steps: Array.from({ length: 5 + Math.floor(next() * 40) }, () => ({
      what: pick(all, next()) as What,
      after: pick(WAITS, next()) as number,
      by: next(),
      also: next(),
    })),
  };
}

/** Until every page has sent what it could not send before, and a write that failed was tried again. */
const RESTS_MS = 75_000;
/** The names of what is put in a box. */
const NAME = /(?<![a-z])(?:w|page|named|pic|file)\d+/g;
const LINKED = /\]\((?:siyuan|omp-chat):/;
const namesIn = (text: string): readonly string[] => text.match(NAME) ?? [];
/** A text as every device shows it: what a word taken out leaves of spaces is no difference. */
const wordsOf = (text: string): string => text.replace(/\s+/g, " ").trim();

/** A chat on a page, from its opening until the page goes on to another: what its box is of. */
interface Visit {
  readonly page: Page;
  readonly isNew: boolean;
  /** The chat, once it has an id and something was said in it. */
  id: string | null;
  /** Its id, as soon as the page knows one. */
  chat: string | null;
}
type Kind = "word" | "page" | "named" | "picture" | "file";
/** Something put in a box. */
interface Thing {
  readonly name: string;
  readonly kind: Kind;
  page: Page;
  readonly run: number;
  at: number;
  /** Where it was put in, or shown last on the page it was put in on. */
  visit: Visit;
  /** Whether a box has shown it. */
  isIn: boolean;
  /** The device whose new chat it was in last; null: it was in a chat with an id. */
  newOn: string | null;
  /** How often a chat may have it: once more for each device that sent it before it heard of the time before. */
  sends: number;
  /** It stood in the new chat's box two windows of one browser have. */
  isShared: boolean;
  /** When it went last. */
  wentAt: number;
  /** The start of its page it went in last. */
  ranIn: number;
  /** It is of a side question that is on its way with the box written on: it may be there and here. */
  isAsked: boolean;
  /** It was sent, and did not come back since. */
  isSent: boolean;
  /** Another device held it as it went, and could not hear of that. */
  isHeld: boolean;
  /** When, and where, it was last sent or taken out. */
  gone: { readonly how: "sent" | "taken out"; readonly page: Page; readonly at: number } | null;
  /** Sent in another way than as a message of the box. */
  as?: "quick prompt" | "run";
}
/** A text of a box that a person made. */
interface Change {
  readonly page: Page;
  readonly visit: Visit;
  readonly at: number;
  readonly text: string;
  readonly names: ReadonlySet<string>;
  /** The device whose new chat it was made in; null: a chat with an id. */
  readonly newOn: string | null;
  /** When each other page showed it, or a later one of the same page. */
  readonly seen: Map<Page, number>;
  /** When the server had it, or a later one of the same page: until then no other device can hear of it. */
  reached: number | null;
}
/** A box as it was looked at last. */
interface Looked {
  readonly visit: Visit;
  shown: Shown;
}

export class Course {
  readonly story: string[] = [];
  readonly wrong: string[] = [];
  readonly world: World;
  readonly drafts = new Drafts();
  readonly folders = new Folders();
  readonly #pages: Page[] = [];
  readonly #things = new Map<string, Thing>();
  readonly #changes: Change[] = [];
  readonly #looked = new Map<Page, Looked>();
  readonly #typed = new Map<Page, number>();
  /** The chats whose program ended: what had only that program is gone, and an Edit is undone. */
  readonly #ended = new Set<string>();
  #serial = 0;
  readonly #next: () => number;

  constructor(
    readonly clock: Clock,
    readonly plan: Plan,
    folder: string,
  ) {
    newDevices();
    newRuns();
    this.world = new World(clock, folder, false);
    this.world.can = BOXES_CAN;
    this.world.isReadyAhead = plan.isReadyAhead;
    this.world.more = ({ publish, watchStreamActivity }) => {
      this.folders.forgets();
      return [
        createDraftStoreRegistration({ draftStore: this.drafts, publish, watchStreamActivity }),
        this.folders.registration,
      ] as never;
    };
    this.#next = numbers(plan.seed + 77);
    this.world.readsMs = () => 1 + Math.floor(this.#next() * 12);
    this.world.tells = (what) => this.#tells(what);
    this.drafts.tells = (key, text) => {
      if (process.env.TRACE !== undefined) this.#tells(`      the server writes ${key}: ${text}`);
      const now = wordsOf(text.replace(/@\[([^\]]+)\]\([^)]*\)/g, "@$1"));
      const made = this.#changes.findLast(({ visit, text }) => visit.id === key && text === now);
      if (made === undefined) return;
      for (const each of this.#changes)
        if (each.visit === made.visit && each.at <= made.at) each.reached ??= clock.now;
    };
    clock.onBreath = () => this.#looks();
  }

  #tells(what: string): void {
    this.story.push(`${String(Math.round(this.clock.now % 10_000_000)).padStart(7)} ${what}`);
  }
  #isWrong(what: string): void {
    if (this.wrong.includes(what)) return;
    this.#tells(`!! ${what}`);
    this.wrong.push(what);
  }

  async runs(): Promise<void> {
    const { world } = this;
    for (let at = 0; at < this.plan.chats; at += 1) {
      world.saysInTerminal(world.newChat(world.work), `old ${at + 1}`);
      await this.clock.passes(1_000);
    }
    await world.serves();
    if (this.plan.phone)
      this.#pages.push(new Phone(world, "phone", this.plan.isListFull, this.plan.isPad));
    if (this.plan.browser) this.#pages.push(new Browser(world, "browser"));
    if (this.plan.window) this.#pages.push(new Browser(world, "window", "browser"));
    for (const page of this.#pages) page.starts();
    await this.clock.passes(1_500);
    for (const step of this.plan.steps) {
      await this.clock.passes(step.after);
      if (this.wrong.length > 0) break;
      await this.#does(step);
      await this.clock.rests();
      if (this.wrong.length > 0) break;
    }
    if (this.wrong.length === 0) await this.#compares();
    await this.#closes();
  }

  async #closes(): Promise<void> {
    this.clock.onBreath = () => undefined;
    for (const page of this.#pages) page.ends();
    this.world.server?.ends(false);
    for (const { omp } of this.world.chats.values()) omp?.dies();
    await this.clock.passes(1_000);
    await this.world.server?.written();
    this.clock.clears();
    this.clock.reading = 0;
  }

  // -- the boxes, at any moment

  #visitOf(page: Page): Visit | null {
    const { box } = page;
    if (box === null) return null;
    const was = this.#looked.get(page)?.visit;
    const isSame = was !== undefined && this.#visits.get(page) === was;
    const visit = isSame ? was : { page, isNew: page.isNew, id: null, chat: null };
    this.#visits.set(page, visit);
    if (!page.isNew) visit.id = page.chatId;
    visit.chat = page.chatId;
    return visit;
  }
  /** The visit each page is at; none once it went on. */
  readonly #visits = new Map<Page, Visit>();
  #goesOn(page: Page): void {
    this.#visits.delete(page);
    this.#looked.delete(page);
  }

  #looks(): void {
    for (const page of this.#pages) this.#looksAt(page);
  }

  #looksAt(page: Page): void {
    const { box: shown } = page;
    const was = this.#looked.get(page);
    const visit = this.#visitOf(page);
    if (shown === null || visit === null) return;
    if (was === undefined || was.visit !== visit) {
      this.#looked.set(page, { visit, shown });
      this.#shows(page, visit, shown);
      if (shown.text !== "") this.#tells(`   ${page.name} shows ${this.#says(shown)}`);
      return;
    }
    if (sameShown(was.shown, shown)) return;
    const [before, after] = [was.shown, shown].map(everyName) as [Set<string>, Set<string>];
    was.shown = shown;
    this.#tells(`   ${page.name}: ${this.#says(shown)}`);
    // (A side question leaves the pictures and files there.)
    const went = [...before].filter((name) => !after.has(name));
    const isEmpty = namesIn(shown.text).length === 0 && went.length > 0;
    if (this.#sendsOnceThere.get(page) === visit && isEmpty) {
      this.#sendsOnceThere.delete(page);
      this.#goes(went, "sent", page);
    }
    const gone = [...before].filter((name) => !after.has(name));
    const come = [...after].filter((name) => !before.has(name));
    for (const name of gone) {
      const thing = this.#things.get(name);
      if (thing === undefined || thing.isAsked) continue;
      if (this.clock.now - thing.wentAt < 3_000) continue;
      if (!this.#mayGo(thing, page))
        this.#isWrong(`${name} went from the box of ${page.name} by itself`);
    }
    let isBack = false;
    for (const name of come) {
      const thing = this.#things.get(name);
      if (thing?.gone == null) continue;
      if (thing.gone.how === "sent") isBack = true;
      if (this.#mayStay(thing) || this.#mayHaveRun(thing) || thing.isAsked) continue;
      if (thing.gone.page !== page && !this.#isTold(thing)) continue;
      if (thing.gone.how === "taken out")
        this.#isWrong(`${name}, taken out before, is in the box of ${page.name} again`);
      else if (this.#chatsWith(name).filter((id) => !this.#edited.has(id)).length >= thing.sends)
        this.#isWrong(`${name} is in the box of ${page.name} again, and its chat has it`);
    }
    // What came back, and is in no chat, stands there as what was put in by now.
    for (const name of come) {
      const thing = this.#things.get(name);
      // A run whose server went before it answered.
      if (thing !== undefined && this.#mayHaveRun(thing))
        Object.assign(thing, { isAsked: true, sends: thing.sends + 1 });
      if (thing?.isSent !== true || this.#chatsWith(name).length >= thing.sends) continue;
      // Shown by another device before it heard.
      if (thing.gone?.page !== page && !this.#isTold(thing)) continue;
      Object.assign(thing, { isSent: false, gone: null, page, at: this.clock.now });
    }
    // What comes back to a box is written on from there, as what is typed.
    const isPicked = come.some((name) => {
      const thing = this.#things.get(name);
      return thing?.page === page && !thing.isIn && thing.gone === null;
    });
    // Edit put its message in the box: the text of that device, as one typed.
    const isEdit = this.clock.now < (this.#edits.get(page) ?? 0);
    if (isBack || isPicked || isEdit) this.#made(page, visit, shown);
    else if (
      gone.some((name) => {
        const thing = this.#things.get(name);
        return thing === undefined || (thing.gone === null && !thing.isAsked);
      }) &&
      this.clock.now - (this.#typed.get(page) ?? 0) < 500
    )
      this.#isWrong(`the box of ${page.name} changed while he typed in it`);
    this.#shows(page, visit, shown);
  }

  /** What the box shows now, by whatever way it came there. */
  #shows(page: Page, visit: Visit, { text, ...shown }: Shown): void {
    const names = namesIn(text);
    const twice = names.find((name, at) => names.indexOf(name) !== at);
    // Taken back on one device with another's text in the box, which had it still.
    if (twice !== undefined && this.#writersOf(twice).size < 2)
      this.#isWrong(`${twice} is in the box of ${page.name} twice`);
    if (LINKED.test(text)) this.#isWrong(`the box of ${page.name} shows a mention's link`);
    for (const name of [...names, ...shown.pictures, ...shown.files]) {
      const thing = this.#things.get(name);
      if (thing === undefined) continue;
      thing.isIn = true;
      if (thing.page !== page || thing.gone !== null) continue;
      thing.visit = visit;
      thing.newOn = visit.id === null ? page.device : null;
      if (visit.id === null && this.plan.window) thing.isShared = page.device === "browser";
    }
    const now = wordsOf(text);
    for (const change of this.#changes) {
      if (change.page === page || change.text !== now) continue;
      const newOn = visit.id === null ? page.device : null;
      if (!isSameBox(change, { visit, newOn })) continue;
      for (const each of this.#changes)
        if (each.page === change.page && each.at <= change.at && !each.seen.has(page))
          each.seen.set(page, this.clock.now);
    }
  }

  /** The pages that wrote a box with this in it. */
  #writersOf(name: string): Set<Page> {
    return new Set(this.#changes.filter(({ names }) => names.has(name)).map(({ page }) => page));
  }

  /** Until when what comes into a page's box is of an Edit. */
  readonly #edits = new Map<Page, number>();

  /** The person changed the box of a page by hand: `run` does it. */
  #acts(page: Page, run: () => void): void {
    const visit = this.#visitOf(page);
    run();
    const { box: shown } = page;
    if (shown === null || visit === null) return;
    const looked = this.#looked.get(page);
    if (looked !== undefined) looked.shown = shown;
    this.#made(page, visit, shown);
    this.#shows(page, visit, shown);
  }
  #made(page: Page, visit: Visit, shown: Shown): void {
    this.#changes.push({
      page,
      visit,
      at: this.clock.now,
      text: wordsOf(shown.text),
      names: everyName(shown),
      newOn: visit.id === null ? page.device : null,
      seen: new Map(),
      reached: null,
    });
  }

  /** A change by another page that this one had not heard of at that moment. */
  #isApart(change: Change, page: Page, at: number): boolean {
    if (change.page === page) return false;
    // Two windows of one browser do not hear of each other in the new chat's box.
    if (change.newOn !== null && change.newOn === page.device) return true;
    const isHeard = (when: number | null | undefined) => when != null && when < at;
    return change.at >= at || !isHeard(change.seen.get(page)) || !isHeard(change.reached);
  }
  /** Whether something may be gone from the box of its chat. */
  #mayGo(thing: Thing, from: Page | null): boolean {
    if (thing.gone !== null) return true;
    // Two windows of one browser share its copy, which is read ahead of what the server has: it may go for a moment.
    if (this.plan.window && from !== null) return true;
    return this.#changes.some(
      (change) =>
        isSameBox(change, thing) &&
        !change.names.has(thing.name) &&
        this.#isApart(change, thing.page, thing.at),
    );
  }
  /** Whether a command, or a side question, is back in the box though it may have run. */
  #mayHaveRun({ as, gone }: Thing): boolean {
    return as === "run" && gone !== null && this.#startedAnew >= gone.at;
  }
  /** Whether the server has heard by now that something was sent or taken out. */
  #isTold({ gone }: Thing): boolean {
    const last =
      gone && this.#changes.findLast(({ page, at }) => page === gone.page && at <= gone.at);
    // (What was asked for before that is on its way for a moment more.)
    return last?.reached != null && last.reached < this.clock.now - 5_000;
  }
  /** Whether something that was sent or taken out may be in a box all the same: another device wrote on with it. */
  #mayStay({ name, gone, isHeld, isShared }: Thing): boolean {
    return (
      gone !== null &&
      (isHeld ||
        isShared ||
        this.#changes.some(
          (change) => change.names.has(name) && this.#isApart(change, gone.page, gone.at),
        ))
    );
  }

  // -- what is in a chat

  /** The messages of a chat: those it shows, and those omp has for it. */
  #messagesOf(chat: Chat): readonly { readonly text: string; readonly names: Set<string> }[] {
    const { file, omp } = chat;
    const branch = file.branch(omp?.alive === true ? omp.leaf : file.end);
    const said = branch.flatMap(({ message }) =>
      message?.role === "user"
        ? [message.content as readonly Json[]]
        : message?.role === "bashExecution"
          ? [[{ type: "text", text: message.command }]]
          : [],
    );
    const waits =
      omp?.alive === true
        ? [
            ...omp.unsaid.map(({ text, images = [] }) => [{ type: "text", text }, ...images]),
            ...(omp.shell === null ? [] : [[{ type: "text", text: omp.shell.command }]]),
            ...omp.runs.map(({ command }) => [{ type: "text", text: command }]),
          ]
        : [];
    const asked = (this.#asked.get(chat) ?? []).map((text) => [{ type: "text", text }]);
    return [...said, ...(waits as (readonly Json[])[]), ...asked].map((content) => {
      const text = textOf(content);
      const pictures = (content as readonly Json[]).flatMap(({ type, data }) =>
        type === "image" ? [nameOfPicture(String(data))] : [],
      );
      return { text, names: new Set([...namesIn(text), ...pictures]) };
    });
  }
  /** The side questions of each chat, over all its programs. */
  readonly #asked = new Map<Chat, string[]>();
  #hearsAsides(): void {
    for (const chat of this.world.chats.values())
      for (const question of chat.omp?.asked.splice(0) ?? [])
        this.#asked.set(chat, [...(this.#asked.get(chat) ?? []), question]);
  }

  /** The chats that have it, each as often as it does. */
  #chatsWith(name: string): readonly string[] {
    this.#hearsAsides();
    return [...this.world.chats.values()].flatMap((chat) =>
      this.#messagesOf(chat)
        .filter(({ names }) => names.has(name))
        .map(() => chat.id),
    );
  }

  // -- what the person does

  #thing(kind: Kind, page: Page): Thing {
    this.#serial += 1;
    const name = `${{ word: "w", page: "page", named: "named", picture: "pic", file: "file" }[kind]}${this.#serial}`;
    const thing: Thing = {
      name,
      kind,
      page,
      run: page.run,
      at: this.clock.now,
      visit: this.#visitOf(page) ?? { page, isNew: true, id: null, chat: null },
      isIn: false,
      newOn: null,
      sends: 1,
      wentAt: Number.NEGATIVE_INFINITY,
      ranIn: page.run,
      isAsked: false,
      isSent: false,
      isShared: this.plan.window && page.device === "browser" && page.isNew,
      isHeld: false,
      gone: null,
    };
    this.#things.set(name, thing);
    return thing;
  }
  #goes(names: Iterable<string>, how: "sent" | "taken out", page: Page): void {
    for (const name of names) {
      const thing = this.#things.get(name);
      if (thing === undefined) continue;
      const isApart = thing.gone !== null && thing.gone.page !== page && !this.#isTold(thing);
      const isAgain = thing.isSent && (isApart || this.#mayStay(thing));
      if (how === "sent" && (isAgain || thing.isAsked)) thing.sends += 1;
      if (how === "sent") thing.isSent = true;
      else if (this.#sendsOnceThere.has(page)) thing.isAsked = true;
      thing.gone = { how, page, at: this.clock.now };
      thing.wentAt = this.clock.now;
      thing.ranIn = page.run;
      thing.isHeld = this.#pages.some(
        (other) =>
          other !== page &&
          ((this.plan.window && other.device === page.device) ||
            other.line === undefined ||
            other.way.off ||
            other.way.still ||
            other.way.slow) &&
          (this.#showsNow(other, name) ||
            this.#changes.some((made) => made.page === other && made.names.has(name))),
      );
    }
  }

  /** What went with a command, or a side question. */
  #runs(names: Iterable<string>): void {
    for (const name of names) {
      const thing = this.#things.get(name);
      if (thing !== undefined) thing.as = "run";
    }
  }
  #showsNow(page: Page, name: string): boolean {
    const looked = this.#looked.get(page);
    return looked !== undefined && everyName(looked.shown).has(name);
  }

  /** Types something at a place of the text: its first letter, and the rest of it. */
  #types(page: Page, typed: string, by: number): void {
    const { text } = page;
    if (this.#sendsOnceThere.has(page) && text.startsWith("/btw"))
      for (const name of namesIn(text)) {
        const thing = this.#things.get(name);
        if (thing !== undefined) thing.isAsked = true;
      }
    const space = text.indexOf(" ", 1) + 1;
    // Nobody types into a picture's marker.
    const isFree = space > 0 && !/\[Image[^\]]*$/.test(text.slice(0, space));
    const at = by < 0.75 || (by >= 0.85 && !isFree) ? text.length : by < 0.85 ? 0 : space;
    const [before, after] = [text.slice(0, at), text.slice(at)];
    const lead = before === "" || /\s$/.test(before) ? "" : (by * 100) % 1 < 0.2 ? "\n\n" : " ";
    const tail = after === "" || /^\s/.test(after) ? "" : " ";
    this.#acts(page, () => {
      for (const part of [typed.slice(0, 1), typed]) {
        const start = `${before}${lead}${part}`;
        page.types(`${start}${part === typed ? tail : ""}${after}`, start.length);
      }
    });
    this.#typed.set(page, this.clock.now);
  }

  /** What the box holds is on its way: what of it does not go is let go of by the app on purpose. */
  #sends(page: Page, how: string, run: () => boolean): void {
    const { box: shown } = page;
    if (shown === null) return;
    const { text } = shown;
    let sent = false;
    const names = everyName(shown);
    if (names.size === 0) return;
    if (/^(!|\/btw)/.test(text)) this.#runs(names);
    this.#acts(page, () => {
      sent = run();
    });
    if (!sent) {
      const visit = this.#visitOf(page);
      // (A command goes, and leaves the pictures and files there.)
      const { box: left } = page;
      const went = left === null ? [] : [...names].filter((name) => !everyName(left).has(name));
      if (went.length > 0) {
        this.#tells(`${page.name} ${how} ${JSON.stringify(text)}, of ${this.#says(shown)}`);
        this.#goes(went, "sent", page);
        return;
      }
      if (!page.isWaiting || visit === null) return;
      this.#tells(`${page.name} ${how}, once it can: ${this.#says(shown)}`);
      this.#sendsOnceThere.set(page, visit);
      return;
    }
    this.#tells(`${page.name} ${how} ${this.#says(shown)}`);
    this.#goes(names, "sent", page);
    // A picture whose marker was taken out of the text does not go, when another one's stands there.
    const marked = [...text.matchAll(/\[Image #(\d+)/g)].map(([, n]) => Number(n));
    if (marked.length > 0)
      this.#goes(
        shown.pictures.filter((_, at) => !marked.includes(at + 1)),
        "taken out",
        page,
      );
  }

  #says({ of, text, pictures, files }: Shown): string {
    const more = [...pictures, ...files];
    return `${JSON.stringify(text)}${more.length === 0 ? "" : ` with ${more.join(", ")}`} (${of})`;
  }

  async #does({ what, by, also }: Step): Promise<void> {
    const page = pick(this.#pages, also);
    if (page === undefined) return;
    const { world } = this;
    // What is off comes back by itself after a while, or most of a course would go by without its pages.
    for (const [at, one] of this.#pages.entries())
      if ((by * (at + 5) * 11) % 1 < 0.2) {
        if (one.way.off || one.way.slow) {
          Object.assign(one.way, { off: false, slow: false });
          this.#tells(`the line of ${one.name} is well again`);
        } else if (one.hidden) {
          this.#tells(`${one.name} comes back`);
          one.looksAway(false);
        }
      }
    // Another number for what else is chosen.
    const more = (also * 97) % 1;
    const omps = [...world.chats.values()].filter(({ omp }) => omp?.alive === true);
    const { box } = page;
    switch (what) {
      case "the page is left alone":
        await this.clock.passes(6_000);
        return;
      case "a chat goes on":
        for (const { omp } of omps)
          for (let at = 0; at < 4; at += 1) omp?.goesOn((by * (at + 3) * 7) % 1);
        return;
      case "types": {
        if (box === null || !page.canType) return;
        const { name } = this.#thing("word", page);
        this.#types(page, name, more);
        this.#tells(`${page.name} types ${name}: ${this.#says(page.box as Shown)}`);
        return;
      }
      case "takes words out": {
        const name = box === null ? undefined : pick(namesIn(box.text), by);
        if (name === undefined || !page.canType) return;
        const { text } = page;
        const taken = new RegExp(`@?${name}(?!\\d) ?`);
        const next = text.replace(taken, "");
        this.#acts(page, () => page.types(next, text.search(taken)));
        this.#typed.set(page, this.clock.now);
        this.#tells(`${page.name} takes ${name} out: ${this.#says(page.box as Shown)}`);
        this.#goes([name], "taken out", page);
        return;
      }
      case "empties the box": {
        if (box === null || box.text === "" || !page.canType) return;
        this.#acts(page, () => page.types("", 0));
        this.#typed.set(page, this.clock.now);
        this.#tells(`${page.name} empties the box`);
        this.#goes(namesIn(box.text), "taken out", page);
        return;
      }
      case "names a page":
      case "names a chat": {
        if (box === null || !page.canType) return;
        const chat = pick(
          [...world.chats.values()].filter(({ id, isThere }) => isThere && id !== page.chatId),
          by,
        );
        const isPage = what === "names a page";
        if (!isPage && chat === undefined) return;
        const lead = page.text === "" || /\s$/.test(page.text) ? "" : " ";
        this.#acts(page, () => {
          const next = `${page.text}${lead}@`;
          page.types(next, next.length);
        });
        await this.clock.passes(200);
        const { name } = this.#thing(isPage ? "page" : "named", page);
        let isNamed = false;
        this.#acts(page, () => {
          isNamed = page.mentions(
            isPage || chat === undefined
              ? { kind: "page", name }
              : { kind: "chat", chat: { id: chat.id as never, name } },
          );
        });
        if (!isNamed) this.#things.delete(name);
        this.#tells(
          `${page.name} ${isNamed ? `names ${name}` : "types @"}: ${this.#says(page.box as Shown)}`,
        );
        return;
      }
      case "adds a picture":
      case "adds a file": {
        if (box === null || !page.canType) return;
        const kind = what === "adds a file" ? "file" : "picture";
        const { name } = this.#thing(kind, page);
        const afterMs = more < 0.6 ? 100 : 3_000;
        this.#tells(`${page.name} picks ${name}, which takes ${afterMs} ms`);
        await page.adds({ kind, name, afterMs });
        return;
      }
      case "takes a picture or file out": {
        if (box === null || !page.canType) return;
        const all = [...box.pictures, ...box.files];
        const name = pick(all, by);
        if (name === undefined) return;
        let isOut = false;
        this.#acts(page, () => {
          isOut = page.removes(name);
        });
        if (!isOut) return;
        this.#tells(`${page.name} takes ${name} out: ${this.#says(page.box as Shown)}`);
        this.#goes([name], "taken out", page);
        return;
      }
      case "sends":
        if (!page.hidden) this.#sends(page, "sends", () => page.sends());
        return;
      case "sends for after the reply": {
        if (page.hidden) return;
        const later = page.sendsLater();
        if (later !== null) this.#sends(page, "sends for after the reply", later);
        return;
      }
      case "asks a side question":
      case "runs a command": {
        if (box === null || !page.canType || page.text !== "" || page.isNew) return;
        const thing = this.#thing("word", page);
        const { name } = thing;
        thing.as = "run";
        this.#types(page, what === "runs a command" ? `!${name}` : `/btw ${name}`, 0);
        await this.clock.passes(300);
        this.#sends(page, "sends", () => page.sends());
        return;
      }
      case "types /pause":
        if (box === null || !page.canType || page.text !== "" || page.isNew) return;
        this.#types(page, "/pause", 0);
        await this.clock.passes(300);
        this.#sends(page, "sends", () => page.sends());
        return;
      case "pauses or goes on":
        if (page.hidden || !page.pauses()) return;
        this.#tells(`${page.name} presses Pause or Resume`);
        return;
      case "a quick prompt": {
        if (box === null || !page.canType) return;
        const { name } = this.#thing("word", page);
        const prompt = await page.quick(more < 0.5);
        if (prompt === null) return;
        this.#acts(page, () => prompt(name));
        this.#tells(`${page.name} ${more < 0.5 ? "sends" : "puts in"} the quick prompt ${name}`);
        if (more < 0.5) {
          this.#goes([name], "sent", page);
          (this.#things.get(name) as Thing).as = "quick prompt";
        }
        return;
      }
      case "speaks": {
        if (box === null || !page.canType) return;
        const { name } = this.#thing("word", page);
        const heard = page.speaks();
        const { run } = page;
        const visit = this.#visitOf(page);
        const sends = more < 0.4;
        const afterMs = by < 0.5 ? 300 : 4_000;
        this.#tells(`${page.name} says ${name}${sends ? " and sends it" : ""}, in ${afterMs} ms`);
        whose.exit(() =>
          setTimeout(() => {
            if (page.run !== run) {
              this.#things.delete(name);
              return;
            }
            const isHere =
              this.#visits.get(page) === visit ||
              (visit?.chat != null && visit.chat === page.chatId && page.canType) ||
              // The phone's new chats have one box, whichever is shown.
              (visit?.id === null && page.device === "phone" && page.isNew && page.canType);
            if (!isHere && page.device === "browser") {
              // The recording goes on until its box is shown again: its own tests have that.
              this.#things.delete(name);
              return;
            }
            if (!isHere) {
              // Its words go to the box of the chat they were said for, whatever is shown.
              if (visit !== null) this.#made(page, visit, { ...(box as Shown), text: name });
              heard(name, sends);
              return;
            }
            const held = page.box as Shown;
            if (sends) {
              let isSent = false;
              this.#sends(page, "sends by voice", () => {
                heard(name, true);
                isSent = page.box?.text === "";
                return isSent;
              });
              if (isSent) this.#goes([name, ...everyName(held)], "sent", page);
            } else this.#acts(page, () => heard(name, false));
          }, afterMs),
        );
        return;
      }
      case "stops the reply":
        if (page.hidden || !page.stops()) return;
        this.#tells(`${page.name} presses Stop in ${page.chatId}`);
        return;
      case "takes a waiting message back": {
        const waits = pick(page.waiting, by);
        if (waits === undefined || page.hidden) return;
        this.#tells(`${page.name} takes back ${JSON.stringify(waits.message)}`);
        page.takesBack(waits);
        return;
      }
      case "goes back to an earlier message": {
        const { snapshot } = page;
        const said = pick(page.said.slice(-3), by);
        if (said === undefined || page.hidden) return;
        if (snapshot?.working !== false || snapshot.phase !== "live") return;
        this.#tells(`${page.name} goes back to before ${namesIn(said.text)}`);
        // What was said after it leaves the chat with it, on purpose.
        page.edits(said.id);
        this.#edited.add(page.chatId ?? "");
        this.#edits.set(page, this.clock.now + 5_000);
        return;
      }
      case "goes to another chat": {
        const chat = pick(
          // One that nothing was said in is in no list.
          [...world.chats.values()].filter(({ id, isThere }) => isThere && id !== page.chatId),
          by,
        );
        if (page.hidden) return;
        if (more < 0.35 && page.turns(by)) {
          this.#goesOn(page);
          this.#tells(`${page.name} turns to its window with ${page.chatId}`);
          return;
        }
        if (chat === undefined) return;
        this.#tells(`${page.name} goes to ${chat.id}`);
        this.#goesOn(page);
        if (more > 0.65 || !page.opensBeside(chat.id)) page.opens(chat.id);
        return;
      }
      case "begins a new chat":
        if (page.hidden) return;
        if (more < 0.5 && page.turns(by)) this.#tells(`${page.name} turns to another window`);
        this.#tells(`${page.name} begins a new chat`);
        this.#goesOn(page);
        page.opens(null);
        return;
      case "omp refuses a message": {
        const chat = pick(omps, by);
        if (chat?.omp == null) return;
        this.#tells(`${chat.id} will refuse the next message`);
        chat.omp.refuses = 1;
        return;
      }
      case "a chat's program ends": {
        const chat = pick(omps, by);
        if (chat === undefined || this.clock.now - (chat.omp?.born ?? 0) < 1_000) return;
        this.#tells(`the program of ${chat.id} ends`);
        this.#hearsAsides();
        this.#ended.add(chat.id);
        world.server?.crashes(chat);
        return;
      }
      case "drops": {
        const { line } = page;
        if (line === undefined) return;
        const { up, down } = line.onTheWay;
        const kept = [Math.floor(by * (up + 1)), Math.floor(also * (down + 1))] as const;
        this.#tells(
          `the line of ${page.name} drops: ${kept[0]} of ${up} arrive there, ${kept[1]} of ${down} here`,
        );
        line.cut(...kept);
        return;
      }
      case "loses the network":
        page.way.off = !page.way.off;
        this.#tells(`${page.name} ${page.way.off ? "loses the network" : "has the network again"}`);
        if (page.way.off) page.line?.cut(0, Math.floor(by * 3));
        return;
      case "stands still":
        page.way.still = !page.way.still;
        this.#tells(`the line of ${page.name} ${page.way.still ? "stands still" : "goes on"}`);
        if (!page.way.still) page.goesOn();
        return;
      case "has a slow line":
        page.way.slow = !page.way.slow;
        this.#tells(`the line of ${page.name} is ${page.way.slow ? "slow" : "fast"}`);
        return;
      case "is left or comes back":
        this.#tells(`${page.name} ${page.hidden ? "comes back" : "is left"}`);
        page.looksAway(!page.hidden);
        return;
      case "is started anew":
        this.#tells(`${page.name} is started anew`);
        this.#goesOn(page);
        page.goesAway(more < 0.3);
        await this.clock.passes(700);
        page.starts();
        return;
      case "the server is started anew":
        if (world.server?.alive !== true) return;
        this.#tells("the server is started anew");
        this.#startedAnew = this.clock.now;
        world.server.ends(by < 0.4);
        whose.exit(() => setTimeout(() => void world.serves(), Math.round(200 + more * 2_000)));
        return;
    }
  }
  /** The chats somebody went back in: what was said after that message is in none. */
  readonly #edited = new Set<string>();
  /** The pages whose box goes by itself, once its files are on the server, or its chat has started. */
  readonly #sendsOnceThere = new Map<Page, Visit>();
  #startedAnew = 0;

  // -- at rest

  async #compares(): Promise<void> {
    const { world } = this;
    this.#tells("all comes to rest");
    for (const page of this.#pages) {
      Object.assign(page.way, { off: false, slow: false, still: false });
      page.goesOn();
      if (page.hidden) page.looksAway(false);
    }
    await this.clock.passes(RESTS_MS);
    if (world.server?.alive !== true) this.#isWrong("the server did not come back");
    if (this.wrong.length > 0) return;
    /** Every box of every page, by the chat it is of. */
    const boxes: { readonly page: Page; readonly chat: string; readonly shown: Shown }[] = [];
    // What was typed without a line goes to the server once its chat is shown again: all of them are, before any is read.
    for (const page of [...this.#pages, ...this.#pages]) {
      // No list has a chat with nothing said in it.
      const ids = [...world.chats.values()]
        .filter((chat) => chat.isThere && chat.file.entries.some(({ message }) => message != null))
        .map(({ id }) => id);
      const reads = (chat: string): void => {
        if (page.box !== null) boxes.push({ page, chat, shown: page.box });
      };
      boxes.splice(0, boxes.length, ...boxes.filter((each) => each.page !== page));
      for (const id of [...ids, null]) {
        this.#goesOn(page);
        page.opens(id);
        await this.clock.passes(3_000);
        if (this.wrong.length > 0) return;
        if (process.env.TRACE !== undefined)
          this.#tells(
            `${page.name} at ${id}: ${page.box === null ? "no box" : this.#says(page.box)}`,
          );
        reads(id ?? `new chat of ${page.device}`);
      }
      for (const shown of page.behind) boxes.push({ page, chat: shown.of, shown });
    }
    if (process.env.TRACE !== undefined)
      this.#tells(`the server has ${JSON.stringify([...this.drafts.texts])}`);
    this.#boxesAgree(boxes);
    if (this.wrong.length > 0) return;
    for (const thing of this.#things.values()) this.#standsOnce(thing, boxes);
    for (const chat of world.chats.values())
      for (const { text, names } of this.#messagesOf(chat))
        for (const name of names) {
          const { kind, as: how } = this.#things.get(name) ?? {};
          // (The shell gets a command as it was typed.)
          const isLinked =
            how === "run" ||
            (kind === "page"
              ? text.includes(`@[${name}](siyuan:id-${name})`)
              : kind !== "named" || text.includes("omp-chat:"));
          if (!isLinked) this.#isWrong(`${name} went to ${chat.id} without its link`);
        }
  }

  #boxesAgree(
    boxes: readonly { readonly page: Page; readonly chat: string; readonly shown: Shown }[],
  ): void {
    const first = new Map<string, { readonly page: Page; readonly shown: Shown }>();
    for (const { page, chat, shown } of boxes) {
      if (chat.startsWith("new")) continue;
      const other = first.get(chat);
      if (other === undefined) first.set(chat, { page, shown });
      else if (wordsOf(other.shown.text) !== wordsOf(shown.text))
        this.#isWrong(
          `the box of ${chat} has ${this.#says(other.shown)} on ${other.page.name} and ${this.#says(shown)} on ${page.name}`,
        );
    }
  }

  #standsOnce(
    thing: Thing,
    boxes: readonly { readonly page: Page; readonly chat: string; readonly shown: Shown }[],
  ): void {
    const { name, kind, page, gone, visit } = thing;
    const chats = this.#chatsWith(name);
    const isLocal = kind === "picture" || kind === "file";
    const held = [
      ...new Set(
        boxes
          .filter(({ shown }) => everyName(shown).has(name))
          .map(({ chat, page: on }) => (isLocal ? `${chat} on ${on.device}` : chat)),
      ),
    ].filter(
      (chat, _at, all) =>
        !thing.isShared || !chat.startsWith("new") || all.length + chats.length < 2,
    );
    const places = [
      ...chats.map((chat) => `in ${chat}`),
      ...held.map((chat) => `in the box of ${chat}`),
    ];
    const said = `${name}, ${gone?.how ?? "put in"} on ${page.name}, is`;
    if (gone?.how === "taken out") {
      const isLeft = held.length > 0 && !this.#mayStay(thing);
      const times = thing.isAsked ? chats.length - 1 : chats.length;
      if (isLeft || times > (thing.isSent ? thing.sends : thing.sends - 1))
        this.#isWrong(`${said} ${places.join(" and ")}`);
      return;
    }
    if (places.length === 0) {
      const id = visit.id ?? "";
      // Picked, and never brought: its box was gone by then, or the app.
      if (!thing.isIn && (isLocal || gone === null)) return;
      if (this.#mayGo(thing, null) && gone === null) return;
      if (thing.as === "quick prompt") return;
      // Nothing keeps a command on its way: the app that ended has it with it.
      if (thing.as === "run" && page.run !== thing.ranIn) return;
      // omp ended with the first message on its way: another chat has that, and what was typed next is under this one's id.
      if (this.#ended.has(visit.chat ?? "")) return;
      // It came back with something else in New chat's box by then, and waits behind that.
      if (gone !== null && page.device === "browser" && boxes.some(isWritten)) return;
      // It came back to the box two windows have, and the other one wrote over it.
      if (thing.isShared) return;
      if (gone !== null && (this.#ended.has(id) || this.#edited.has(id))) return;
      if (gone !== null && visit.id === null && this.#ended.size > 0) return;
      this.#isWrong(`${said} nowhere`);
      return;
    }
    if (places.length > 1) {
      // Sent once more from a device that had not heard of it.
      if (chats.length <= thing.sends - Math.min(held.length, 1)) return;
      if (chats.length <= thing.sends && this.#mayStay(thing)) return;
      if (chats.length <= 1 && (thing.isAsked || this.#mayHaveRun(thing))) return;
      // An Edit is undone by a program that starts anew: the chat has the message again.
      const isUndone = this.#ended.size > 0 || this.#startedAnew > 0;
      if (chats.length > 0 && chats.every((id) => this.#edited.has(id)) && isUndone) return;
      this.#isWrong(`${said} ${places.join(" and ")}`);
      return;
    }
    const at = chats[0] ?? held[0] ?? "";
    // omp ended before anything was said in it: the chat went on under another id.
    const of = this.world.chats.get(visit.id ?? "");
    if (of?.file.entries.every(({ message }) => message == null)) return;
    if (!thing.isShared && visit.id !== null && !at.startsWith(visit.id))
      this.#isWrong(`${said} ${places[0]}, not in ${visit.id}`);
  }
}

const isWritten = ({ chat, shown }: { readonly chat: string; readonly shown: Shown }): boolean =>
  chat === "new chat of browser" && (shown.text !== "" || everyName(shown).size > 0);

/** Whether two are of one box: of one chat, or of the one a device has for the new chat not begun. */
function isSameBox(
  one: { readonly visit: Visit; readonly newOn: string | null },
  other: { readonly visit: Visit; readonly newOn: string | null },
): boolean {
  if (one.visit === other.visit) return true;
  if (one.visit.chat !== null && one.visit.chat === other.visit.chat) return true;
  if (one.newOn !== null || other.newOn !== null) return one.newOn === other.newOn;
  return one.visit.id !== null && one.visit.id === other.visit.id;
}
const everyName = ({ text, pictures, files }: Shown): Set<string> =>
  new Set([...namesIn(text), ...pictures, ...files]);
const sameShown = (one: Shown, other: Shown): boolean =>
  one.text === other.text &&
  one.pictures.join() === other.pictures.join() &&
  one.files.join() === other.files.join();

/** As few steps as still go wrong. */
export async function shortest(
  plan: Plan,
  goesWrong: (plan: Plan) => Promise<boolean>,
): Promise<Plan> {
  let least = plan;
  for (let size = Math.ceil(plan.steps.length / 2); size >= 1; size = Math.floor(size / 2)) {
    for (let at = 0; at < least.steps.length; ) {
      const steps = [...least.steps.slice(0, at), ...least.steps.slice(at + size)];
      const less = { ...least, steps };
      if (await goesWrong(less)) least = less;
      else at += size;
    }
  }
  for (const less of [
    { ...least, phone: false },
    { ...least, isPad: false },
    { ...least, browser: false },
    { ...least, window: false },
    { ...least, chats: 0 },
    { ...least, chats: 1 },
    { ...least, isReadyAhead: false },
    { ...least, isListFull: false },
  ])
    if ((less.phone || less.browser || less.window) && (await goesWrong(less))) least = less;
  return least;
}
