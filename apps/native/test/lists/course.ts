/**
 * A random course for the lists of chats: a machine with a few chats, a phone and a browser, and what happens to them. On
 * the way no row goes back to what it was, goes away and comes, or stands twice; at rest each page shows what a page
 * opened at that moment shows, and what the chats' files and programs say, and what was said is in one chat, once.
 */
import { ChatSessionPort, type ThreadId } from "@omp-app/contracts";
import { type Clock, numbers, whose } from "../pages/clock";
import type { Json } from "../pages/omp";
import {
  Browser,
  newDevices,
  type Page,
  Phone,
  type Row,
  renamedInChat,
  type Section,
} from "./page";
import { sessionDisplayTitle } from "./parts";
import { type Chat, World } from "./world";

/** What can happen, and how often against the others; */
const STEPS = {
  "a chat goes on": 16,
  "the page is left alone": 3,
  "opens a chat": 6,
  "begins a chat": 5,
  "says something": 5,
  "goes back to the list": 4,
  "omp names a chat": 5,
  renames: 5,
  pins: 5,
  "makes an agent or a chat": 4,
  deletes: 3,
  "stops the reply": 2,
  "pauses or goes on": 3,
  searches: 2,
  "omp in a terminal": 4,
  "a chat moves to a new file": 1,
  "a chat asks": 3,
  answers: 3,
  "a helper starts or ends": 3,
  "stops a chat's program": 1,
  "a chat's program ends": 1,
  drops: 6,
  "loses the network": 2,
  "stands still": 2,
  "has a slow line": 2,
  "is left or comes back": 3,
  "is started anew": 3,
  "the server is started anew": 2,
  "the server ends at any moment": 2,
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
  readonly browser: boolean;
  /** How many chats there are as it begins. */
  readonly chats: number;
  /** Many more chats than a list's first page holds, from before. */
  readonly hasMany: boolean;
  readonly hasLarge: boolean;
  readonly isReadyAhead: boolean;
  readonly filesLate: boolean;
  /** How long the lists take to be read, at most. */
  readonly readsMs: number;
  readonly steps: readonly Step[];
}

const WAITS = [0, 4, 16, 60, 150, 320, 700, 1_500, 4_000];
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
    phone: pages < 0.7,
    browser: pages > 0.3,
    chats: Math.floor(next() * 5),
    hasMany: next() < 0.03,
    hasLarge: next() < 0.25,
    isReadyAhead: next() < 0.5,
    filesLate: next() < 0.15,
    readsMs: pick([4, 12, 12, 60, 400], next()) as number,
    steps: Array.from({ length: 5 + Math.floor(next() * 40) }, () => ({
      what: pick(all, next()) as What,
      after: pick(WAITS, next()) as number,
      by: next(),
      also: next(),
    })),
  };
}

/** Until every page has read all it reads by itself after an outage, and sent what it could not send before (60 s). */
const RESTS_MS = 75_000;
/** So many that a list's first page (50) does not hold them all. */
const MANY = 60;
/** What a row says of a chat it knows no name of. */
const WORDS = ["New chat", "Untitled chat"];

/** What a person or omp did to a chat, in the order it was done: what a page may show goes through it one way. */
class Told {
  /** What the person called it. */
  readonly called: string[] = [];
  /** Where it belonged. */
  readonly sections: Section[] = ["Chats"];
  isAgent = false;
  isPinned = false;
  /** Presses whose answer is not known. */
  readonly open = new Set<string>();
  /** Two did something to it at once, or it was not done: which came last nobody can say. */
  isMixed = false;
  isDeleted = false;
  /**
   * Its turn or its program was ended: what is said right after goes on as the same turn here, and as another program
   * starts the server says for a moment that it works, and that it does not.
   */
  hasEnded = false;
  /** The chat it goes on as: the server takes what is asked of this one for that one's. */
  goesOnAs: Told | null = null;
  /** When it was last made an agent, or a chat. */
  movedAt = Number.NEGATIVE_INFINITY;
  /** How often omp in a terminal wrote to it. */
  written = 0;
  /** A reply was stopped in it: what was said first may never have come into the chat. */
  isStopped = false;
  /** Its program was ended, or it was deleted: what was said and not written yet went with it. */
  loses = false;

  get section(): Section {
    return this.isAgent ? "Agents" : this.isPinned ? "Pinned" : "Chats";
  }
}

type Front = NonNullable<Page["front"]>;
interface Said {
  readonly text: string;
  readonly at: number;
  readonly page: Page;
  /** The run of the page it was said in, and how often that had gone on to something else by then. */
  readonly run: number;
  readonly visits: number;
  readonly chat: Front;
}

/** What a page showed of a chat so far. */
interface Seen {
  name: number;
  section: number;
  isAway: boolean;
  /** The turn it showed as going on last, and whether it was told since that it rests. */
  turn: number;
  rested: boolean;
}

