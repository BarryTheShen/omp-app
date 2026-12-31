/** One course: what happens to a chat and its pages, drawn from a seed, and what is wrong with what they show. */
import { type Clock, numbers } from "./clock";
import { type Entry, type Json, MODELS, PROVIDER, ROLES, textOf, wordsOf } from "./omp";
import { Browser, FreshPhone, newDevices, type Page, Phone } from "./pages";
import { Place } from "./place";
import { FRAME_MS, isReplyOf, linesOf, placesOf, saysOf, Watch } from "./watch";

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
  readonly inOneRead: boolean;
  readonly eventsKept: number;
  /** Much was said in the chat before: a page shows the end of it, and reads the rest as its reader scrolls up. */
  readonly isLong: boolean;
  readonly steps: readonly Step[];
}

const WAITS = [0, 0, 5, 30, 120, 400, 1_500, 6_000];

/** What may happen, and how often each. */
const WEIGHTS: Readonly<Record<string, number>> = {
  "omp goes on": 30,
  "omp writes on": 12,
  sends: 12,
  "sends for later": 4,
  stops: 3,
  "takes back": 3,
  "pauses or goes on": 3,
  drops: 5,
  "loses the network": 3,
  "stands still": 2,
  "has a slow line": 2,
  "is left or comes back": 3,
  "is started anew": 3,
  "is closed as it asks back": 2,
  "a turn begins by itself": 3,
  "picks a model": 3,
  "picks a level": 2,
  "picks a role": 2,
  "runs a command": 2,
  "the command ends": 3,
  "asks for a summary": 2,
  "omp asks": 2,
  "answers omp": 3,
  "a helper begins or ends": 3,
  "shows another chat": 2,
  "the server is started anew": 2,
  "goes back": 3,
  "omp ends": 2,
  "omp ends at work": 3,
  "both end": 1,
  "is used elsewhere": 1,
  "reads older messages": 4,
  "sends a command": 3,
  "the reply fails": 4,
  "presses Retry": 8,
  rests: 2,
};
const NAMES = Object.keys(WEIGHTS);
const TOTAL = Object.values(WEIGHTS).reduce((sum, each) => sum + each, 0);

export function planOf(seed: number): Plan {
  const number = numbers(seed);
  const pages = number();
  const steps = Array.from({ length: 3 + Math.floor(number() * 10) }, (): Step => {
    let at = number() * TOTAL;
    const what = NAMES.find((name) => {
      at -= WEIGHTS[name] ?? 0;
      return at < 0;
    });
    return {
      what: what ?? "omp goes on",
      after: WAITS[Math.floor(number() * WAITS.length)] ?? 0,
      by: number(),
      also: number(),
    };
  });
  return {
    seed,
    phone: pages < 0.7,
    browser: pages > 0.4,
    inOneRead: number() < 0.4,
    eventsKept: number() < 0.3 ? 16 : 256,
    isLong: number() < 0.3,
    steps,
  };
}

const pick = <T>(of: readonly T[], by: number): T | undefined => of[Math.floor(by * of.length)];

export class Course {
  readonly story: string[] = [];
  readonly wrong: string[] = [];
  readonly place: Place;
  readonly #pages: Page[] = [];
  readonly #watches = new Map<Page, Watch>();
  /** The person's messages that have to stand somewhere, and the page each was sent from. */
  readonly #sent = new Map<string, Page>();
  /** Stops on their way: each takes along what comes into the queue until then. */
  #stops = 0;
  /** For how long lines stood still: what comes over one after that is late, and nothing on the page says so. */
  #stoodFrom: number | null = null;
  #stood = 0;
  /** Messages that stand nowhere, since when. */
  readonly #nowhere = new Map<string, number>();
  /** Words that are on another branch of the chat. */
  readonly #went = new Set<string>();
  /** Until when words may be on their way into the box of a page that was closed meanwhile: it asks for them again. */
  readonly #asksAgain = new Map<string, number>();
  readonly #picking = new Map<Page, number>();
  readonly #moving = new Map<string, number>();
  /** When omp ended with the server. */
  #endedAt = 0;
  /** Since when the server of the moment is there. */
  #servedAt = 0;
  /** `!` runs that went on while the server was started anew, or were not in the file yet. */
  readonly #untold: string[] = [];
  #messages = 0;
  #commands = 0;
  #retries = 0;
  /** The commands of the chat's own that were sent, each with the words omp makes of it. */
  readonly #sayings = new Map<string, string>();
  readonly #began: number;

