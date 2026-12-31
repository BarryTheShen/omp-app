/**
 * A random course for the lists of chats: a machine with a few chats, a phone and a browser, and what happens to them. On
 * the way no row goes back to what it was, goes away and comes, or stands twice; at rest each page shows what a page
 * opened at that moment shows, and what the chats' files and programs say.
 */
import { ChatSessionPort, type ThreadId } from "@omp-app/contracts";
import { type Clock, numbers, whose } from "../pages/clock";
import type { Json } from "../pages/omp";
import { Browser, newDevices, type Page, Phone, type Row, type Section } from "./page";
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
  readonly hasLarge: boolean;
  readonly isReadyAhead: boolean;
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
    hasLarge: next() < 0.25,
    isReadyAhead: next() < 0.5,
    readsMs: pick([4, 12, 12, 60, 400], next()) as number,
    steps: Array.from({ length: 5 + Math.floor(next() * 40) }, () => ({
      what: pick(all, next()) as What,
      after: pick(WAITS, next()) as number,
      by: next(),
      also: next(),
    })),
  };
}

/** Until every page has read all it reads by itself after an outage. */
const RESTS_MS = 45_000;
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
  /** A reply was stopped in it: what was said first may never have come into the chat. */
  isStopped = false;

  get section(): Section {
    return this.isAgent ? "Agents" : this.isPinned ? "Pinned" : "Chats";
  }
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
    this.#next = numbers(plan.seed + 77);
    this.world.readsMs = () => 1 + Math.floor(this.#next() * plan.readsMs);
    this.world.hasEnded = () => {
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
  #servesIn(ms: number): void {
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
    const mayBeFirst = chat.first === null || this.#of(chat.id).isStopped || this.#isNewStopped;
    return mayBeFirst && /^(first|word)/.test(name) ? 1 : -1;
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
    for (const [id, was] of seen) if (!there.has(id)) was.isAway = true;
    const news = inbox.find(
      ({ threadId, state }) => state !== "waiting" && threadId === page.inView,
    );
    if (news !== undefined)
      this.#isWrong(`${page.name} says news of ${news.threadId}, which is in front`);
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
    const isOurs = chat.folder === this.world.work;
    if (was.isAway && isOurs && page.words === "" && !told.isMixed)
      this.#isWrong(`${who} went away and came back`);
    was.isAway = false;

    const name = this.#placeOf(chat, row.name);
    if (name === -1) this.#isWrong(`${who} is called "${row.name}", which nobody named it`);
    else if (name < was.name && !told.isMixed)
      this.#isWrong(`${who} went back to the name "${row.name}"`);
    was.name = name;

    if (!told.isMixed) {
      const from = isFirst ? 0 : was.section;
      const section = told.sections.indexOf(row.section, from);
      if (section === -1) this.#isWrong(`${who} went back to ${row.section}`);
      else was.section = isFirst ? told.sections.lastIndexOf(row.section) : section;
    }

    if (row.mark === "running") {
      if (was.rested && was.turn === turns.count)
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
      () => told.open.delete(press),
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
        page.does((chat) => chat.send(text));
        return;
      }
      case "says something": {
        if (page.front === null) return;
        const text = this.#word("word");
        this.#tells(`${page.name} says "${text}" in ${page.front.threadId}`);
        page.does((chat) => chat.send(text));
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
        this.#of(row.id).called.push(name);
        this.#presses(page, row.id, "name", () => page.renames(row.id, name));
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
        else this.#of(page.front.threadId).isStopped = true;
        page.does((chat) => chat.stop());
        return;
      case "pauses or goes on": {
        const { front } = page;
        if (front?.threadId == null) return;
        const isPaused = world.chats.get(front.threadId)?.omp?.pausedAt != null;
        this.#tells(`${page.name} ${isPaused ? "goes on with" : "pauses"} ${front.threadId}`);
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
        page.stops(chat.id).catch(page.fails);
        return;
      }
      case "a chat's program ends": {
        const chat = pick(omps, by);
        if (chat === undefined || this.clock.now - (chat.omp?.born ?? 0) < 1_000) return;
        this.#tells(`the program of ${chat.id} ends`);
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
      case "is started anew": {
        this.#tells(`${page.name} is started anew`);
        const front = page.front?.threadId ?? null;
        this.#seen.delete(page);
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
        this.#servesIn(Math.round(200 + more * 2_000));
        return;
      case "the server ends at any moment":
        if (world.server?.alive !== true || world.endsIn !== null) return;
        world.endsIn = 1 + Math.floor(by * 6);
        return;
    }
  }

  #deletes(page: Page, id: string): void {
    const told = this.#of(id);
    told.isDeleted = true;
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
    }
    await this.clock.passes(RESTS_MS);
    if (world.server?.alive !== true) this.#isWrong("the server did not come back");
    if (this.wrong.length > 0) return;
    // What goes on writes on: which of those did so last is read with the next turn's end.
    const inOrder = ({ rows: of, ...others }: Record<string, unknown>) => {
      const all = of as string[];
      const goesOn = all.filter((row) => / \| (running|waiting|paused) \| /.test(row)).sort();
      return { ...others, rows: all.map((row) => (goesOn.includes(row) ? "" : row)), goesOn };
    };
    for (const page of this.#pages) {
      const fresh =
        page instanceof Phone ? new Phone(world, "new phone") : new Browser(world, "new browser");
      this.#pages.push(fresh);
      fresh.starts();
      const front = page.front?.threadId ?? null;
      if (front !== null) fresh.opens(front);
      await this.clock.passes(6_000);
      const { rows, dashboard } = this.#truth();
      const [has, news] = [page.says(), fresh.says()];
      this.#same(`${page.name} against one opened anew`, inOrder(has), inOrder(news));
      this.#same(
        `${page.name} against the machine`,
        {
          rows: page.rows
            .map(({ section, id, name, mark }) => [section, id, name, mark].join(" | "))
            .sort(),
          dashboard: has.dashboard,
        },
        { rows, dashboard },
      );
      fresh.ends();
      this.#pages.pop();
      if (this.wrong.length > 0) break;
    }
  }

  #same(who: string, has: Json, should: Json): void {
    for (const key of Object.keys(should)) {
      const [one, other] = [has[key], should[key]].map((of) => JSON.stringify(of, null, 1));
      if (one !== other) this.#isWrong(`${who}, ${key}: ${one}\n  should be: ${other}`);
    }
  }

  /** What the lists have to say, by the files and the programs. */
  #truth(): { readonly rows: readonly string[]; readonly dashboard: readonly number[] } {
    const { world } = this;
    const held = new Set((world.server?.registry.held() ?? []).map(({ threadId }) => threadId));
    const pinned = new Set(world.pinned);
    const counts = { running: 0, waiting: 0, paused: 0, idle: 0 };
    const rows: string[] = [];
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
      if (!chat.isThere) continue;
      const isAgent = world.server?.book.has(chat.id) === true;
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
      const name =
        file.name === null
          ? (chat.first ?? world.server?.runtime.firstPromptOf(chat.id) ?? "Untitled chat")
          : sessionDisplayTitle(file.name.title);
      rows.push([section, chat.id, name, mark].join(" | "));
    }
    return {
      rows: rows.sort(),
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
