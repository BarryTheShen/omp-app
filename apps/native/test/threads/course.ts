/** One course for Workbench's threads: what happens, drawn from a seed, and what is wrong with what comes of it. */
import {
  ChatSessionPort,
  type ThreadId,
  type WorkThreadEntry,
  type WorkThreadId,
  type WorkThreadImageUpload,
  type WorkThreadSummary,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { isStandIn } from "../../../ui/src/panels/workbench/outbox";
import { outboxOf } from "../../../ui/src/panels/workbench/threads";
import { type Clock, numbers } from "../pages/clock";
import type { Json } from "../pages/omp";
import { newDevices } from "../pages/pages";
import { answerOf, Desk, newDesks, unsentOn } from "./page";
import { type Chat, World } from "./world";

export interface Step {
  readonly what: string;
  /** Milliseconds that go by before it. */
  readonly after: number;
  /** From 0 to 1, for what it chooses among. */
  readonly by: number;
  readonly also: number;
}
export interface Plan {
  readonly seed: number;
  readonly phone: boolean;
  readonly browser: boolean;
  readonly steps: readonly Step[];
}

/** One point. */
const PICTURE: WorkThreadImageUpload = {
  data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  mimeType: "image/png",
};

const WAITS = [0, 0, 5, 20, 45, 120, 400, 1_500, 7_000];

/** What may happen, and how often each. */
const WEIGHTS: Readonly<Record<string, number>> = {
  // The person.
  "opens a thread": 10,
  "goes back": 3,
  writes: 5,
  sends: 12,
  "says the same twice": 2,
  "sends a picture": 2,
  "both answer at once": 2,
  "begins a thread": 6,
  "begins one with the form": 2,
  answers: 10,
  "begins an answer": 5,
  "sends its answers": 5,
  "answers one by one": 4,
  "takes an answer back": 1,
  "puts a question away": 1,
  renames: 3,
  "closes or opens": 3,
  pins: 2,
  "says what a question needs": 1,
  // The agents.
  "an agent opens one": 4,
  "an agent opens one for another": 2,
  "an agent posts": 9,
  "an agent names it": 2,
  "an agent asks": 9,
  "an agent asks for a yes": 2,
  "an agent settles": 5,
  "an agent splits": 1,
  "an agent closes": 3,
  "an agent shares": 2,
  "a question goes ahead": 2,
  // Their chats.
  "a chat goes on": 6,
  "a chat is paused or goes on": 2,
  "a chat's program ends": 2,
  "a chat is summed up": 1,
  // Lines, devices and the server.
  drops: 9,
  "loses the network": 4,
  "stands still": 2,
  "has a slow line": 3,
  "is left or comes back": 3,
  "is started anew": 5,
  "the server is started anew": 3,
  "the server ends as it writes": 4,
  rests: 2,
};
/** What a person does in an open thread: with none open, he mostly opens one first. */
const IN_THREAD: ReadonlySet<string> = new Set([
  "writes",
  "sends",
  "says the same twice",
  "sends a picture",
  "both answer at once",
  "answers",
  "begins an answer",
  "sends its answers",
]);

const ONLY = process.env.ONLY?.split(",");
const NAMES = Object.keys(WEIGHTS).filter((name) => ONLY === undefined || ONLY.includes(name));
const TOTAL = NAMES.reduce((sum, name) => sum + (WEIGHTS[name] ?? 0), 0);

export function planOf(seed: number): Plan {
  const number = numbers(seed);
  const pages = number();
  const steps = Array.from({ length: 5 + Math.floor(number() * 16) }, (): Step => {
    let at = number() * TOTAL;
    const what = NAMES.find((name) => {
      at -= WEIGHTS[name] ?? 0;
      return at < 0;
    });
    return {
      what: what ?? "sends",
      after: WAITS[Math.floor(number() * WAITS.length)] ?? 0,
      by: number(),
      also: number(),
    };
  });
  return { seed, phone: pages < 0.7, browser: pages > 0.35, steps };
}

const pick = <T>(of: readonly T[], by: number): T | undefined => of[Math.floor(by * of.length)];
const WORD = /\bw\d+\b/g;
const wordsIn = (text: string): string[] => text.match(WORD) ?? [];
const SAME = "yes please";

/** Where two pages show something else, each place in a few words. */
function othersIn(shows: unknown, should: unknown, at = "", most = 6): string[] {
  if (JSON.stringify(shows) === JSON.stringify(should)) return [];
  const isDeep = [shows, should].every((one) => typeof one === "object" && one !== null);
  if (!isDeep || (Array.isArray(shows) && shows.length !== (should as unknown[]).length)) {
    const short = (one: unknown): string => {
      const names = Array.isArray(one)
        ? one.map((each) => (each as { id?: string })?.id ?? each)
        : one;
      return String(JSON.stringify(names)).slice(0, 300);
    };
    return [`${at} ${short(shows)}, one opened anew ${short(should)}`];
  }
  const [left, right] = [shows, should] as Record<string, unknown>[];
  const names = new Set([...Object.keys(left ?? {}), ...Object.keys(right ?? {})]);
  return [...names]
    .flatMap((name) => othersIn(left?.[name], right?.[name], at === "" ? name : `${at}.${name}`))
    .slice(0, most);
}

/** What a page may not take back while it runs: what it showed once. */
class Watch {
  /** The entries of the open thread, by the thread. */
  #thread: string | null = null;
  readonly #entries = new Set<string>();
  /** How often each of the person's texts stood in it at most. */
  readonly #texts = new Map<string, number>();
  readonly #titles = new Map<string, number>();
  readonly #gone = new Set<string>();
  readonly #waited = new Set<string>();
  readonly #listed = new Set<string>();

  constructor(
    readonly desk: Desk,
    readonly course: Course,
  ) {}

  looks(wrong: (what: string) => void): void {
    const { desk } = this;
    const { view } = desk;
    if (view !== null && view.opened !== this.#thread) {
      this.#thread = view.opened;
      this.#entries.clear();
      this.#texts.clear();
    }
    if (view === null) this.#thread = null;
    else this.#reads(view.now.entries, wrong);
    this.#lists(wrong);
    this.#asks(wrong);
  }

  #reads(entries: readonly WorkThreadEntry[], wrong: (what: string) => void): void {
    const ids = new Set(entries.map(({ id }) => id));
    if (ids.size < entries.length) wrong("an entry stands twice");
    const texts = new Map<string, number>();
    for (const entry of entries)
      if ((entry.type === "message" || entry.type === "created") && entry.by.kind === "person")
        texts.set(entry.text, (texts.get(entry.text) ?? 0) + 1);
    for (const [text, count] of texts) {
      const most = this.course.sent.get(text)?.length ?? 1;
      if (count > most && entries[0]?.type === "created" && text !== "")
        wrong(`"${text}" stands ${count} times in its thread, and was sent ${most} times`);
    }
    for (const [text, count] of this.#texts)
      if ((texts.get(text) ?? 0) < count && !this.course.failed.has(text))
        wrong(`"${text}" stood in the thread and is gone`);
    for (const [text, count] of texts)
      this.#texts.set(text, Math.max(count, this.#texts.get(text) ?? 0));
    for (const id of this.#entries)
      if (!ids.has(id) && !isStandIn(id)) wrong(`entry ${id} stood in the thread and is gone`);
    for (const id of ids) this.#entries.add(id);
  }

  #lists(wrong: (what: string) => void): void {
    const threads = this.desk.list.list?.threads;
    if (threads === undefined) return;
    const ids = new Set<string>(threads.map(({ id }) => id));
    if (ids.size < threads.length) wrong("a thread stands twice in the list");
    for (const id of this.#listed)
      if (!ids.has(id) && !isStandIn(id)) wrong(`thread ${id} stood in the list and is gone`);
    for (const { id, title } of threads) {
      this.#listed.add(id);
      const at = this.course.namesOf(id).lastIndexOf(title);
      if (at === -1) continue;
      if (at < (this.#titles.get(id) ?? -1))
        wrong(`thread ${id} has its earlier name "${title}" again`);
      else this.#titles.set(id, at);
    }
    const names = threads.map(({ title }) => title);
    for (const title of this.course.begun.get(this.desk) ?? [])
      if (names.filter((one) => one === title).length !== 1)
        wrong(
          `the thread "${title}" was begun here and stands ${names.filter((one) => one === title).length} times in the list`,
        );
  }

  #isOpen(key: string): boolean {
    const threads = this.desk.list.list?.threads ?? [];
    return threads.some(({ id, state }) => key.startsWith(`${id}:`) && state === "open");
  }

  #asks(wrong: (what: string) => void): void {
    const { waiting } = this.desk;
    if (waiting === null) return;
    const now = new Set(waiting.map(({ key }) => key));
    for (const key of now)
      if (this.#gone.has(key) && this.course.isAnswered(key))
        wrong(`the answered question ${key} is asked again`);
    // One that went with its thread, which was closed, waits again with it until its answer is there.
    for (const key of this.#waited)
      if (!now.has(key) && (!this.#isOpen(key) || this.course.wasOpenedAgain(key)))
        this.#waited.delete(key);
      else if (!now.has(key) && this.course.isAnswered(key)) this.#gone.add(key);
    for (const key of now) this.#waited.add(key);
  }
}

export class Course {
  readonly story: string[] = [];
  readonly wrong: string[] = [];
  readonly world: World;
  readonly #desks: Desk[] = [];
  readonly #watches = new Map<Desk, Watch>();
  /** The messages that were sent, by their words, each with the page and the thread. */
  readonly sent = new Map<string, { readonly desk: Desk; readonly thread: string }[]>();
  /** Those that came back into their box. */
  readonly failed = new Set<string>();
  /** The threads each page began since it was started, by their title. */
  readonly begun = new Map<Desk, Set<string>>();
  /** Every name the course gives a thread, in their order. */
  /** Every word the person wrote and did not take back. */
  readonly #words = new Set<string>();
  /** The questions that ask for a yes to a plan. */
  readonly #plans = new Set<string>();
  /** Words sent with a picture. */
  readonly #pictures = new Set<string>();
  #serial = 0;
  readonly #began: number;

  constructor(
    readonly clock: Clock,
    readonly plan: Plan,
    folder: string,
  ) {
    newDevices();
    newDesks();
    this.world = new World(clock, folder, 2);
    this.#began = clock.now;
    clock.onBreath = () => this.#looks();
    this.world.hasEnded = () => {
      this.#tells("the server ends as it writes");
      this.#servesIn(2_000);
    };
  }

  /** Whether the server has the person's answer, or its chat's, to a question. */
  isAnswered(key: string): boolean {
    const [thread = "", ask = "", question = ""] = key.split(":");
    return this.world.store.askOf(thread, ask)?.answers.has(question) === true;
  }
  /** Closed and opened a moment ago: the page heard of both at once. */
  wasOpenedAgain(key: string): boolean {
    return Date.now() - (this.#turned.get(key.split(":")[0] ?? "") ?? 0) < 1_000;
  }
  /** When the person closed or opened each thread last. */
  readonly #turned = new Map<string, number>();

  #tells(what: string): void {
    this.story.push(`${String(this.clock.now - this.#began).padStart(7)}  ${what}`);
  }
  readonly #isWrong = (what: string): void => {
    this.wrong.push(what);
    this.#tells(`WRONG ${what}`);
  };

  #looks(): void {
    for (const [desk, watch] of this.#watches) {
      desk.draws();
      if (this.wrong.length === 0) watch.looks((what) => this.#isWrong(`${desk.name}: ${what}`));
    }
  }

  #servesIn(ms: number): void {
    setTimeout(() => void this.world.serves(), ms);
  }

  async runs(): Promise<void> {
    const { phone, browser, steps } = this.plan;
    await this.world.serves();
    const first = await this.#calls("chat-1", "thread_open", {
      title: this.#title(),
      kind: "task",
      text: "the first",
    });
    if (first === null) throw new Error("No thread");
    if (phone) this.#desks.push(new Desk(this.world, "phone", true, "chat-1" as ThreadId));
    if (browser) this.#desks.push(new Desk(this.world, "browser", false, "chat-1" as ThreadId));
    for (const desk of this.#desks) this.#starts(desk);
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

  #starts(desk: Desk): void {
    desk.starts();
    this.begun.set(desk, new Set());
    this.#watches.set(desk, new Watch(desk, this));
  }

  async #closes(): Promise<void> {
    this.#watches.clear();
    for (const desk of this.#desks) desk.ends();
    this.world.server?.ends();
    for (const { omp } of this.world.chats.values()) omp?.dies();
    await this.clock.passes(1_000);
    this.clock.clears();
    this.clock.reading = 0;
  }

  #word(): string {
    this.#serial += 1;
    const word = `w${this.#serial}`;
    this.#words.add(word);
    return word;
  }
  /** The names a thread had, in the order the server gave them. */
  namesOf(thread: string): readonly string[] {
    return this.world.posted.flatMap(({ thread: id, entry }) =>
      id === thread && entry.type === "title" ? [entry.title] : [],
    );
  }
  #title(): string {
    this.#serial += 1;
    const title = `name ${this.#serial}`;
    return title;
  }

  /** A thread begun on a page has another name from now on. */
  #isNamed({ title }: WorkThreadSummary): void {
    for (const titles of this.begun.values()) titles.delete(title);
  }

  /** A chat's agent calls a tool, and waits for the answer: the next server gives it when the one it asked ended. */
  async #calls(chat: string, tool: string, params: Json): Promise<string | null> {
    this.#serial += 1;
    const id = `call-${this.#serial}`;
    const { world } = this;
    for (let tries = 0; tries < 20; tries += 1) {
      const { server } = world;
      const answer = await server?.called(world.chats.get(chat) as Chat, { tool, params }, id);
      if (answer != null) {
        this.#learned.set(chat, [...(this.#learned.get(chat) ?? []), answer]);
        return answer;
      }
      if (this.#watches.size === 0) return null;
      await new Promise((goes) => setTimeout(goes, 500));
    }
    return null;
  }
  /** What a chat's agent was answered as it called its tools. */
  readonly #learned = new Map<string, readonly string[]>();
  #agent(chat: string, tool: string, params: Json): void {
    this.#tells(`${chat} calls ${tool} ${JSON.stringify(params)}`);
    void this.#calls(chat, tool, params).then((answer) => {
      if (answer?.startsWith("REFUSED") === true) this.#tells(`${tool}: ${answer}`);
    });
  }

  /** A thread and a chat that works in it. */
  #threadOf(by: number, also: number): readonly [WorkThreadSummary, string] | null {
    const { server } = this.world;
    if (server?.alive !== true) return null;
    const open = server.store.list().filter(({ state }) => state === "open");
    // Mostly one the person is in: that is where the two get in each other's way.
    const watched = open.filter(({ id }) => this.#desks.some((desk) => desk.view?.now.id === id));
    const thread = pick(watched.length > 0 && (by * 17) % 1 < 0.7 ? watched : open, by);
    if (thread === undefined) return null;
    const chat = pick(server.shares.chatsOf(thread), also);
    return chat === undefined ? null : [thread, chat];
  }

  #sends(desk: Desk, text: string): void {
    const thread = desk.view?.now.id;
    if (thread === undefined || text === "") return;
    this.sent.set(text, [...(this.sent.get(text) ?? []), { desk, thread }]);
  }

  async #does({ what, by, also }: Step): Promise<void> {
    const desk = pick(this.#desks, also) as Desk;
    const { world } = this;
    // What is off comes back by itself after a while, or most of a course would go by without its pages.
    for (const [at, one] of this.#desks.entries())
      if ((by * (at + 5) * 11) % 1 < 0.2) {
        if (one.way.off || one.way.slow) {
          Object.assign(one.way, { off: false, slow: false });
          this.#tells(`the line of ${one.name} is well again`);
        } else if (one.hidden) {
          this.#tells(`${one.name} comes back`);
          one.looksAway(false);
        }
      }
    const opens = what === "both answer at once" ? this.#desks : [desk];
    for (const one of IN_THREAD.has(what) && by < 0.9 ? opens : []) {
      if (one.view !== null) continue;
      const thread = pick(one.list.list?.threads ?? [], (by * 13) % 1);
      if (thread === undefined) continue;
      this.#tells(`${one.name} opens "${thread.title}" (${thread.id})`);
      one.opens(thread.id);
      await this.clock.passes(WAITS[Math.floor(((by * 41) % 1) * 7)] ?? 0);
    }
    const { view } = desk;
    // Another number for what else is chosen.
    const more = (also * 97) % 1;
    switch (what) {
      case "opens a thread": {
        const thread = pick(desk.list.list?.threads ?? [], by * 0.999);
        if (thread === undefined) return;
        this.#tells(`${desk.name} opens "${thread.title}" (${thread.id})`);
        desk.opens(thread.id);
        return;
      }
      case "goes back":
        if (view === null && desk.round === null) return;
        this.#tells(`${desk.name} goes back to the list`);
        desk.goesBack();
        return;
      case "writes": {
        if (view === null || !this.#mayWrite(desk, `reply:${view.now.id}`)) return;
        const word = this.#word();
        this.#tells(`${desk.name} writes "${word}"`);
        const [held, set] = view.now.box;
        desk.as(() => set(held === "" ? word : `${held} ${word}`));
        return;
      }
      case "sends": {
        if (view === null || !this.#mayWrite(desk, `reply:${view.now.id}`)) return;
        const word = this.#word();
        const [held, set] = view.now.box;
        desk.as(() => set(held === "" ? word : `${held} ${word}`));
        await this.clock.rests();
        this.#goes(desk);
        return;
      }
      case "sends a picture": {
        if (view === null || !this.#mayWrite(desk, `reply:${view.now.id}`)) return;
        const word = this.#word();
        const [held, set] = view.now.box;
        desk.as(() => set(held === "" ? word : `${held} ${word}`));
        await this.clock.rests();
        this.#pictures.add(word);
        this.#goes(desk, [PICTURE]);
        return;
      }
      case "both answer at once": {
        const asks = this.#desks.map((one) => [...(one.view?.cards ?? [])]);
        const both = asks[0]?.find(
          ([ask, { now }]) =>
            now.open.length > 0 &&
            asks.length === 2 &&
            this.#desks[0]?.view?.now.id === this.#desks[1]?.view?.now.id &&
            asks[1]?.some(([other, card]) => other === ask && card.now.open.length > 0),
        );
        const id = view?.now.id;
        if (both === undefined || id === undefined) return;
        const [ask] = both;
        const box = `answers:${id}:${ask}`;
        if (this.#desks.some((one) => !this.#mayWrite(one, box))) return;
        this.#wrote.set(box, { desk: null, run: 0, at: Date.now() });
        for (const one of this.#desks) {
          for (const { question } of one.view?.cards.get(ask)?.now.open ?? []) {
            const field = one.view?.cards.get(ask)?.now.open.find((of) => of.question === question);
            if (field === undefined) continue;
            for (const was of wordsIn(`${field.draft?.typed ?? ""} ${field.draft?.note ?? ""}`))
              this.#words.delete(was);
            const word = this.#word();
            this.#tells(`${one.name} begins to answer ${question} with "${word}"`);
            one.as(() =>
              field.becomes({ picked: [], typed: word, note: undefined, skipped: false }),
            );
            await this.clock.rests();
          }
          this.#answersGo(one, ask);
          await this.clock.passes(WAITS[Math.floor(also * 6)] ?? 0);
        }
        return;
      }
      case "says the same twice": {
        if (view === null || !this.#mayWrite(desk, `reply:${view.now.id}`)) return;
        if (view.now.box[0] !== "") return;
        for (let at = 0; at < 2; at += 1) {
          // Words of a card can come into the box between the two.
          if (view.now.box[0] !== "") return;
          desk.as(() => view.now.box[1](SAME));
          await this.clock.rests();
          this.#goes(desk);
          await this.clock.passes(WAITS[Math.floor(by * 6)] ?? 0);
        }
        return;
      }
      case "begins a thread":
      case "begins one with the form": {
        const word = this.#word();
        const isForm = what === "begins one with the form";
        const words = isForm || by < 0.5 ? `thread ${word}` : `thread ${word}\nand more`;
        this.#tells(`${desk.name} ${what}: ${JSON.stringify(words)}`);
        if (desk.list.list !== null) this.begun.get(desk)?.add(`thread ${word}`);
        desk.begins(words, isForm);
        return;
      }
      case "begins an answer":
      case "answers": {
        if (view === null) return;
        const [ask, card] = pick(
          [...view.cards].filter(([, { now }]) => now.open.length > 0),
          by,
        ) ?? [undefined, undefined];
        if (ask === undefined || card === undefined) return;
        if (!this.#mayWrite(desk, `answers:${view.now.id}:${ask}`)) return;
        const count = what === "answers" && more < 0.7 ? card.now.open.length : 1;
        for (let at = 0; at < count; at += 1) {
          const field = card.now.open[at];
          if (field === undefined) break;
          // Said again: his words stay words of his.
          const was = wordsIn(`${field.draft?.typed ?? ""} ${field.draft?.note ?? ""}`);
          for (const word of was) this.#words.delete(word);
          const word = this.#word();
          const draft =
            (by * 31) % 1 < 0.5
              ? { picked: [], typed: word, note: undefined, skipped: false }
              : {
                  picked: [this.#labelOf(field.question)],
                  typed: undefined,
                  note: word,
                  skipped: false,
                };
          this.#tells(`${desk.name} begins to answer ${field.question} with "${word}"`);
          desk.as(() => field.becomes(draft));
          await this.clock.rests();
        }
        if (what === "begins an answer") return;
        this.#answersGo(desk, ask);
        return;
      }
      case "sends its answers": {
        const [ask] =
          pick(
            [...(view?.cards ?? [])].filter(([, { now }]) => now.send !== null),
            by,
          ) ?? [];
        if (ask !== undefined && this.#mayWrite(desk, `answers:${view?.now.id}:${ask}`))
          this.#answersGo(desk, ask);
        return;
      }
      case "answers one by one": {
        if (desk.round === null) {
          this.#tells(`${desk.name} goes through the questions one by one`);
          desk.goesRound();
          return;
        }
        const { run } = desk.round;
        const item = run.getSnapshot()?.left[0];
        if (item?.kind !== "thread") return;
        const { asked } = item;
        const box = `answers:${asked.thread}:${asked.ask}`;
        if (!this.#mayWrite(desk, box)) return;
        const { typed = "", note = "" } = run.getSnapshot()?.drafts[item.key] ?? {};
        for (const word of wordsIn(`${typed} ${note}`)) this.#words.delete(word);
        const word = this.#word();
        const draft = { picked: [], typed: word, note: undefined, skipped: false };
        this.#tells(`${desk.name} answers ${asked.question.id} with "${word}" in its round`);
        desk.as(() => run.change(draft));
        // What is written is on the device within a second.
        await this.clock.passes(1_100);
        if (desk.round?.run === run) desk.as(() => run.answer(answerOf(draft)));
        // Until it has gone, he answers the same in no other place.
        this.#wrote.set(box, { desk: null, run: 0, at: Date.now() });
        return;
      }
      case "takes an answer back":
        if (desk.round?.run.getSnapshot()?.held == null) return;
        this.#tells(`${desk.name} takes its answer back`);
        desk.as(() => desk.round?.run.takeBack());
        return;
      case "puts a question away": {
        const item = desk.round?.run.getSnapshot()?.left[0];
        if (item?.kind !== "thread") return;
        this.#tells(`${desk.name} puts ${item.asked.question.id} away`);
        desk.as(() => desk.round?.run.putAway(Date.now() + 3_600_000));
        return;
      }
      case "says what a question needs": {
        const item = pick(desk.waiting ?? [], by);
        if (item?.kind !== "thread") return;
        const type = pick(["decide", "tell", "do"] as const, more) ?? "tell";
        this.#tells(`${desk.name} says that ${item.key} is to ${type}`);
        const { thread, ask, question } = item.asked;
        desk.as(() =>
          desk.client
            .port(WorkThreadsPort)
            .setQuestionType({ id: thread, ask, questionId: question.id, type })
            .catch(desk.fails),
        );
        return;
      }
      case "renames":
      case "closes or opens":
      case "pins": {
        const thread = pick(
          (desk.list.list?.threads ?? []).filter(({ id }) => !isStandIn(id)),
          by,
        );
        if (thread === undefined) return;
        if (what === "renames") {
          const title = this.#title();
          this.#tells(`${desk.name} names ${thread.id} "${title}"`);
          this.#isNamed(thread);
          desk.edits((edits) => edits.rename(thread.id, title));
          return;
        }
        if (what === "pins") {
          const pinned = thread.pinnedAt === undefined;
          this.#tells(`${desk.name} ${pinned ? "pins" : "unpins"} ${thread.id}`);
          desk.edits((edits) => edits.pin(thread.id, pinned));
          return;
        }
        const state = thread.state === "closed" ? "open" : "closed";
        this.#tells(`${desk.name} sets ${thread.id} ${state}`);
        this.#turned.set(thread.id, Date.now());
        desk.edits((edits) => edits.setState(thread.id, state));
        return;
      }
      case "an agent opens one":
        this.#agent("chat-1", "thread_open", { title: this.#title(), kind: "bug", text: "work" });
        return;
      case "an agent opens one for another":
        this.#agent("chat-2", "thread_open", {
          title: this.#title(),
          kind: "bug",
          text: "work",
          chat: "chat-1",
        });
        return;
      case "an agent splits":
      case "an agent posts":
      case "an agent names it":
      case "an agent asks":
      case "an agent asks for a yes":
      case "an agent closes":
      case "an agent settles":
      case "an agent shares": {
        // Two things of one moment have no order.
        await this.clock.passes(8);
        const [thread, chat] = this.#threadOf(by, also) ?? [];
        if (thread === undefined || chat === undefined) return;
        this.#works(what, thread, chat, more);
        return;
      }
      case "a question goes ahead": {
        const { server } = world;
        if (server?.alive !== true) return;
        const clocks = server.clocks.all() as Record<string, Record<string, Json>>;
        for (const [thread, of] of Object.entries(clocks))
          for (const [key, clock] of Object.entries(of)) {
            const [ask = "", question = ""] = key.split(":");
            this.#tells(`the time of ${question} is over`);
            server.goesAhead({ ...clock, thread: thread as WorkThreadId, ask, question } as never);
          }
        return;
      }
      case "a chat goes on":
        for (const { omp } of world.chats.values())
          for (let at = 0; at < 4; at += 1) omp?.goesOn((by * (at + 3) * 7) % 1);
        return;
      case "a chat is paused or goes on": {
        const chat = pick([...world.chats.values()], by) as Chat;
        if (chat.omp?.alive !== true) return;
        const pause = chat.omp.pausedAt === null;
        this.#tells(`${chat.threadId} ${pause ? "is paused" : "goes on again"}`);
        chat.omp.hears(
          JSON.stringify({ kind: "request", id: "outside", method: pause ? "pause" : "resume" }),
        );
        return;
      }
      case "a chat's program ends": {
        const chat = pick([...world.chats.values()], by) as Chat;
        if (chat.omp?.alive !== true || Date.now() - chat.omp.born < 1_000) return;
        // A server that took it over in the middle of a turn may give it a message again, or start it again only once it is
        // opened, which no course judges.
        if (world.servedAt > chat.omp.born && chat.omp.phase !== "rests") return;
        if (world.server?.alive !== true || Date.now() - world.servedAt < 3_000) return;
        this.#tells(`the program of ${chat.threadId} ends`);
        world.server?.crashes(chat);
        return;
      }
      case "a chat is summed up": {
        const chat = pick([...world.chats.values()], by) as Chat;
        if (chat.omp?.alive !== true || chat.omp.phase !== "rests") return;
        this.#tells(`${chat.threadId} is summed up`);
        chat.omp.hears(JSON.stringify({ kind: "request", id: "outside", method: "compact" }));
        return;
      }
      case "drops": {
        const { line } = desk;
        if (line === undefined) return;
        const { up, down } = line.onTheWay;
        const kept = [Math.floor(by * (up + 1)), Math.floor(also * (down + 1))] as const;
        this.#tells(
          `the line of ${desk.name} drops: ${kept[0]} of ${up} arrive there, ${kept[1]} of ${down} here`,
        );
        line.cut(...kept);
        return;
      }
      case "loses the network":
        desk.way.off = !desk.way.off;
        this.#tells(`${desk.name} ${desk.way.off ? "loses the network" : "has the network again"}`);
        if (desk.way.off) desk.line?.cut(0, Math.floor(by * 3));
        return;
      case "stands still":
        desk.way.still = !desk.way.still;
        this.#tells(`the line of ${desk.name} ${desk.way.still ? "stands still" : "goes on"}`);
        if (!desk.way.still) desk.goesOn();
        return;
      case "has a slow line":
        desk.way.slow = !desk.way.slow;
        this.#tells(`the line of ${desk.name} is ${desk.way.slow ? "slow" : "fast"}`);
        return;
      case "is left or comes back":
        this.#tells(`${desk.name} ${desk.hidden ? "comes back" : "is left"}`);
        desk.looksAway(!desk.hidden);
        return;
      case "is started anew": {
        this.#tells(`${desk.name} is started anew`);
        const opened = desk.view?.now.id ?? null;
        this.#watches.delete(desk);
        desk.ends();
        await this.clock.passes(700);
        this.#starts(desk);
        if (opened !== null && by < 0.5 && !isStandIn(opened)) desk.opens(opened);
        return;
      }
      case "the server is started anew":
        if (world.server?.alive !== true) return;
        this.#tells("the server is started anew");
        world.endsIn = null;
        world.server.ends();
        await this.clock.passes(Math.round(500 + by * 2_000));
        await world.serves();
        return;
      case "the server ends as it writes":
        if (world.server?.alive !== true || world.endsIn !== null) return;
        world.endsIn = 1 + Math.floor(by * 7);
        this.#tells(`the server is about to end, in ${world.endsIn}`);
        return;
      case "rests":
        await this.#compares();
        return;
    }
  }

  #works(what: string, thread: WorkThreadSummary, chat: string, by: number): void {
    const { id } = thread;
    switch (what) {
      case "an agent splits":
        this.#agent(chat, "thread_split", {
          id,
          pieces: [1, 2].map(() => ({ title: this.#title(), kind: "task", text: "a part" })),
        });
        return;
      case "an agent posts":
        this.#agent(chat, "thread_update", {
          id,
          text: `news ${this.#serial}`,
          ...(by < 0.4
            ? { progress: { done: Math.floor(by * 5), total: 3, steps: ["one", "two", "three"] } }
            : {}),
          ...(by > 0.8 ? { eta: "+2h" } : {}),
        });
        return;
      case "an agent names it":
        // One the person opened it knows once it was told of it.
        if (
          this.world.store.read(id)?.entries[0]?.by.kind === "person" &&
          !this.world.chats.get(chat)?.told.some((text) => text.includes(id))
        )
          return;
        this.#isNamed(thread);
        this.#agent(chat, "thread_update", { id, title: this.#title(), kind: "feature" });
        return;
      case "an agent asks":
      case "an agent asks for a yes": {
        const isPlan = what === "an agent asks for a yes";
        const count = isPlan || by < 0.5 ? 1 : 3;
        const questions = Array.from({ length: count }, () => {
          this.#serial += 1;
          const question = `q${this.#serial}`;
          const labels = isPlan
            ? [`Build it as ${question}`, `Change it as ${question}`]
            : [`${question}a`, `${question}b`];
          if (isPlan) this.#plans.add(question);
          const options = labels.map((label) => ({ label }));
          const ahead = !isPlan && by > 0.35 && by < 0.65;
          return {
            id: question,
            question: `What of ${question}?`,
            type: "decide",
            options,
            ...(by < 0.65 && !isPlan ? { recommended: 0 } : {}),
            ...(ahead ? { after: "+2h", undo: "say so" } : {}),
            ...(isPlan ? { plan: true } : {}),
          };
        });
        this.#agent(chat, "thread_ask", { id, questions });
        return;
      }
      case "an agent settles":
        if (thread.unanswered === 0) return;
        this.#serial += 1;
        this.#agent(chat, "thread_resolve", {
          id,
          text: `settled ${this.#serial}`,
          withdraw: by < 0.5,
        });
        return;
      case "an agent closes":
        this.#agent(chat, "thread_state", { id, state: "closed" });
        return;
      case "an agent shares":
        this.#agent(chat, "thread_update", { id, share_with: "chat-2" });
        return;
    }
  }

  #labelOf = (question: string): string =>
    this.#plans.has(question) ? `Change it as ${question}` : `${question}b`;

  #goes(desk: Desk, images: readonly WorkThreadImageUpload[] = []): void {
    const text = desk.view?.now.box[0].trim() ?? "";
    this.#tells(`${desk.name} sends "${text}"`);
    this.#sends(desk, text);
    desk.sends(images);
  }

  #answersGo(desk: Desk, ask: string): void {
    const send = desk.view?.cards.get(ask)?.now.send;
    if (send == null) return;
    this.#tells(`${desk.name} sends its answers to ${ask}`);
    desk.as(send);
  }

  /** The words a page shows of a box: in the thread, or in its round. */
  #shows(desk: Desk, box: string): readonly string[] {
    const [kind, thread, ask = ""] = box.split(":");
    if (kind === "reply") return wordsIn(desk.view?.now.box[0] ?? "");
    const card = desk.view?.now.id === thread ? desk.view?.cards.get(ask) : undefined;
    const drafts = [
      ...(card?.now.open.map(({ draft }) => draft) ?? []),
      ...Object.values(desk.round?.run.getSnapshot()?.drafts ?? {}),
    ];
    return drafts.flatMap((draft) => wordsIn(`${draft?.typed ?? ""} ${draft?.note ?? ""}`));
  }
  /**
   * A box is one text on all devices: written in two places at once, the later text stands for both. The person writes in
   * one place, and goes on elsewhere once what he wrote is there.
   */
  #mayWrite(desk: Desk, box: string): boolean {
    const now = this.world.drafts.texts.get(box)?.text ?? "";
    const last = this.#wrote.get(box);
    if (last?.desk === null && Date.now() - last.at < 8_000) return false;
    if (
      last !== undefined &&
      last.desk !== null &&
      last.desk !== desk &&
      (last.desk.line === undefined ||
        desk.line === undefined ||
        last.run !== last.desk.run ||
        Date.now() - last.at < 8_000)
    )
      return false;
    // What is kept there he has before him: a page that has not read it yet shows none of it.
    const kept = [
      now,
      ...this.#desks
        .flatMap(({ name }) => unsentOn(name))
        .filter(([key]) => key === box)
        .map(([, text]) => text),
    ];
    const shown = this.#shows(desk, box);
    if (kept.some((text) => wordsIn(text).some((word) => !shown.includes(word)))) return false;
    // What another page has half written to a question goes in the reply box when that ends: typed where the line is off,
    // the later text would take its place.
    const answers = box.replace(/^reply/, "answers");
    const isAsked = [...this.#wrote].some(
      ([key, by]) => key.startsWith(`${answers}:`) && by.desk !== desk,
    );
    if (isAsked && (desk.way.off || desk.way.still)) return false;
    this.#wrote.set(box, { desk, run: desk.run, at: Date.now() });
    return true;
  }
  /** Who wrote in a box last, in which run of the page; null: both at once. */
  readonly #wrote = new Map<
    string,
    { readonly desk: Desk | null; readonly run: number; readonly at: number }
  >();

  async #letsGoOn(chat: string): Promise<void> {
    const port = this.#desks[0]?.client.port(ChatSessionPort);
    const threadId = chat as ThreadId;
    const fails = (why: unknown): void => this.#tells(`${chat} does not go on: ${String(why)}`);
    await port?.open({ threadId }).catch(fails);
    await port?.request({ threadId, method: "resume", params: {} }).catch(fails);
  }

  /** Everything rests: the lines are up, the chats go on, and what waits is through. */
  async #rests(): Promise<void> {
    const { world } = this;
    world.endsIn = null;
    for (const desk of this.#desks) {
      Object.assign(desk.way, { off: false, slow: false });
      if (desk.way.still) {
        desk.way.still = false;
        desk.goesOn();
      }
      if (desk.hidden) desk.looksAway(false);
    }
    // A program that ended again soon after it was started anew is given minutes before the next start, and then has
    // to work off what waited for it.
    const works = (): boolean =>
      [...world.chats.values()].some(
        ({ omp }) => omp !== null && (!omp.alive || omp.phase !== "rests"),
      );
    for (let at = 0, still = 0; at < 14 || (at < 134 && still < 2); at += 1) {
      await this.clock.passes(3_000);
      for (const { omp } of world.chats.values())
        if (omp?.alive === true && omp.pausedAt !== null)
          omp.hears(JSON.stringify({ kind: "request", id: "outside", method: "resume" }));
      // A chat that ended while it was paused goes on once the person opens it and lets it.
      if (at === 2)
        for (const { threadId, omp } of world.chats.values())
          if (omp?.alive === false && omp.pausedAt !== null) void this.#letsGoOn(threadId);
      for (const { omp } of world.chats.values())
        for (let more = 0; more < 40 && omp?.alive === true && omp.phase !== "rests"; more += 1)
          omp.goesOn(0.8);
      still = works() ? 0 : still + 1;
    }
  }

  async #compares(): Promise<void> {
    this.#tells("all rests");
    await this.#rests();
    if (this.wrong.length > 0) return;
    for (const desk of this.#desks) {
      const waits = outboxOf(desk.client)
        .getSnapshot()
        .filter(({ there }) => there === undefined);
      if (waits.length > 0) this.#isWrong(`${desk.name}: something still waits to be sent`);
      const fresh = new Desk(this.world, `fresh ${this.clock.now}`, desk.isPhone, desk.chat);
      fresh.starts();
      const breath = this.clock.onBreath;
      this.clock.onBreath = () => {
        breath();
        fresh.draws();
      };
      await this.clock.passes(1_000);
      if (desk.view !== null) fresh.opens(desk.view.now.id);
      await this.clock.passes(1_500);
      const [shows, should] = [desk.says(), fresh.says()];
      for (const other of othersIn(shows, should)) this.#isWrong(`${desk.name} shows ${other}`);
      this.clock.onBreath = breath;
      fresh.ends();
    }
    this.#counts();
    this.#hears();
  }

  /** Each word of the person's is there once: in its thread, or in a box. */
  #counts(): void {
    const { world } = this;
    const places = new Map<string, string[]>();
    const answers = new Set<string>();
    /** The words of the answer a question has, and those of one that another took the place of: they may go in his box. */
    const last = new Map<string, readonly string[]>();
    const beaten = new Set<string>();
    const stands = (text: string, where: string): void => {
      for (const word of wordsIn(text)) places.set(word, [...(places.get(word) ?? []), where]);
    };
    for (const { id } of world.store.list())
      for (const entry of world.store.read(id)?.entries ?? []) {
        if (entry.by.kind !== "person") continue;
        const where = `${id} ${entry.id}`;
        if (entry.type === "message") {
          stands(entry.text, where);
          const count = wordsIn(entry.text).filter((word) => this.#pictures.has(word)).length;
          if ((entry.images?.length ?? 0) !== count)
            this.#isWrong(`${where} has ${entry.images?.length ?? 0} pictures of ${count}`);
        }
        if (entry.type === "created") stands(entry.title, where);
        if (entry.type === "answer") {
          // Sent again as it was from a page opened anew, the same answer can stand there twice: nobody is told of it twice.
          const answer = `${id} ${entry.ask} ${entry.questionId} ${JSON.stringify(entry.answer)}`;
          if (answers.has(answer)) continue;
          answers.add(answer);
          const words = wordsIn(`${entry.answer.typed ?? ""} ${entry.answer.note ?? ""}`);
          const question = `${id} ${entry.ask} ${entry.questionId}`;
          for (const word of last.get(question) ?? []) beaten.add(word);
          last.set(question, words);
          stands(words.join(" "), where);
        }
      }
    // Words written just before their page ended are on the device, and go to the server with the box's next opening; one
    // emptied just before is empty there.
    const unsent = this.#desks.map(({ name }) => ({ name, boxes: unsentOn(name) }));
    for (const [box, { text }] of world.drafts.texts) {
      if (unsent.some(({ boxes }) => boxes.some(([own]) => own === box))) continue;
      // An answer's own words can stay behind in its card, which is closed: nobody sees them there.
      const isOver = (word: string): boolean => box.startsWith("answers:") && places.has(word);
      stands(
        wordsIn(text)
          .filter((word) => !isOver(word))
          .join(" "),
        box,
      );
    }
    const seen = new Set<string>();
    for (const { name, boxes } of unsent)
      for (const [box, text] of boxes)
        for (const word of wordsIn(text)) {
          if (seen.has(`${box} ${word}`) || (box.startsWith("answers:") && places.has(word)))
            continue;
          seen.add(`${box} ${word}`);
          stands(word, `${box} on ${name}`);
        }
    for (const word of this.#words) {
      const where = places.get(word) ?? [];
      if (where.length === 1 || (where.length === 2 && beaten.has(word))) continue;
      this.#isWrong(
        where.length === 0
          ? `"${word}" stands nowhere`
          : `"${word}" stands in ${where.join(" and ")}`,
      );
    }
    const same = world.posted.filter(
      ({ entry }) => entry.type === "message" && entry.text === SAME,
    ).length;
    const sent = this.sent.get(SAME)?.length ?? 0;
    if (same !== sent) this.#isWrong(`"${SAME}" was sent ${sent} times and stands ${same} times`);
  }

  /** Each chat of a thread heard what the person wrote there, once, and in his order. */
  #hears(): void {
    const { world } = this;
    const heard = (chat: string): readonly string[] => world.chats.get(chat)?.told ?? [];
    const newest = new Map<string, number>();
    for (const { thread, entry, chats } of world.posted) {
      if (entry.by.kind !== "person") continue;
      const words =
        entry.type === "message"
          ? wordsIn(entry.text)
          : entry.type === "created"
            ? wordsIn(entry.title)
            : [];
      for (const word of words)
        for (const chat of chats) {
          const told = heard(chat).flatMap((text, at) => {
            const [head = "", ...wrote] = text.split("the person wrote:");
            const of = entry.type === "message" ? wrote.join() : wrote.length > 0 ? "" : head;
            return text.includes(`Thread ${thread}`) &&
              wordsIn(of).includes(word) &&
              (entry.type === "message" || of.includes("opened by the person"))
              ? [at]
              : [];
          });
          if (told.length !== 1)
            this.#isWrong(`${chat} was told "${word}" of ${thread} ${told.length} times`);
          // From two devices, one can have waited for its line while the other's went.
          const by = [...this.sent].find(([text]) => wordsIn(text).includes(word))?.[1][0]?.desk;
          const key = `${chat} ${thread} ${by?.name}`;
          if ((told[0] ?? 0) < (newest.get(key) ?? -1))
            this.#isWrong(`${chat} was told "${word}" after what was written later`);
          newest.set(key, told[0] ?? 0);
        }
    }
    for (const { id } of world.store.list())
      for (const entry of world.store.read(id)?.entries ?? []) {
        if (entry.type !== "question") continue;
        const ask = world.store.askOf(id, entry.id);
        if (ask === null) continue;
        const isWhole = ask.questions.every((question) => ask.answers.has(question.id));
        for (const question of ask.questions) {
          const answer = ask.answers.get(question.id);
          if (answer === undefined) continue;
          if (isWhole && !ask.sent.has(question.id))
            this.#isWrong(`the answer to ${question.id} is there and was never handed on`);
        }
        const by = entry.by.kind === "chat" ? entry.by.threadId : "";
        for (const answered of world.store.read(id)?.entries ?? []) {
          if (answered.type !== "answer" || answered.ask !== entry.id) continue;
          if (answered.by.kind !== "person" || !ask.sent.has(answered.questionId)) continue;
          if (ask.answers.get(answered.questionId) !== answered.answer) continue;
          const [word = ""] = wordsIn(
            `${answered.answer.typed ?? ""} ${answered.answer.note ?? ""}`,
          );
          if (word === "") continue;
          // A chat that settles what is left is answered with what the person had given by then.
          const told = [...heard(by), ...(this.#learned.get(by) ?? [])].filter((text) =>
            wordsIn(text).includes(word),
          ).length;
          if (told !== 1) this.#isWrong(`${by} was told the answer "${word}" ${told} times`);
        }
      }
  }
}

/** The plan with as few steps as still go wrong. */
export async function shortest(
  plan: Plan,
  goesWrong: (plan: Plan) => Promise<boolean>,
): Promise<Plan> {
  let least = plan;
  for (
    let size = Math.ceil(plan.steps.length / 2);
    size > 0;
    size = size === 1 ? 0 : Math.ceil(size / 2)
  )
    for (let at = 0; at < least.steps.length; ) {
      const steps = [...least.steps.slice(0, at), ...least.steps.slice(at + size)];
      const less = { ...least, steps };
      if (await goesWrong(less)) least = less;
      else at += size;
    }
  for (const page of ["phone", "browser"] as const) {
    const less = { ...least, [page]: false };
    if ((less.phone || less.browser) && least[page] && (await goesWrong(less))) least = less;
  }
  return least;
}