  constructor(
    readonly clock: Clock,
    readonly plan: Plan,
    folder: string,
  ) {
    newDevices();
    this.place = new Place(clock, folder, `chat-${plan.seed}`, plan.inOneRead, plan.eventsKept);
    if (plan.isLong) {
      this.place.windowBytes = 1_500;
      this.place.isSaidElsewhere(15);
    }
    this.#began = clock.now;
    clock.onBreath = () => this.#looks();
  }

  /** A chat begins with a message. */
  get #isBegun(): boolean {
    return this.place.file.entries.some(({ message }) => message?.role === "user");
  }

  #tells(what: string): void {
    this.story.push(`${String(this.clock.now - this.#began).padStart(7)}  ${what}`);
  }

  #looks(): void {
    for (const watch of this.#watches.values()) {
      watch.looks();
      for (const wrong of watch.wrong.splice(0)) this.#isWrong(wrong);
    }
    const nowhere = new Map(this.#nowhere);
    this.#nowhere.clear();
    for (const [text, page] of this.#sent) {
      // One just started shows what it keeps in a moment.
      const watch = this.#watches.get(page);
      if (watch === undefined) continue;
      if (text.startsWith("/") && !watch.commands.has(text)) {
        this.#sent.delete(text);
        continue;
      }
      if (
        page.now.phase !== "live" ||
        this.#went.has(text) ||
        (this.#asksAgain.get(text) ?? 0) > Date.now() ||
        (this.#moving.get(text) ?? 0) > 0 ||
        this.#stops > 0
      )
        continue;
      if (placesOf(page.now).has(text) || this.#isInBox(text)) continue;
      // Further up than what a page has read of a long chat.
      const isFiled = ({ message }: Entry): boolean => textOf(message?.content ?? "") === text;
      if (page.now.hasOlder && this.place.file.entries.some(isFiled)) continue;
      const since = nowhere.get(text) ?? Date.now();
      this.#nowhere.set(text, since);
      if (Date.now() - since < FRAME_MS) continue;
      this.#sent.delete(text);
      this.#isWrong(`${page.name}: "${text}" was sent from it and stands nowhere`);
    }
  }

  /** Its words are in a page's box again: a command's as they were typed, or as omp's queue had them. */
  #isInBox(text: string): boolean {
    return this.#pages.some(({ box }) => box.includes(text) || box.includes(wordsOf(text)));
  }

  /** Messages are on their way from the chat into a page's box: they stand in neither until that is through. */
  #hands(texts: readonly string[], page: Page, run: (chat: Page["chat"]) => Promise<void>): void {
    const { chat } = page;
    for (const text of texts) this.#moving.set(text, (this.#moving.get(text) ?? 0) + 1);
    page.does(async () => {
      try {
        await run(chat);
      } finally {
        for (const text of texts) this.#moving.set(text, (this.#moving.get(text) ?? 1) - 1);
      }
    });
  }

  /**
   * Another device's pick is on its way, or one over a line that is down: with two answers at once, a page may show the
   * earlier of them until it reads the chat's state again.
   */
  #isPicking(page: Page): boolean {
    return [...this.#picking].some(
      ([by, count]) =>
        count > 0 && (by !== page || page.line === undefined || page.way.still || page.way.off),
    );
  }

  #picks(page: Page, run: (chat: Page["chat"]) => Promise<void>): void {
    const count = (by: number): void =>
      void this.#picking.set(page, (this.#picking.get(page) ?? 0) + by);
    count(1);
    page.does((chat) => run(chat).finally(() => count(-1)));
  }

  #isWrong(what: string): void {
    this.wrong.push(what);
    this.#tells(`WRONG ${what}`);
  }

  async #passes(ms: number): Promise<void> {
    await this.clock.passes(ms);
  }

  /** The course, until something is wrong. */
  async runs(): Promise<readonly string[]> {
    const { phone, browser, steps } = this.plan;
    this.place.serves();
    if (phone) this.#pages.push(new Phone(this.place, "phone"));
    if (browser) this.#pages.push(new Browser(this.place, "browser"));
    for (const page of this.#pages) {
      page.starts();
      this.#watches.set(page, new Watch(page));
    }
    await this.#passes(3_000);
    for (const step of steps) {
      await this.#passes(step.after);
      if (this.wrong.length > 0) break;
      await this.#does(step);
      await this.clock.rests();
      if (step.what === "rests") await this.#compares();
      if (this.wrong.length > 0) break;
    }
    if (this.wrong.length === 0) await this.#compares();
    await this.#closes();
    return this.wrong;
  }

  async #closes(): Promise<void> {
    this.#watches.clear();
    this.#sent.clear();
    for (const page of this.#pages) page.ends();
    this.place.server?.ends();
    this.place.omp?.dies();
    await this.clock.passes(1_000);
    this.clock.clears();
  }

  async #does({ what, by, also }: Step): Promise<void> {
    const page = pick(this.#pages, also) as Page;
    const { omp } = this.place;
    switch (what) {
      case "omp goes on":
        if (omp === null || omp.phase === "rests") return;
        this.#tells(`omp goes on from "${omp.phase}" (${by.toFixed(2)})`);
        omp.goesOn(by);
        return;
      case "omp writes on": {
        if (omp === null || omp.phase === "rests") return;
        const count = 1 + Math.floor(also * 6);
        this.#tells(`omp takes ${count} short steps from "${omp.phase}"`);
        for (let at = 0; at < count; at += 1) omp.goesOn(0.3);
        return;
      }
      case "sends": {
        // In the moment in which a stopped message goes back into the box, the next one takes its place.
        if (this.#stops > 0) return;
        this.#messages += 1;
        const text = `message ${this.#messages}`;
        this.#tells(`${page.name} sends "${text}"`);
        page.sends(text, false);
        this.#sent.set(text, page);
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
      case "sends a command": {
        if (this.#stops > 0) return;
        this.#commands += 1;
        const text = `/say ${this.#commands}`;
        this.#tells(`${page.name} sends "${text}"`);
        // (With another device's messages, one of those may be taken for it for a moment, too.)
        if (this.#pages.length === 1) {
          this.#watches.get(page)?.commands.add(text);
          // To a chat at rest, it shows once omp has said that a reply follows.
          if (page.now.working) this.#sent.set(text, page);
        }
        page.sends(text, also < 0.3);
        this.#sayings.set(text, wordsOf(text));
        return;
      }
      case "the reply fails":
        if (omp === null || !omp.running) return;
        this.#tells(`the provider refuses the request (from "${omp.phase}")`);
        omp.fails();
        return;
      case "presses Retry": {
        const { working, activity, phase, entries } = page.now;
        if (this.#stops > 0 || phase !== "live" || working || activity !== null) return;
        if (!/^assistant .*(error|aborted)/.test(String(linesOf(entries).at(-1)))) return;
        this.#retries += 1;
        this.#tells(`${page.name} presses Retry (${this.#retries})`);
        page.sends(`/retry ${this.#retries}`, false);
        return;
      }
      case "sends for later": {
        this.#messages += 1;
        const text = `message ${this.#messages}`;
        this.#tells(`${page.name} sends "${text}" for later`);
        page.sends(text, true);
        this.#sent.set(text, page);
        return;
      }
      case "stops": {
        const { working, activity } = page.now;
        if (!working && activity === null) return;
        // (A message sent to the next omp once more, by a page that did not hear that the one before had it, comes back
        // though the chat has it.)
        if (Date.now() - this.#endedAt < 10_000) return;
        this.#tells(`${page.name} stops it`);
        // What waited comes back into its box, whoever sent it.
        const waiting = [...this.#sent.keys()].filter(
          (text) => !placesOf(page.now).get(text)?.includes("chat"),
        );
        this.#stops += 1;
        this.#hands(waiting, page, async (chat) => {
          try {
            const back = await chat.stop();
            page.box.push(...back.map(({ text }) => text));
          } finally {
            // What it did not take along, as the reply had it by then, is in the file: read a moment later.
            setTimeout(() => {
              this.#stops -= 1;
            }, 500);
          }
        });
        return;
      }
      case "takes back": {
        const { steering, followUp } = page.now.queue;
        const waits = [
          ...steering.map((text) => ({ text, queue: "steering" as const })),
          ...followUp.map((text) => ({ text, queue: "followUp" as const })),
        ];
        const one = pick(waits, by);
        if (one === undefined) return;
        // Its sender has not heard yet that it arrived: it then shows it as sent, until it is opened anew.
        if (
          this.#pages.some(
            (each) => each !== page && this.#sent.get(one.text) === each && each.line === undefined,
          )
        )
          return;
        this.#tells(`${page.name} takes "${one.text}" back`);
        this.#hands([one.text], page, async (chat) => {
          const back = await chat.takeQueued(one.text, one.queue);
          if (back !== null) page.box.push(back.text);
        });
        return;
      }
      case "pauses or goes on": {
        const paused = page.now.pausedAt !== null;
        this.#tells(`${page.name} ${paused ? "lets it go on" : "pauses it"}`);
        page.does((chat) => (paused ? chat.resume() : chat.pause()));
        return;
      }
      case "loses the network":
        if (!page.way.off) {
          this.#tells(`${page.name} loses the network`);
          page.way.off = true;
          page.line?.cut(0, Math.floor(by * 3));
          return;
        }
        this.#tells(`${page.name} has the network again`);
        page.way.off = false;
        return;
      case "stands still":
        page.way.still = !page.way.still;
        if (page.way.still) this.#stoodFrom ??= Date.now();
        this.#tells(`the line of ${page.name} ${page.way.still ? "stands still" : "goes on"}`);
        if (!page.way.still) page.goesOn();
        return;
      case "has a slow line":
        page.way.slow = !page.way.slow;
        this.#tells(`the line of ${page.name} is ${page.way.slow ? "slow" : "fast"}`);
        return;
      case "is left or comes back":
        this.#tells(`${page.name} ${page.hidden ? "comes back" : "is left"}`);
        if (page.hidden) page.returns();
        else page.leaves();
        return;
      case "is started anew":
        this.#tells(`${page.name} is started anew`);
        this.#watches.delete(page);
        for (const text of [...this.#sent.keys(), ...this.#sayings.keys()]) {
          if (this.#stops === 0 && (this.#moving.get(text) ?? 0) === 0) continue;
          this.#asksAgain.set(text, Date.now() + 5_000);
          // A command that a Stop ended before its turn is in no answer: only the page that sent it knew its words.
          if (this.#stops > 0 && this.#sayings.has(text)) this.#went.add(text);
        }
        page.ends();
        await this.#passes(700);
        page.starts();
        page.hidden = false;
        this.#watches.set(page, new Watch(page));
        return;
      case "is closed as it asks back":
        await this.#does({ what: by < 0.5 ? "stops" : "takes back", after: 0, by, also });
        await this.#passes(Math.floor(((by * 10) % 1) * 400));
        await this.#does({ what: "is started anew", after: 0, by, also });
        return;
      case "a turn begins by itself":
        if (omp === null || omp.phase !== "rests" || omp.pausedAt !== null || !this.#isBegun)
          return;
        this.#tells("a turn begins by itself");
        omp.wakes();
        return;
      case "picks a model": {
        if (this.#isPicking(page)) return;
        // One in eight is refused.
        const id = by > 0.88 ? "m-none" : String(pick(MODELS, by / 0.88));
        this.#tells(`${page.name} picks the model ${id}`);
        this.#picks(page, (chat) =>
          chat.setModel({ provider: PROVIDER, id, name: id.toUpperCase() }),
        );
        return;
      }
      case "picks a level": {
        if (this.#isPicking(page)) return;
        const level = String(pick(["low", "medium", "high"], by));
        this.#tells(`${page.name} picks the level ${level}`);
        this.#picks(page, (chat) => chat.setThinking(level as never));
        return;
      }
      case "picks a role": {
        if (this.#isPicking(page)) return;
        const role = pick(ROLES, by) as (typeof ROLES)[number];
        this.#tells(`${page.name} picks the role ${role.role}`);
        const name = role.modelId.toUpperCase();
        this.#picks(page, (chat) => chat.applyRole({ ...role, provider: PROVIDER, name } as never));
        return;
      }
      case "runs a command": {
        if (page.now.shell !== null) return;
        this.#commands += 1;
        const input = `command ${this.#commands}`;
        this.#tells(`${page.name} runs "! ${input}"`);
        page.does((chat) => chat.runShell({ method: "bash", input, excludeFromContext: false }));
        return;
      }
      case "the command ends":
        if (omp === null || omp.shell === null) return;
        this.#tells(`"! ${omp.shell.command}" ends`);
        omp.shellEnds();
        return;
      case "asks for a summary":
        if (!this.#isBegun) return;
        this.#tells(`${page.name} sends "/compact"`);
        page.sends("/compact", false);
        return;
      case "omp asks":
        if (omp === null || omp.open !== null || omp.phase !== "tool") return;
        this.#tells("omp asks something");
        omp.asks();
        return;
      case "answers omp": {
        const [open] = page.now.requests;
        if (open === undefined) return;
        this.#tells(`${page.name} answers "${open.id}"`);
        page.does((chat) => chat.answer(open.id, { confirmed: true } as never));
        return;
      }
      case "a helper begins or ends":
        if (omp === null || Date.now() - omp.born < 1_000) return;
        this.#tells(`a helper begins or ends (${by.toFixed(2)})`);
        omp.helper(by);
        return;
      case "shows another chat":
        if (!(page instanceof Browser)) return;
        this.#tells(`${page.name} ${page.parked ? "shows the chat again" : "shows another chat"}`);
        if (page.parked) page.unparks();
        else page.parks();
        return;
      case "goes back": {
        // To before an earlier message, whose words come into the box; what was said since is no part of the chat then.
        if (omp === null || omp.phase !== "rests" || omp.waits.length > 0 || page.now.working)
          return;
        const said = page.now.entries.flatMap((entry) =>
          entry.type === "message" && entry.message.role === "user" ? [entry] : [],
        );
        const to = pick(said, by);
        if (to === undefined || !this.place.file.entries.some(({ id }) => id === to.id)) return;
        const text = textOf((to.message as unknown as Json).content);
        this.#tells(`${page.name} goes back to before "${text}"`);
        this.#lets();
        this.#sent.clear();
        for (const cut of this.place.cuts) cut.mayGo = true;
        page.does(async (chat) => {
          const back = await chat.rewind(to.id);
          if (back !== null) page.box.push(back.text);
        });
        return;
      }
      case "omp ends":
        if (omp?.alive !== true || omp.phase !== "rests") return;
        // One that ends as it starts leaves the chat closed, which says so.
        if (Date.now() - omp.born < 1_000) return;
        // Where the chat goes on is in no file.
        if (omp.leaf !== this.place.file.end) return;
        if (this.#pages.some((each) => (this.#picking.get(each) ?? 0) > 0)) return;
        this.#tells("omp ends by itself");
        this.#untold.push(...omp.runs.map(({ command }) => String(command)));
        this.place.crashes();
        return;
      case "omp ends at work":
        if (omp?.alive !== true || !omp.running) return;
        if (this.#pages.some((each) => (this.#picking.get(each) ?? 0) > 0)) return;
        this.#tells(`omp ends by itself, while it "${omp.phase}"`);
        this.#untold.push(...omp.runs.map(({ command }) => String(command)));
        this.place.crashes();
        return;
      case "both end":
        // (An empty chat gives way to a new one.)
        if (omp?.alive !== true || omp.leaf !== this.place.file.end || !this.#isBegun) return;
        await this.#serverEnds(also, true);
        return;
      case "is used elsewhere":
        // In omp's terminal, once the app's own omp is no more.
        if (omp?.alive !== true || omp.leaf !== this.place.file.end || !this.#isBegun) return;
        if (omp.phase !== "rests" || omp.waits.length > 0) return;
        await this.#serverEnds(1, true, 1 + Math.floor(by * 8));
        return;
      case "reads older messages":
        if (!page.now.hasOlder) return;
        this.#tells(`${page.name} reads older messages`);
        page.does((chat) => chat.loadOlder());
        return;
      case "the server is started anew":
        await this.#serverEnds(also, false);
        return;
      case "rests":
        this.#tells("all come to rest");
        return;
    }
  }

  /** The server is started anew, for an update; omp goes on, or ends too, as the computer is started anew. */
  async #serverEnds(also: number, withOmp: boolean, elsewhere = 0): Promise<void> {
    const { omp } = this.place;
    // (An empty chat with no omp gives way to a new one.)
    if (omp?.alive !== true && !this.#isBegun) return;
    // (An answer to a pick can be lost with it.)
    if (this.#pages.some((each) => (this.#picking.get(each) ?? 0) > 0)) return;
    // The end of a `!` run is told to the server that ran it: its row comes with the next read of the file.
    if (omp?.shell) this.#untold.push(omp.shell.command);
    this.#untold.push(...(omp?.runs ?? []).map(({ command }) => String(command)));
    this.#servedAt = Number.POSITIVE_INFINITY;
    this.#tells(
      withOmp ? `the server and omp end, while it "${omp?.phase}"` : "the server is started anew",
    );
    if (elsewhere > 0) this.#tells(`${elsewhere} are said in another program`);
    this.place.server?.ends();
    if (withOmp) {
      this.#endedAt = Date.now();
      this.place.crashes();
    }
    if (elsewhere > 0) this.place.isSaidElsewhere(elsewhere);
    await this.#passes(also < 0.5 ? 200 : 3_000);
    this.place.serves();
    this.#servedAt = Date.now();
  }

  /** All come to rest, and every page is compared with one opened anew, and those with omp and its file. */
  async #compares(): Promise<void> {
    if (this.#stoodFrom !== null) this.#stood = Date.now() - this.#stoodFrom;
    for (const page of this.#pages) {
      page.way.off = false;
      page.way.slow = false;
      if (page.way.still) {
        page.way.still = false;
        page.goesOn();
      }
      if (page.hidden) page.returns();
      if (page instanceof Browser && page.parked) page.unparks();
    }
    // What was sent during a summary only the page that sent it shows until that is over.
    await this.#passes(12_000);
    if (this.place.omp?.waitsForSummary === true) {
      this.place.omp.goesOn(0.5);
      await this.#passes(12_000);
    }
    // One the server does not count as looking at the chat hears nothing of its helpers, and may lose the chat as it rests.
    for (const page of this.#pages)
      if (page instanceof Browser && page.now.phase === "live" && !page.held)
        this.#isWrong(`${page.name}: the chat is on the screen, and the page has no view of it`);
    if (this.wrong.length > 0) return;
    const fresh = new Map<string, Json>();
    const opened = this.#pages.map((page): [Page, Page] => [
      page,
      page instanceof Browser
        ? new Browser(this.place, "browser anew")
        : new FreshPhone(this.place, "phone anew"),
    ]);
    for (const [, anew] of opened) anew.starts();
    await this.#passes(4_000);
    for (const [page, anew] of opened) {
      const says = saysOf(anew);
      this.#cutsStand(page, false);
      this.#cutsStand(anew, true);
      this.#differ(page.name, saysOf(page), "a page opened anew", says);
      fresh.set(page.name, says);
      // What its reader has read further up, too.
      if (this.place.omp !== null)
        this.#differ(page.name, saysOf(page), "the file", {
          entries: linesOf(this.place.file.branch(this.place.omp.leaf)),
        });
      anew.ends();
      await this.clock.rests();
    }
    const [phone, browser] = [fresh.get("phone"), fresh.get("browser")];
    if (phone !== undefined && browser !== undefined)
      this.#differ("a new phone", phone, "a new browser", browser);
    this.#isLost();
    this.#isTrue([...fresh.values()][0] ?? {});
  }

  /** A reply that omp was writing as it ended stands where it was written, also on a page opened soon after (`anew`). */
  #cutsStand(page: Page, anew: boolean): void {
    const { file, cuts } = this.place;
    // (A `!` run is filed later than it is shown, and a pick stands above a message still on its way.)
    const isSaid = (line: unknown): boolean => /^(user|assistant|result|custom)/.test(String(line));
    const lines = linesOf(page.now.entries).filter(isSaid);
    for (const cut of cuts) {
      const { after, at, mayGo } = cut;
      const id = cut.name ?? cut.time;
      const here = lines.findIndex((line) => isReplyOf(line, cut));
      if (here === -1) {
        // (One that ended before the server that had just begun was linked with it said nothing to that, and a server that
        // keeps few of a chat's events has it no more.)
        if (
          anew &&
          !mayGo &&
          this.plan.eventsKept === 256 &&
          at > this.#servedAt + 100 &&
          Date.now() - at < 28_000
        )
          this.#isWrong(`${page.name} lacks the reply ${id}, cut off as omp ended`);
        continue;
      }
      const isCut = (line: unknown): boolean => cuts.some((each) => isReplyOf(line, each));
      const above = lines.slice(0, here).findLast((line) => !isCut(line)) ?? null;
      const should = linesOf(file.branch(after)).findLast(isSaid) ?? null;
      if (above !== should)
        this.#isWrong(`${page.name}: the reply ${id} stands under ${above}, not ${should}`);
    }
  }

  /** Each message stands in the chat or its queue, or its words are in a box again. */
  #isLost(): void {
    const { omp, file } = this.place;
    const said = new Set(
      file.entries.map(({ message }) => (message?.role === "user" ? textOf(message.content) : "")),
    );
    const isLost = (text: string, words: string): void => {
      // (A command taken out of the queue is on its way back in omp's words.)
      if (this.#went.has(text) || this.#went.has(words)) return;
      if (said.has(words) || omp?.waits.includes(words)) return;
      if (this.#isInBox(text)) return;
      this.#isWrong(`"${text}" is lost`);
    };
    for (let at = 1; at <= this.#messages; at += 1) isLost(`message ${at}`, `message ${at}`);
    for (const [text, words] of this.#sayings) if (!this.place.unrun.has(text)) isLost(text, words);
    for (const text of this.place.names.retried)
      if (this.#pages.some(({ box }) => box.includes(text)))
        this.#isWrong(`"${text}" had its turn, and is in a box`);
  }

  /** Nothing is asked any more of what was sent until now: it went with its page, or the chat went back. */
  #lets(): void {
    for (const text of [...this.#sent.keys(), ...this.#sayings.keys()]) this.#went.add(text);
  }

  #isTrue(says: Json): void {
    const { omp, file } = this.place;
    if (omp === null) return;
    const branch = linesOf(file.branch(omp.leaf));
    this.#differ("a page opened anew", says, "omp", {
      entries: branch,
      working: omp.running,
      pausedAt: omp.pausedAt,
      model: omp.model,
      steering: omp.steering.slice(omp.taken).map(({ text }) => text),
      taken: omp.steering.slice(0, omp.taken).map(({ text }) => text),
      followUp: omp.followUp.map(({ text }) => text),
      requests: omp.open === null ? [] : [omp.open.id],
      shell: omp.shell?.command ?? null,
      todos: omp.todos,
    });
  }

  /** Of a chat too long for one window, as much as both have: how far up each reaches is the reader's doing. */
  #sameEnds(a: unknown, b: unknown): readonly unknown[] {
    if (!this.plan.isLong || !Array.isArray(a) || !Array.isArray(b)) return [a, b];
    const count = Math.max(1, Math.min(a.length, b.length));
    return [a.slice(-count), b.slice(-count)];
  }

  #isSince(since: unknown): boolean {
    return typeof since === "number" && this.place.omp?.worksSince(since, this.#stood) === true;
  }

  /** What `is` says otherwise than `should`, of all that `should` says. */
  #differ(name: string, is: Json, other: string, should: Json): void {
    // A run that ended while omp wrote is filed with the next message only: until then the pages that saw it have it.
    const runs = (this.place.omp?.runs ?? []).map(({ command }) => command);
    const unfiled = [...runs, ...this.#untold].map((command) => `! ${command}:`);
    const filed = (lines: unknown): unknown =>
      Array.isArray(lines)
        ? lines.filter(
            (line) =>
              !unfiled.some((run) => String(line).startsWith(run)) &&
              // A pick shows below what was said only, a run among it.
              !(unfiled.length > 0 && /^(model|thinking_level)_change /.test(String(line))) &&
              !this.place.cuts.some((cut) => isReplyOf(line, cut)),
          )
        : lines;
    for (const [what, value] of Object.entries(should)) {
      // A run that a page did not hear begin, as its line was down, is told to it by its end only.
      if (what === "shell" && is.shell === null) continue;
      // Nor to a page opened once the server has let go of its begin.
      if (what === "shell" && value === null && this.plan.eventsKept < 256) continue;
      // omp writes nowhere that the chat went back: until something is said from there, a page opens at the file's end.
      const { omp, file } = this.place;
      if (what === "entries" && omp !== null && omp.leaf !== file.end) continue;
      const [a, b] =
        what === "entries"
          ? this.#sameEnds(filed(is[what]), filed(value)).map((each) => JSON.stringify(each))
          : [JSON.stringify(is[what]), JSON.stringify(value)];
      if (what === "since" && [is, should].every(({ since }) => this.#isSince(since))) continue;
      if (what === "since" && omp?.phase === "summary") {
        // Nothing says since when a summary is made: a page that finds one counts from there.
        const [first = 0] = [is, should]
          .map(({ since }) => Number(since))
          .toSorted((x, y) => x - y);
        if (!omp.running && first < omp.began - 1_000 - this.#stood)
          this.#isWrong(`since: ${name} or ${other} counts a summary from before it began`);
        continue;
      }
      if (what === "since" && this.place.isUnsaid) continue;
      if (what === "role" && is.role === undefined) continue;
      if (a !== b) this.#isWrong(`${what}: ${name} says ${from(a, b)}, ${other} ${from(b, a)}`);
    }
  }
}

/** `said` from a little before where `other` differs. */
const from = (said = "", other = ""): string => {
  let at = 0;
  while (at < said.length && said[at] === other[at]) at += 1;
  return at < 200 ? said : `…${said.slice(at - 60)}`;
};

/** The course with as few of its steps as still go wrong. */
export async function shortest(plan: Plan, fails: (plan: Plan) => Promise<boolean>): Promise<Plan> {
  let least = plan;
  for (let size = Math.ceil(plan.steps.length / 2); size >= 1; size = Math.floor(size / 2)) {
    for (let at = 0; at < least.steps.length; ) {
      const steps = least.steps.filter((_, index) => index < at || index >= at + size);
      const shorter = { ...least, steps };
      if (await fails(shorter)) least = shorter;
      else at += size;
    }
  }
  return least;
}