export class Course {
  readonly story: string[] = [];
  readonly wrong: string[] = [];
  readonly world: World;
  readonly #pages: Page[] = [];
  readonly #seen = new Map<Page, Map<string, Seen>>();
  readonly #told = new Map<string, Told>();
  /** When each page was started, and when its line was lost last. */
  readonly #begun = new Map<Page, number>();
  /** How many turns each chat had, and whether one goes on. */
  readonly #turns = new Map<string, { count: number; runs: boolean }>();
  /** The same of a chat that had no name yet to know it by. */
  #isNewStopped = false;
  /** What was said, when and where. */
  #said: Said[] = [];
  /** The new chats that are to be agents, until they have their id. */
  readonly #beginAsAgents = new Set<Front>();
  /** What omp in a terminal does is not told to anyone: the lists have it when they are read next. */
  #hasUntold = false;
  #serial = 0;
  readonly #next: () => number;

  constructor(
    readonly clock: Clock,
    readonly plan: Plan,
    folder: string,
  ) {
    newDevices();
    this.world = new World(clock, folder, plan.hasLarge);
    this.world.isReadyAhead = plan.isReadyAhead;
    this.world.filesLate = plan.filesLate;
    this.#next = numbers(plan.seed + 77);
    this.world.readsMs = () => 1 + Math.floor(this.#next() * plan.readsMs);
    this.world.hasEnded = () => {
      this.#lineIsPoor();
      this.#tells("the server ends");
      this.#servesIn(400);
    };
    this.world.tells = (what) => this.#tells(what);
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
  #word(kind: string): string {
    this.#serial += 1;
    return `${kind} ${this.#serial}`;
  }
  #of(id: string): Told {
    const told = this.#told.get(id) ?? new Told();
    this.#told.set(id, told);
    return told;
  }

  async runs(): Promise<void> {
    const { phone, browser, chats, steps, hasLarge } = this.plan;
    const { world } = this;
    for (let at = 0; at < chats; at += 1) {
      const chat = world.newChat(at === 2 ? world.other : world.work);
      const said = (role: string, text: string) =>
        chat.file.add(chat.file.end, {
          type: "message",
          message: { role, content: [{ type: "text", text }], timestamp: this.clock.now },
        });
      said("user", this.#word("old"));
      said("assistant", hasLarge && at < 2 ? "long ".repeat(600) : "r");
      chat.file.makes();
      chat.file.write();
      if (at === 1) this.#names(chat, this.#word("named"));
      await this.clock.passes(2_000);
    }
    if (this.plan.hasMany)
      for (let at = 0; at < MANY; at += 1) {
        // Written days before those the course is about.
        const chat = world.newChat(world.work);
        world.saysInTerminal(chat, this.#word("old"), this.clock.now - (at + 1) * 86_400_000);
      }
    await world.serves();
    if (phone) this.#pages.push(new Phone(world, "phone"));
    if (browser) this.#pages.push(new Browser(world, "browser"));
    for (const page of this.#pages) this.#starts(page);
    await this.clock.passes(1_500);
    for (const step of steps) {
      await this.clock.passes(step.after);
      if (this.wrong.length > 0) break;
      await this.#does(step);
      await this.clock.rests();
      if (this.wrong.length > 0) break;
    }
    if (this.wrong.length === 0) await this.#compares();
    await this.#closes();
  }

  #starts(page: Page): void {
    this.#seen.set(page, new Map());
    this.#begun.set(page, this.clock.now);
    page.starts();
  }
  #serverSince = Number.NEGATIVE_INFINITY;
  #servesIn(ms: number): void {
    this.#serverSince = this.clock.now + ms;
    // Whichever page's call it ended in.
    whose.exit(() => setTimeout(() => void this.world.serves(), ms));
  }

  async #closes(): Promise<void> {
    this.#seen.clear();
    for (const page of this.#pages) page.ends();
    this.world.server?.ends(false);
    for (const { omp } of this.world.chats.values()) omp?.dies();
    await this.clock.passes(1_000);
    await this.world.server?.written();
    this.clock.clears();
    this.clock.reading = 0;
  }

  /** omp gives a chat a name. */
  #names(chat: Chat, title: string): void {
    const isNamed = chat.omp?.alive
      ? chat.omp.isNamed(title, "auto")
      : chat.file.named(title, "auto");
    if (isNamed) chat.called.push(title);
  }

  /** A name's place among all the chat had: none comes after a later one. */
  #placeOf(chat: Chat, name: string): number {
    if (WORDS.includes(name)) return 0;
    const byOmp = chat.called.indexOf(name);
    if (byOmp !== -1) return 2 + byOmp;
    const byHim = this.#of(chat.id).called.indexOf(name);
    if (byHim !== -1) return 1_000 + byHim;
    // Its own page knows what was said first in it before omp has it.
    if (name === chat.first) return 1;
    const { isStopped, hasEnded } = this.#of(chat.id);
    const mayBeFirst = chat.first === null || isStopped || hasEnded || this.#isNewStopped;
    if (mayBeFirst && /^(first|word)/.test(name)) return 1;
    // A page that has just begun names a chat it knows nothing of by what is said in it there.
    const hasBegun = [...this.#begun.values(), this.#serverSince].some(
      (at) => this.clock.now - at < 15_000,
    );
    // And an older omp keeps the first message to itself when the server that sent it has gone.
    return (hasBegun || this.plan.filesLate) && /^word/.test(name) ? 1 : -1;
  }

  // -- while it runs

  #looks(): void {
    for (const chat of this.world.chats.values()) {
      const turns = this.#turns.get(chat.id) ?? { count: 0, runs: false };
      const runs = chat.omp?.alive === true && chat.omp.running;
      if (runs && !turns.runs) turns.count += 1;
      turns.runs = runs;
      this.#turns.set(chat.id, turns);
    }
    for (const begun of this.#beginAsAgents) {
      if (begun.threadId === null) continue;
      this.#beginAsAgents.delete(begun);
      const told = this.#of(begun.threadId);
      told.isAgent = true;
      told.sections.push("Agents");
      told.movedAt = this.clock.now;
    }
    const isPoor = this.#pages.some(({ way }) => way.still || way.off || way.slow);
    if (isPoor || this.plan.readsMs > 100) this.#lineIsPoor();
    for (const [page, seen] of this.#seen) this.#looksAt(page, seen);
  }

  readonly #drawn = new Map<Page, string>();
  #looksAt(page: Page, seen: Map<string, Seen>): void {
    const { rows, inbox } = page.now;
    if (process.env.TRACE !== undefined) {
      const drawn = rows
        .map(({ section, id, name, mark }) => `${section[0]} ${id} "${name}" ${mark ?? "-"}`)
        .join(", ");
      if (this.#drawn.get(page) !== drawn) this.#tells(`   ${page.name}: ${drawn}`);
      this.#drawn.set(page, drawn);
    }
    const there = new Set<string>();
    for (const row of rows) {
      if (there.has(row.id)) this.#isWrong(`${page.name} shows ${row.id} twice`);
      there.add(row.id);
      const chat = this.world.chats.get(row.id);
      if (chat === undefined) {
        this.#isWrong(`${page.name} shows ${row.id}, which is no chat`);
        continue;
      }
      this.#looksAtRow(page, seen, chat, row);
    }
    if (page.words === "") {
      for (const [id, was] of seen) if (!there.has(id)) was.isAway = true;
      this.#looksAtOrder(page, rows);
    }
    const news = inbox.find(
      ({ threadId, state }) => state !== "waiting" && threadId === page.inView,
    );
    if (news !== undefined && this.#of(news.threadId).goesOnAs === null)
      this.#isWrong(`${page.name} says news of ${news.threadId}, which is in front`);
  }

  readonly #orders = new Map<string, { before: boolean; changes: number; from: number }>();
  /** Two chats at rest change places when one of them did something, and not there and back for nothing. */
  #looksAtOrder(page: Page, rows: readonly Row[]): void {
    const did = (id: string) => (this.#turns.get(id)?.count ?? 0) + this.#of(id).written;
    const rest = rows.filter(({ mark }) => mark === null);
    for (const [at, one] of rest.entries())
      for (const other of rest.slice(at + 1)) {
        if (one.section !== other.section || one.section === "Agents") continue;
        // One stopped before omp had what was said, or that goes on as another, has done less than it looked like.
        if ([one, other].some(({ id }) => this.#of(id).hasEnded || this.#of(id).goesOnAs !== null))
          continue;
        const [a, b] = [one.id, other.id].sort() as [string, string];
        const key = `${page.name}${page.run} ${a} ${b}`;
        const before = a === one.id;
        const was = this.#orders.get(key);
        const now = did(a) + did(b);
        if (was === undefined) this.#orders.set(key, { before, changes: 0, from: now });
        else if (was.before !== before) {
          Object.assign(was, { before, changes: was.changes + 1 });
          // One may be told of late, and two that end together come in either order.
          if (was.changes > now - was.from + 2)
            this.#isWrong(`${page.name}: ${a} and ${b} change places there and back`);
        }
      }
  }

  /**
   * A press on an agent is held half a second past its answer; when the line stops between the two, or the server is slow
   * to read, the news of it comes later than that, and the row is back for a while.
   */
  #lineIsPoor(): void {
    for (const told of this.#told.values())
      if (this.clock.now - told.movedAt < 2_500) told.isMixed = true;
  }

  #looksAtRow(page: Page, seen: Map<string, Seen>, chat: Chat, row: Row): void {
    const told = this.#of(chat.id);
    const turns = this.#turns.get(chat.id) ?? { count: 0, runs: false };
    const was = seen.get(chat.id) ?? {
      name: 0,
      section: 0,
      isAway: false,
      turn: -1,
      rested: false,
    };
    const isFirst = !seen.has(chat.id);
    seen.set(chat.id, was);
    const who = `${page.name}: ${chat.id}`;
    // One of another folder stands there while it does something.
    // The last of a first page leaves it when another comes above, and is back when one goes.
    const isOurs = chat.folder === this.world.work && !this.plan.hasMany;
    // An agent made a chat before any list had it has no row until one has.
    const isMoved = this.clock.now - told.movedAt < 3_000;
    if (was.isAway && isOurs && page.words === "" && !told.isMixed && !isMoved)
      this.#isWrong(`${who} went away and came back`);
    was.isAway = false;

    const name = this.#placeOf(chat, row.name);
    const isNew = chat.first === null || this.clock.now - this.#serverSince < 5_000;
    if (name === -1) this.#isWrong(`${who} is called "${row.name}", which nobody named it`);
    // One whose first message was lost with its program has none, and a server that has just come does not know it.
    else if (name < was.name && !told.isMixed && !(name === 0 && was.name === 1 && isNew))
      this.#isWrong(`${who} went back to the name "${row.name}"`);
    was.name = name;

    if (!told.isMixed) {
      const from = isFirst ? 0 : was.section;
      const section = told.sections.indexOf(row.section, from);
      if (section === -1) this.#isWrong(`${who} went back to ${row.section}`);
      else was.section = section;
    }

    if (row.mark === "running") {
      // What is asked of a chat that went on as another is asked of that one.
      // And a slow read of the running chats can come after the news of its rest.
      const isKnown =
        told.goesOnAs === null && !told.hasEnded && !this.#isNewStopped && this.plan.readsMs <= 100;
      if (was.rested && was.turn === turns.count && isKnown)
        this.#isWrong(
          turns.runs
            ? `${who} was shown at rest within a turn`
            : `${who} works again after it was shown at rest`,
        );
      // Its page may not have heard yet that the one it shows is over, and another goes on.
      if (was.rested || was.turn === -1) was.turn = turns.count;
      was.rested = false;
    } else if (row.mark === null && was.turn !== -1) was.rested = true;
  }

  // -- what the person does

  /** Something pressed at a chat's row: `isDone` once the server has it. */
  #presses(page: Page, id: string, kind: string, run: () => Promise<unknown>): void {
    const told = this.#of(id);
    if ([...told.open].some((other) => other !== `${page.name} ${kind}`)) told.isMixed = true;
    const press = `${page.name} ${kind}`;
    told.open.add(press);
    void Promise.resolve(run()).then(
      () => {
        told.open.delete(press);
        if (kind === "agent") told.movedAt = this.clock.now;
      },
      (why: unknown) => {
        told.open.delete(press);
        told.isMixed = true;
        this.#tells(`${page.name} says: ${why instanceof Error ? why.message : String(why)}`);
      },
    );
  }

  /** Pressed on a page that did not know yet what another did: they mix. */
  #isUpToDate(page: Page, row: Row): void {
    const told = this.#of(row.id);
    if (told.section !== row.section || this.clock.now - (this.#begun.get(page) ?? 0) < 2_000)
      told.isMixed = true;
  }

  /** The chats a page has a row of, that a person could press on. */
  #rowOf(page: Page, by: number): Row | undefined {
    return pick(
      page.rows.filter(({ id }) => {
        const chat = this.world.chats.get(id);
        return chat?.isThere === true && !this.#of(id).isDeleted;
      }),
      by,
    );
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
    switch (what) {
      case "the page is left alone":
        await this.clock.passes(6_000);
        return;
      case "a chat goes on":
        for (const { omp } of omps)
          for (let at = 0; at < 4; at += 1) omp?.goesOn((by * (at + 3) * 7) % 1);
        return;
      case "opens a chat": {
        const row = pick(page.rows, by);
        if (row === undefined || page.front?.threadId === row.id) return;
        this.#tells(`${page.name} opens ${row.id}`);
        page.opens(row.id);
        return;
      }
      case "begins a chat": {
        const text = this.#word("first");
        this.#tells(`${page.name} begins a chat with "${text}"`);
        page.opens(null);
        await this.clock.passes(pick(WAITS, more) as number);
        if (by < 0.2 && page.front?.threadId === null) {
          this.#tells("  as a persistent agent");
          page.front.beginsPersistent = true;
          this.#beginAsAgents.add(page.front);
        }
        this.#says(page, text);
        return;
      }
      case "searches": {
        const words = page.words === "" ? (pick(["first", "omp", "old", "his"], by) as string) : "";
        this.#tells(`${page.name} searches "${words}"`);
        page.searches(words);
        return;
      }
      case "omp in a terminal": {
        const chat = pick(
          [...world.chats.values()].filter((each) => each.isThere && each.omp?.alive !== true),
          by,
        );
        this.#hasUntold = true;
        if (chat === undefined || more < 0.2) {
          const begun = world.newChat(world.work);
          const text = this.#word("first");
          this.#tells(`omp in a terminal begins ${begun.id} with "${text}"`);
          world.saysInTerminal(begun, text);
          return;
        }
        const told = this.#of(chat.id);
        if (more < 0.4) {
          told.isPinned = !told.isPinned;
          told.sections.push(told.section);
          // Which page knows of it, and when, depends on what else happens.
          told.isMixed = true;
          this.#tells(`omp in a terminal ${told.isPinned ? "pins" : "unpins"} ${chat.id}`);
          world.pinsInTerminal(chat.id, told.isPinned);
        } else if (more < 0.6) {
          const title = this.#word("omp's");
          this.#tells(`omp in a terminal names ${chat.id} "${title}"`);
          this.#names(chat, title);
          told.isMixed = true;
        } else {
          this.#tells(`omp in a terminal writes in ${chat.id}`);
          told.written += 1;
          world.saysInTerminal(chat, this.#word("word"));
        }
        return;
      }
      case "a chat moves to a new file": {
        const chat = pick(
          // omp sees that its file is another's as it writes to it.
          omps.filter(
            ({ omp, isThere }) =>
              isThere &&
              omp?.running === true &&
              omp.open === null &&
              // Not while a server takes its program over.
              this.clock.now - this.#serverSince > 3_000,
          ),
          by,
        );
        if (chat === undefined) return;
        const to = world.moves(chat);
        this.#tells(`${chat.id} goes on as ${to.id}`);
        const [was, is] = [this.#of(chat.id), this.#of(to.id)];
        if (was.open.size > 0) Object.assign(is, { isMixed: true });
        is.called.push(...was.called);
        // What a page knew it by is what was said in it as it was the other chat.
        is.isStopped = true;
        was.isStopped = true;
        // What was pressed on it just now may reach either.
        if (was.open.size > 0) was.isMixed = true;
        was.goesOnAs = is;
        if (was.isAgent) {
          is.isAgent = true;
          is.sections.push("Agents");
          is.movedAt = this.clock.now;
          was.isAgent = false;
          was.sections.push(was.section);
        }
        return;
      }
      case "says something": {
        if (page.front === null) return;
        const text = this.#word("word");
        this.#tells(`${page.name} says "${text}" in ${page.front.threadId}`);
        this.#says(page, text);
        return;
      }
      case "goes back to the list":
        if (page.front === null) return;
        this.#tells(`${page.name} goes back to the list`);
        page.goesBack();
        return;
      case "omp names a chat": {
        const chat = pick(
          omps.filter(({ first }) => first !== null),
          by,
        );
        if (chat === undefined) return;
        const title = this.#word("omp's");
        this.#tells(`omp names ${chat.id} "${title}"`);
        this.#names(chat, title);
        return;
      }
      case "renames": {
        const row = this.#rowOf(page, by);
        if (row === undefined || !page.can(row.id)) return;
        const name = this.#word("his");
        this.#tells(`${page.name} renames ${row.id} "${name}"`);
        for (let told: Told | null = this.#of(row.id); told !== null; told = told.goesOnAs) {
          told.called.push(name);
          if (told.goesOnAs !== null) told.isMixed = true;
        }
        const inChat = page.front?.threadId === row.id && more < 0.5;
        this.#presses(page, row.id, "name", () =>
          inChat ? renamedInChat(page, row.id, name) : page.renames(row.id, name),
        );
        return;
      }
      case "pins": {
        const row = this.#rowOf(page, by);
        if (row === undefined || !page.can(row.id) || row.section === "Agents") return;
        this.#isUpToDate(page, row);
        const pinned = row.section !== "Pinned";
        this.#tells(`${page.name} ${pinned ? "pins" : "unpins"} ${row.id}`);
        const told = this.#of(row.id);
        told.isPinned = pinned;
        told.sections.push(told.section);
        this.#presses(page, row.id, "pin", () => page.pins(row.id, pinned));
        return;
      }
      case "makes an agent or a chat": {
        const row = this.#rowOf(page, by);
        if (row === undefined) return;
        const isAgent = row.section !== "Agents";
        this.#isUpToDate(page, row);
        this.#tells(`${page.name} makes ${row.id} ${isAgent ? "an agent" : "a chat"}`);
        const told = this.#of(row.id);
        told.isAgent = isAgent;
        told.sections.push(told.section);
        told.movedAt = this.clock.now;
        this.#presses(page, row.id, "agent", () => page.moves(row.id, isAgent));
        return;
      }
      case "deletes": {
        const row = this.#rowOf(page, by);
        if (row === undefined || !page.can(row.id)) return;
        this.#tells(`${page.name} deletes ${row.id}`);
        this.#deletes(page, row.id);
        return;
      }
      case "stops the reply":
        if (page.front === null) return;
        this.#tells(`${page.name} stops the reply in ${page.front.threadId}`);
        if (page.front.threadId === null) this.#isNewStopped = true;
        else Object.assign(this.#of(page.front.threadId), { isStopped: true, hasEnded: true });
        page.stopsReply();
        return;
      case "pauses or goes on": {
        const { front } = page;
        if (front?.threadId == null) return;
        const isPaused = world.chats.get(front.threadId)?.omp?.pausedAt != null;
        this.#tells(`${page.name} ${isPaused ? "goes on with" : "pauses"} ${front.threadId}`);
        this.#of(front.threadId).hasEnded = true;
        page.does((chat) => (isPaused ? chat.resume() : chat.pause()));
        return;
      }
      case "a chat asks": {
        const chat = pick(
          omps.filter(({ omp }) => omp?.phase === "tool" && omp.open === null),
          by,
        );
        if (chat === undefined) return;
        this.#tells(`${chat.id} asks`);
        chat.omp?.asks();
        return;
      }
      case "answers": {
        const chat = pick(
          omps.filter(({ omp }) => omp?.open != null),
          by,
        );
        const open = chat?.omp?.open;
        if (chat === undefined || open == null) return;
        this.#tells(`${page.name} answers ${chat.id}`);
        page.as(() =>
          page.client
            .port(ChatSessionPort)
            .answer({
              threadId: chat.id as ThreadId,
              id: open.id,
              answer: { confirmed: true },
            } as never)
            .catch(page.fails),
        );
        return;
      }
      case "a helper starts or ends": {
        const chat = pick(omps, by);
        if (chat === undefined || this.clock.now - (chat.omp?.born ?? 0) < 1_000) return;
        this.#tells(`a helper of ${chat.id} starts or ends`);
        chat.omp?.helper(more);
        return;
      }
      case "stops a chat's program": {
        const chat = pick(omps, by);
        if (chat === undefined) return;
        this.#tells(`${page.name} stops the program of ${chat.id}`);
        Object.assign(this.#of(chat.id), { hasEnded: true, loses: true });
        page.stops(chat.id).catch(page.fails);
        return;
      }
      case "a chat's program ends": {
        const chat = pick(omps, by);
        if (chat === undefined || this.clock.now - (chat.omp?.born ?? 0) < 1_000) return;
        this.#tells(`the program of ${chat.id} ends`);
        Object.assign(this.#of(chat.id), { hasEnded: true, loses: true });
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
        this.#lineIsPoor();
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
      case "is started anew": {
        this.#tells(`${page.name} is started anew`);
        const front = page.front?.threadId ?? null;
        this.#seen.delete(page);
        // A device takes a moment to write down what is sent.
        const { now } = this.clock;
        this.#said = this.#said.filter((each) => each.page !== page || now - each.at > 50);
        page.ends();
        for (const told of this.#told.values())
          for (const press of [...told.open])
            if (press.startsWith(page.name)) {
              told.open.delete(press);
              told.isMixed = true;
            }
        await this.clock.passes(700);
        this.#starts(page);
        if (front !== null && by < 0.5) page.opens(front);
        return;
      }
      case "the server is started anew":
        if (world.server?.alive !== true) return;
        this.#tells("the server is started anew");
        world.endsIn = null;
        world.server.ends(by < 0.4);
        this.#lineIsPoor();
        this.#servesIn(Math.round(200 + more * 2_000));
        return;
      case "the server ends at any moment":
        if (world.server?.alive !== true || world.endsIn !== null) return;
        world.endsIn = 1 + Math.floor(by * 6);
        return;
    }
  }

  #says(page: Page, text: string): void {
    if (page.front === null) return;
    const { run, visits, front } = page;
    this.#said.push({ text, at: this.clock.now, page, run, visits, chat: front });
    page.sends(text);
  }

  #deletes(page: Page, id: string): void {
    const told = this.#of(id);
    told.isDeleted = true;
    told.loses = true;
    told.movedAt = this.clock.now;
    if (told.open.size > 0) told.isMixed = true;
    void page.deletes(id).catch((why: unknown) => {
      told.isDeleted = false;
      told.isMixed = true;
      this.#tells(`${page.name} says: ${why instanceof Error ? why.message : String(why)}`);
    });
  }

  // -- at rest

  async #compares(): Promise<void> {
    const { world } = this;
    this.#tells("all comes to rest");
    world.endsIn = null;
    for (const page of this.#pages) {
      Object.assign(page.way, { off: false, slow: false, still: false });
      page.goesOn();
      if (page.hidden) page.looksAway(false);
      if (page.words !== "") page.searches("");
      if (this.#hasUntold) page.loses();
    }
    await this.clock.passes(RESTS_MS);
    if (world.server?.alive !== true) this.#isWrong("the server did not come back");
    await this.#looksForWords();
    this.#hasSaid();
    if (this.wrong.length > 0) return;
    // What goes on writes on: which of those did so last is read with the next turn's end.
    const inOrder = ({ rows: of, ...others }: Record<string, unknown>) => {
      const all = of as string[];
      const goesOn = all.filter((row) => / \| (running|waiting|paused) \| /.test(row)).sort();
      return { ...others, rows: all.map((row) => (goesOn.includes(row) ? "" : row)), goesOn };
    };
    const asTold = ({ section, id, name, mark }: Row): string =>
      [section, id, this.#isNameless(id) ? "…" : name, mark].join(" | ");
    for (const page of this.#pages) {
      const fresh =
        page instanceof Phone ? new Phone(world, "new phone") : new Browser(world, "new browser");
      this.#pages.push(fresh);
      fresh.starts();
      const front = page.front?.threadId ?? null;
      if (front !== null) fresh.opens(front);
      await this.clock.passes(6_000);
      const { rows, dashboard, waiting, titles } = this.#truth();
      const named = new Set(titles.map((each) => each.split(" ")[0]));
      const [has, news] = [page.says(this.#isNameless), fresh.says(this.#isNameless)];
      this.#same(`${page.name} against one opened anew`, inOrder(has), inOrder(news));
      this.#same(
        `${page.name} against the machine`,
        {
          rows: page.rows.map(asTold).sort(),
          dashboard: has.dashboard,
          titles: (has.titles as string[]).filter((each) => named.has(each.split(" ")[0])),
        },
        { rows: this.plan.hasMany ? page.rows.map(asTold).sort() : rows, dashboard, titles },
      );
      // A search finds the older ones too, by the names they have now.
      for (const each of [page, fresh]) each.searches("1");
      const found = (on: Page) => {
        const { rows: of } = on.says(this.#isNameless);
        return { rows: (of as string[]).filter((row) => !row.includes(" | … | ")).sort() };
      };
      await this.clock.passes(6_000);
      this.#same(`a search on ${page.name}`, found(page), found(fresh));
      page.searches("");
      const waits = (ids: readonly string[]) => ({
        waiting: ids.filter((id) => id !== front).sort(),
      });
      this.#same(
        `the inbox of ${page.name}`,
        waits(
          page.now.inbox.filter(({ state }) => state === "waiting").map(({ threadId }) => threadId),
        ),
        waits(waiting),
      );
      fresh.ends();
      this.#pages.pop();
      if (this.wrong.length > 0) break;
    }
  }

  /** The chats and the boxes that hold words, each as often as it does. */
  #placesOf(text: string): readonly string[] {
    // One that goes on as another has the same messages.
    const chats = [...this.world.chats.values()].filter(({ id }) => !this.#of(id).goesOnAs);
    return [
      ...chats.flatMap((each) => Array<string>(each.times(text)).fill(each.id)),
      ...this.#pages.flatMap(({ name, box }) =>
        box.filter((words) => words === text).map(() => `a box of ${name}`),
      ),
      ...this.#pages.filter((page) => page.keeps(text)).map(({ name }) => `a kept box of ${name}`),
    ];
  }

  /** Words that stand nowhere are looked for in the chat they were said in: it is opened again. */
  async #looksForWords(): Promise<void> {
    for (const { text, page, chat } of this.#said) {
      if (this.#placesOf(text).length > 0 || chat.threadId === null) continue;
      if (this.#of(chat.threadId).loses) continue;
      this.#tells(`${page.name} looks for "${text}"`);
      page.opens(chat.threadId);
      await this.clock.passes(10_000);
      page.goesBack();
      await this.clock.passes(2_000);
    }
  }

  /** What was said is in one chat, once, or back in a box: where it was said, or where Stop was pressed. */
  #hasSaid(): void {
    const tolds = [...this.#told.values()];
    // One that goes on as another has the same messages.
    const chats = [...this.world.chats.values()].filter(({ id }) => !this.#of(id).goesOnAs);
    for (const { text, page, chat, run, visits } of this.#said) {
      const places = this.#placesOf(text);
      const times = places.length;
      if (times === 1) {
        // Where it was said, for one who stayed there.
        const has = chats.find(({ id }) => id === places[0]);
        const front = page.run === run && page.visits === visits ? page.front?.threadId : null;
        if (has !== undefined && front && !this.#of(front).goesOnAs && has.id !== front)
          this.#isWrong(`"${text}", said on ${page.name} in ${front}, is in ${has.id}`);
        continue;
      }
      // Of a chat left before it had an id nobody knows which one its words went to.
      const lost = chat.threadId === null ? tolds : [this.#of(chat.threadId)];
      if (times === 0 && lost.some(({ loses, goesOnAs }) => loses || goesOnAs !== null)) continue;
      const where = times === 0 ? "nowhere" : `in ${places.join(" and in ")}`;
      this.#isWrong(`"${text}", said on ${page.name}, is ${where}`);
    }
    // Each new chat's first words begin a chat of their own. (A page started anew goes on with the new chat it had.)
    for (const each of chats) {
      const begun = this.#said.filter(({ text }) => /^first/.test(text) && each.times(text) > 0);
      const runs = new Set(begun.map(({ page, run }) => `${page.name} ${run}`));
      if (begun.length === runs.size) continue;
      const texts = begun.map(({ text }) => `"${text}"`).join(" and ");
      this.#isWrong(`${texts}, each said in a new chat, are in one`);
    }
  }

  /**
   * An older omp has no file for a chat's name before its first reply, and nobody hears when it has one: its row says
   * what its page knew, until the turn is over.
   */
  readonly #isNameless = (id: string): boolean => {
    const chat = this.world.chats.get(id);
    // One whose first message was stopped is called by it where it was said, and by nothing elsewhere.
    if (chat?.first === null) return true;
    return chat?.isThere !== true || (this.plan.filesLate && chat.omp?.running === true);
  };

  #same(who: string, has: Json, should: Json): void {
    for (const key of Object.keys(should)) {
      const [one, other] = [has[key], should[key]].map((of) => JSON.stringify(of, null, 1));
      if (one !== other) this.#isWrong(`${who}, ${key}: ${one}\n  should be: ${other}`);
    }
  }

  /** What the lists have to say, by the files and the programs. */
  #truth(): {
    readonly rows: readonly string[];
    readonly dashboard: readonly number[];
    readonly waiting: readonly string[];
    /** What the running list calls those that have a name. */
    readonly titles: readonly string[];
  } {
    const { world } = this;
    const held = new Set((world.server?.registry.held() ?? []).map(({ threadId }) => threadId));
    const pinned = new Set(world.pinned);
    const counts = { running: 0, waiting: 0, paused: 0, idle: 0 };
    const rows: string[] = [];
    const waiting: string[] = [];
    const titles: string[] = [];
    for (const chat of world.chats.values()) {
      const { omp, file } = chat;
      const has = held.has(chat.id);
      // One whose program ended stays with the server for whoever comes back to it.
      const mark =
        !has || omp?.alive !== true
          ? null
          : omp.open !== null
            ? "waiting"
            : omp.pausedAt !== null
              ? "paused"
              : omp.running
                ? "running"
                : null;
      if (has) counts[mark ?? "idle"] += 1;
      if (mark === "waiting") waiting.push(chat.id);
      if (has && file.name !== null && !this.#isNameless(chat.id))
        titles.push(`${chat.id} "${sessionDisplayTitle(file.name.title)}"`);
      const isAgent = world.server?.book.has(chat.id) === true;
      // One without a file has a row while it works, or as an agent whose program the server holds.
      if (!chat.isThere && !(isAgent && has) && !(omp?.alive === true && omp.running)) continue;
      const isShown =
        chat.folder === world.work ||
        isAgent ||
        mark !== null ||
        this.#pages.some(({ front }) => front?.threadId === chat.id && has);
      if (!isShown) continue;
      const section = isAgent
        ? "Agents"
        : pinned.has(chat.id) && chat.folder === world.work
          ? "Pinned"
          : "Chats";
      const name = this.#isNameless(chat.id)
        ? "…"
        : file.name === null
          ? (chat.first ?? world.server?.runtime.firstPromptOf(chat.id) ?? "Untitled chat")
          : sessionDisplayTitle(file.name.title);
      rows.push([section, chat.id, name, mark].join(" | "));
    }
    return {
      rows: rows.sort(),
      waiting,
      titles: titles.sort(),
      dashboard: [counts.running, counts.waiting, counts.paused, counts.idle],
    };
  }
}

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
    { ...least, browser: false },
    { ...least, chats: 0 },
    { ...least, chats: 1 },
    { ...least, hasLarge: false },
    { ...least, isReadyAhead: false },
  ])
    if ((less.phone || less.browser) && (await goesWrong(less))) least = less;
  return least;
}
