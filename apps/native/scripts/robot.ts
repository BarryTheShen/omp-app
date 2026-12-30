/**
 * A robot that uses the app in the simulator by itself (`SIM_PART=robot` of `sim-check.ts`): it opens chats and threads,
 * scrolls, types, sends, presses what it sees, puts the app away and comes back, while chats write and the server starts
 * anew. It knows the way back to a chat and little else, so it also comes where no flow goes. It judges by what holds
 * everywhere: the app lives and shows something, lets one out again, and each message is in its chat once. What moved by
 * itself, stood still or did not fit the app tells of itself.
 *
 * It talks to Maestro's driver in the simulator directly, which a flow keeps there (`maestro/robot.yaml`): what a flow
 * does in three seconds takes a quarter of one.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ASKED,
  LEFT_ALONE,
  type Moment,
  momentTable,
  notWords,
  numbers,
  pick,
  plain,
} from "../../web/robot/choices";

export const APP = "app.ompapp.native";

/** XCTest's numbers for what stands on a screen (`XCUIElement.ElementType`), those the robot looks for. */
const KIND = {
  application: 2,
  alert: 7,
  button: 9,
  keyboard: 19,
  switch: 40,
  link: 42,
  search: 45,
  scroll: 46,
  text: 48,
  field: 49,
  area: 52,
  cell: 75,
} as const;

/** Something the screen shows, and where, in points. */
export interface Thing {
  readonly kind: number;
  readonly name: string;
  readonly id: string;
  readonly enabled: boolean;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** What the driver tells of the screen (`viewHierarchy`). */
interface Element {
  readonly elementType: number;
  readonly label: string;
  readonly value?: string | null;
  readonly identifier: string;
  readonly enabled: boolean;
  readonly frame: Readonly<Record<"X" | "Y" | "Width" | "Height", number>>;
  readonly children?: readonly Element[] | null;
}

/**
 * What the screen shows, one thing after the other. With an alert up only what is the alert's: it takes every touch, and
 * a message "sent" behind one never went.
 */
export function thingsOf({ axElement }: { readonly axElement: Element }): Thing[] {
  const things: Thing[] = [];
  let alert: Thing[] | undefined;
  const look = (element: Element): void => {
    const at = things.length;
    const { X: x, Y: y, Width: width, Height: height } = element.frame;
    things.push({
      kind: element.elementType,
      name: element.label || element.value || "",
      id: element.identifier,
      enabled: element.enabled,
      x,
      y,
      width,
      height,
    });
    // (The keyboard's keys are not the app's, and stand elsewhere than they say on an iPad on its side: `overKeyboard`.)
    if (element.elementType !== KIND.keyboard) element.children?.forEach(look);
    if (element.elementType === KIND.alert) alert = things.slice(at);
  };
  look(axElement);
  if (alert === undefined) return things;
  const around = things.filter(({ kind }) => kind === KIND.application || kind === KIND.keyboard);
  return [...around, ...alert];
}

/** The app in front, as large as the screen it has; what the screen shows of others (the clock's row) stands beside it. */
const appOf = (things: readonly Thing[]): Thing | undefined =>
  things.find((thing) => thing.kind === KIND.application);

const middle = (thing: Thing): [number, number] => [
  thing.x + thing.width / 2,
  thing.y + thing.height / 2,
];

/**
 * Where the keyboard begins. An iPad on its side tells of it as if held upright, 364 points wide and as high as the app is
 * wide: the robot took the whole app for covered, and for minutes pressed nothing, nor sent what it had typed.
 */
function overKeyboard(things: readonly Thing[], app: Thing): number {
  const keyboard = things.find((thing) => thing.kind === KIND.keyboard && thing.height > 0);
  if (keyboard === undefined) return Number.POSITIVE_INFINITY;
  const upright = app.width > app.height && keyboard.height > keyboard.width;
  return upright ? app.y + app.height - keyboard.width : keyboard.y;
}

/** Those of `things` a finger reaches: their middle on the screen, and over the keyboard. */
export function inReach(things: readonly Thing[]): Thing[] {
  const app = appOf(things);
  if (app === undefined) return [];
  const bottom = Math.min(app.y + app.height, overKeyboard(things, app));
  return things.filter((thing) => {
    const [x, y] = middle(thing);
    if (thing.width < 4 || thing.height < 4) return false;
    return x > app.x && x < app.x + app.width && y > app.y && y < bottom;
  });
}

export const pressable = (things: readonly Thing[]): Thing[] =>
  inReach(things).filter(
    ({ kind, name, enabled }) =>
      enabled &&
      (kind === KIND.button || kind === KIND.link || kind === KIND.switch || kind === KIND.cell) &&
      name !== "" &&
      !LEFT_ALONE.test(name),
  );

/** Maestro's driver in the simulator (`maestro-ios-xctest-runner`): JSON over HTTP. */
export class Driver {
  readonly #at: string;
  constructor(at: string) {
    this.#at = at;
  }

  async #ask(route: string, body: unknown): Promise<Response> {
    const answer = await fetch(`${this.#at}/${route}`, {
      method: "POST",
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    if (!answer.ok)
      throw new Error(`${route}: ${answer.status} ${(await answer.text()).slice(0, 200)}`);
    return answer;
  }

  async shown(): Promise<Thing[]> {
    const asked = { appIds: [APP], excludeKeyboardElements: false };
    return thingsOf((await (await this.#ask("viewHierarchy", asked)).json()) as never);
  }

  /** A tap, or a press as long as `seconds`. */
  async press(x: number, y: number, seconds?: number): Promise<void> {
    await this.#ask("touch", { x, y, ...(seconds === undefined ? {} : { duration: seconds }) });
  }

  async swipe(
    [startX, startY]: readonly [number, number],
    [endX, endY]: readonly [number, number],
    duration: number,
  ): Promise<void> {
    await this.#ask("swipeV2", { startX, startY, endX, endY, duration, appIds: [APP] });
  }

  async type(text: string): Promise<void> {
    await this.#ask("inputText", { text, appIds: [APP] });
  }

  async home(): Promise<void> {
    await this.#ask("pressButton", { button: "home" });
  }

  async turn(orientation: "portrait" | "landscapeLeft" | "landscapeRight"): Promise<void> {
    await this.#ask("setOrientation", { orientation });
  }
}

/** Where the driver listens in this Mac: Maestro takes any free port for it. */
export async function findDriver(ms = 240_000): Promise<Driver> {
  for (const until = Date.now() + ms; Date.now() < until; await Bun.sleep(1_000)) {
    const { stdout } = spawnSync("lsof", ["-nP", "+c", "0", "-iTCP", "-sTCP:LISTEN"], {
      encoding: "utf8",
    });
    for (const line of stdout.split("\n")) {
      const port = /^maestro.*:(\d+) \(LISTEN\)/.exec(line)?.[1];
      if (port === undefined) continue;
      const at = `http://127.0.0.1:${port}`;
      const answer = await fetch(`${at}/status`).catch(() => null);
      if (answer?.ok) return new Driver(at);
    }
  }
  throw new Error("Maestro's driver did not come up in the simulator");
}

/** What the robot's simulator and server are to it. */
export interface Around {
  /** The simulator, for `simctl`. */
  readonly udid: string;
  /** The titles of chats and of threads worth reading: long ones. */
  readonly chats: readonly string[];
  readonly threads: readonly string[];
  /** Something other devices and agents do meanwhile; says what. */
  readonly news: (random: () => number) => Promise<string>;
  readonly moments: () => readonly Moment[];
  /** Trial: another device writes this to the chat, or an agent posts in its thread. */
  readonly write: (at: number, text: string) => Promise<unknown>;
  readonly post: (at: number) => Promise<unknown>;
  /** How often `words` stand in the chats' files as a message of the reader's. */
  readonly said: (words: string) => number;
  /** Every chat that is paused goes on. */
  readonly goOn: () => Promise<unknown>;
  readonly onTablet: boolean;
  /** Where its pictures and its own log go. */
  readonly out: string;
}

interface Found {
  readonly what: string;
  readonly at: number;
  readonly doing: number;
}

const SIZES = ["medium", "large", "large", "extra-large", "extra-extra-extra-large"];

export async function robotUses(
  driver: Driver,
  around: Around,
  { seed, minutes }: { readonly seed: number; readonly minutes: number },
): Promise<{ readonly report: string; readonly found: readonly string[] }> {
  const random = numbers(seed);
  const between = (least: number, most: number) => least + random() * (most - least);
  const simctl = (...args: string[]) =>
    spawnSync("xcrun", ["simctl", ...args], { encoding: "utf8" }).stdout ?? "";

  let count = 0;
  const log = join(around.out, "robot.jsonl");
  const note = (what: Record<string, unknown>) =>
    appendFileSync(log, `${JSON.stringify({ t: new Date().toISOString(), n: count, ...what })}\n`);
  const found: Found[] = [];
  const picture = (name: string) => {
    const file = `robot-${count}-${name}.jpg`;
    simctl("io", around.udid, "screenshot", "--type=jpeg", join(around.out, file));
    return file;
  };
  const finds = (what: string, name: string) => {
    found.push({ what: `${what} (${picture(name)})`, at: Date.now(), doing: count });
    note({ found: what });
  };

  /** The app's process on this Mac, as `simctl` says it: "app.ompapp.native: 4711". */
  let running: number | null = null;
  const launch = () => {
    running = Number(/: (\d+)/.exec(simctl("launch", around.udid, APP))?.[1]) || null;
  };
  const terminate = () => {
    simctl("terminate", around.udid, APP);
    running = null;
  };
  const lives = (pid: number): boolean => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };

  const tap = async (thing: Thing, seconds?: number) => {
    const at = (from: number, size: number) => from + size * between(0.35, 0.65);
    note({ press: thing.name.slice(0, 80), kind: thing.kind, seconds });
    await driver.press(at(thing.x, thing.width), at(thing.y, thing.height), seconds);
  };
  const named = (things: readonly Thing[], name: RegExp) =>
    inReach(things).find((thing) => name.test(thing.name));
  const box = (things: readonly Thing[]) =>
    inReach(things).find((thing) => thing.id === "message-box");
  /** Presses what is called `name` once it is there; whether it came. */
  const presses = async (name: RegExp, ms = 6_000): Promise<boolean> => {
    for (const until = Date.now() + ms; Date.now() < until; await Bun.sleep(300)) {
      const thing = named(await driver.shown(), name);
      if (thing === undefined) continue;
      await tap(thing);
      return true;
    }
    return false;
  };

  const OUT = /^(OK|Hide keyboard|Done|Cancel|Not now|Close|Close (?!thread).*)$/;
  /** Back to a chat with nothing over it, by what a person would try; an app that does not let one out is opened anew. */
  const toChat = async (): Promise<void> => {
    for (let tries = 0; tries < 12; tries += 1) {
      const things = await driver.shown();
      if (box(things) !== undefined && named(things, OUT) === undefined) return;
      const app = appOf(things);
      const { width, height } = app ?? { width: 390, height: 844 };
      const out = named(things, OUT);
      const search = named(things, /^Search chats$/);
      // On an iPad they stand beside the chat: it is a keyboard then that hides the chat's box, or a page with a way back.
      const beside = search !== undefined && search.x + search.width < width / 2;
      const back = inReach(things).find(
        ({ id, name }) => id === "BackButton" || /^(Back|Chat)$/.test(name),
      );
      if (out !== undefined && tries % 3 !== 2) await tap(out);
      else if (beside && app !== undefined && overKeyboard(things, app) < app.y + height)
        await driver.press(width * 0.962, height * 0.945);
      else if (beside && back !== undefined && tries % 3 !== 2) await tap(back);
      // The chats slid in over the chat go away to the left, any other page to the right: from its edge, or from within.
      else if (search !== undefined && !beside)
        await driver.swipe([width * 0.75, height * 0.45], [width * 0.05, height * 0.45], 0.2);
      else
        await driver.swipe(
          [width * (tries % 2 === 0 ? 0.01 : 0.3), height * 0.5],
          [width * 0.95, height * 0.5],
          0.2,
        );
      await Bun.sleep(700);
    }
    const names = inReach(await driver.shown()).map(({ name }) => name.slice(0, 40));
    if (names.some((name) => name.startsWith("Message "))) return;
    finds(`no way back to a chat from: ${[...new Set(names)].slice(0, 12).join(" | ")}`, "stuck");
    terminate();
    launch();
    await Bun.sleep(4_000);
  };

  const scrolls = async (things: readonly Thing[]): Promise<boolean> => {
    const list = pick(
      random,
      inReach(things).filter(({ kind, height }) => kind === KIND.scroll && height > 150),
      ({ width, height }) => width * height,
    );
    const app = appOf(things);
    if (list === undefined || app === undefined) return false;
    const top = Math.max(list.y, app.y + 60);
    const bottom = Math.min(list.y + list.height, app.y + app.height - 30);
    const x = list.x + list.width * between(0.2, 0.8);
    const [near, far] = [between(0.1, 0.35), between(0.6, 0.9)].map(
      (share) => top + (bottom - top) * share,
    ) as [number, number];
    const seconds = between(0.06, 0.5);
    const up = random() < 0.6;
    note({ scroll: up ? "up" : "down", by: Math.round(far - near), seconds });
    await driver.swipe([x, up ? near : far], [x, up ? far : near], seconds);
    return true;
  };

  /** A few scrolls as someone reads: on from one another, or after a look. */
  const reads = async (times: number) => {
    for (let time = 0; time < times; time += 1) {
      if (!(await scrolls(await driver.shown()))) return;
      await Bun.sleep(between(0, 1_200));
    }
  };

  const sent: { readonly words: string; readonly doing: number }[] = [];
  const pressed = new Map<string, number>();
  const doings: readonly {
    readonly name: string;
    readonly often: number;
    readonly run: () => Promise<unknown>;
  }[] = [
    {
      name: "presses something",
      often: 38,
      run: async () => {
        const seen = (thing: Thing) => pressed.get(plain(thing.name)) ?? 0;
        // What was pressed seldom comes first, so the robot gets about.
        const thing = pick(random, pressable(await driver.shown()), (one) => 1 / (1 + seen(one)));
        if (thing === undefined) return;
        pressed.set(plain(thing.name), seen(thing) + 1);
        await tap(thing, random() < 0.05 ? 0.8 : undefined);
      },
    },
    { name: "scrolls", often: 20, run: async () => scrolls(await driver.shown()) },
    {
      name: "reads a chat",
      often: 8,
      run: async () => {
        await toChat();
        const title = pick(random, around.chats) ?? "";
        const row = new RegExp(`^${title}, `);
        if (named(await driver.shown(), row) === undefined) await presses(/^Chats$/, 2_000);
        await presses(row);
        await reads(between(2, 9));
        if (random() < 0.3) await presses(/^Jump to latest/, 1_000);
      },
    },
    {
      name: "reads a thread",
      often: 6,
      run: async () => {
        await toChat();
        await presses(/^Chats$/, 2_000);
        await presses(/^Dashboard/);
        await presses(/^Workbench$/);
        const title = pick(random, around.threads) ?? "";
        if (!(await presses(new RegExp(`^${title}`)))) return;
        await reads(between(2, 7));
        const reply = inReach(await driver.shown()).find((thing) => thing.id === "thread-reply");
        if (reply === undefined || random() < 0.5) return;
        await tap(reply);
        await driver.type(`A word from the robot at ${count}`);
        await presses(/^Send reply$/, 2_000);
      },
    },
    {
      name: "writes to a chat",
      often: 7,
      run: async () => {
        await toChat();
        const into = box(await driver.shown());
        if (into === undefined) return;
        const words = `robot ${seed}-${count} ${pick(random, ASKED)}`.trim();
        await tap(into);
        await driver.type(words);
        const goes = await presses(/^Send$/, 4_000);
        if (goes) sent.push({ words, doing: count });
        note({ [goes ? "sent" : "typed"]: words });
      },
    },
    {
      name: "types somewhere",
      often: 4,
      run: async () => {
        const into = pick(
          random,
          inReach(await driver.shown()).filter(
            ({ kind, id }) =>
              id !== "message-box" &&
              (kind === KIND.field || kind === KIND.area || kind === KIND.search),
          ),
        );
        if (into === undefined) return;
        await tap(into);
        await driver.type("robot");
      },
    },
    {
      name: "swipes to a side",
      often: 5,
      run: async () => {
        const app = appOf(await driver.shown());
        if (app === undefined) return;
        const y = app.height * between(0.25, 0.75);
        const [left, right] = [app.width * between(0.02, 0.4), app.width * between(0.7, 0.97)];
        const back = random() < 0.6;
        note({ swipe: back ? "right" : "left" });
        await driver.swipe([back ? left : right, y], [back ? right : left, y], between(0.08, 0.4));
      },
    },
    {
      name: "taps the clock",
      often: 3,
      run: async () => {
        const app = appOf(await driver.shown());
        await driver.press((app?.width ?? 390) * between(0.1, 0.9), between(8, 20));
      },
    },
    {
      name: "puts the app away and comes back",
      often: 3,
      run: async () => {
        await driver.home();
        await Bun.sleep(between(500, 12_000));
        launch();
      },
    },
    {
      name: "ends the app and opens it",
      often: 1,
      run: async () => {
        terminate();
        await Bun.sleep(between(200, 3_000));
        launch();
        await Bun.sleep(1_500);
      },
    },
    {
      name: "changes the size of all type",
      often: 0.7,
      run: async () => {
        const size = pick(random, SIZES) ?? "large";
        note({ size });
        simctl("ui", around.udid, "content_size", size);
      },
    },
    {
      name: "turns the device",
      often: around.onTablet ? 2 : 0,
      run: async () =>
        driver.turn(pick(random, ["portrait", "landscapeLeft", "landscapeRight"]) ?? "portrait"),
    },
    {
      name: "hears news",
      often: 8,
      run: async () => {
        void around
          .news(random)
          .catch((failure: unknown) => `no news: ${failure}`)
          .then((news) => note({ news }));
      },
    },
  ];

  const bad = new Set<string>();
  /** What holds on every screen; a screen with nothing on it is looked at once more. */
  const looks = async () => {
    if (running !== null && !lives(running)) {
      finds("the app ended by itself", "ended");
      launch();
      await Bun.sleep(3_000);
    }
    const things = await driver.shown();
    for (const words of notWords(things.map(({ name }) => name)))
      if (!bad.has(words)) {
        bad.add(words);
        finds(`shows "${words}"`, "words");
      }
    const app = appOf(things);
    if (app !== undefined && app.name !== own) {
      note({ inFront: app.name });
      launch();
      return;
    }
    const empty = (all: readonly Thing[]) =>
      !inReach(all).some(({ kind, name }) => kind !== KIND.application && name !== "");
    if (!empty(things)) return;
    await Bun.sleep(3_000);
    if (empty(await driver.shown())) finds("shows nothing at all for three seconds", "empty");
  };

  launch();
  await Bun.sleep(3_000);
  const own = appOf(await driver.shown())?.name;
  await toChat();
  const began = Date.now();
  const before = around.moments().length;
  const done = new Map<string, number>();
  let failed = 0;
  let told = before;
  // Trial: a chat left further up is opened again, and another device writes to it a moment later.
  const names = [/^call_tool thread_open .*What a robot reads/, /^call_tool thread_open .*What else it reads/];
  const opens = async (at: number): Promise<boolean> => {
    const row = names[at] as RegExp;
    if (named(await driver.shown(), row) === undefined) await presses(/^Chats$/, 2_000);
    return presses(row, 4_000);
  };
  for (const at of [0, 1]) {
    for (const text of ["stream_figures", "say hello", "stream_figures", "say hello"]) {
      await around.write(at, text);
      await Bun.sleep(7_000);
    }
    for (let n = 0; n < 5; n += 1) {
      await around.post(at);
      await Bun.sleep(1_200);
    }
  }
  while (Date.now() - began < minutes * 60_000) {
    count += 1;
    const at = count % 2;
    try {
      if (count % 14 === 0 && around.onTablet) {
        const to = pick(random, ["portrait", "landscapeLeft"] as const) ?? "portrait";
        note({ turn: to });
        await driver.turn(to);
        await Bun.sleep(1_500);
      }
      await toChat();
      note({ doing: `opens ${at}` });
      if (!(await opens(at))) note({ failed: "not opened" });
      await Bun.sleep(between(600, 1_500));
      const app = appOf(await driver.shown()) ?? { x: 0, y: 0, width: 390, height: 844 };
      const x = app.width * between(0.55, 0.85);
      for (let n = 1 + Math.floor(random() * 4); n > 0; n -= 1) {
        const up = random() < 0.75;
        const [near, far] = [app.height * between(0.15, 0.3), app.height * between(0.5, 0.72)];
        note({ scroll: up ? "up" : "down", by: Math.round(far - near) });
        await driver.swipe([x, up ? near : far], [x, up ? far : near], between(0.08, 0.5));
        await Bun.sleep(between(100, 900));
      }
      await Bun.sleep(between(400, 1_300));
      if (!(await presses(/^New chat$/, 3_000))) note({ failed: "no new chat" });
      await Bun.sleep(between(500, 2_000));
      if (random() < 0.6) {
        await around.post(at);
        note({ news: "posted" });
        await Bun.sleep(between(300, 2_500));
      }
      const banner = named(await driver.shown(), /^Open$/);
      if (banner !== undefined) await tap(banner);
      else await opens(at);
      note({ doing: `is back in ${at}` });
      await looks();
      const thought = named(await driver.shown(), /^thinking$/);
      if (thought !== undefined && random() < 0.5) await tap(thought);
      await Bun.sleep(between(0, 2_600));
      await around.write(at, "say hello");
      note({ news: "said hello" });
      await Bun.sleep(2_500);
      failed = 0;
    } catch (failure) {
      note({ failed: String(failure).slice(0, 300) });
      failed += 1;
      if (failed === 8) break;
      await Bun.sleep(2_000);
    }
    const seen = around.moments();
    for (const moment of seen.slice(told))
      if (moment.type === "jump" && (moment.px ?? 0) >= 40)
        note({ told: `${moment.name} ${moment.px}`, at: (moment as { t?: string }).t });
    told = seen.length;
  }
  while (Date.now() - began < 0) {
    count += 1;
    const doing = pick(random, doings, ({ often }) => often);
    if (doing === undefined) break;
    note({ doing: doing.name });
    done.set(doing.name, (done.get(doing.name) ?? 0) + 1);
    try {
      await doing.run();
      await Bun.sleep(between(30, 900));
      await looks();
      // Every now and then the robot is to find back by itself, wherever it came.
      if (count % 40 === 0) await toChat();
      failed = 0;
    } catch (failure) {
      note({ failed: String(failure).slice(0, 300) });
      failed += 1;
      if (failed === 8) {
        finds(`the driver does not answer any more: ${String(failure).slice(0, 200)}`, "driver");
        break;
      }
      await Bun.sleep(2_000);
    }
    const moments = around.moments();
    const worth = moments
      .slice(told)
      .find(({ type, px = 0 }) => (type === "jump" && px >= 60) || type === "misfit");
    if (worth !== undefined) note({ told: worth, picture: picture(worth.type) });
    told = moments.length;
  }
  const lasted = (Date.now() - began) / 60_000;
  simctl("ui", around.udid, "content_size", "large");
  // What was sent last still goes, and omp writes a message into its chat's file as its turn ends: one that had omp ask
  // something is in no file until the question is answered, and nobody does.
  const missing = () =>
    sent.filter(({ words }) => !words.endsWith("ask_user") && around.said(words) === 0);
  launch();
  // One sent into a chat the robot had paused waits there, in no file.
  await around.goOn().catch((failure) => note({ failed: String(failure).slice(0, 200) }));
  for (const until = Date.now() + 120_000; missing().length > 0 && Date.now() < until; )
    await Bun.sleep(2_000);
  for (const { words, doing } of missing())
    found.push({ what: `"${words}" is in no chat`, at: Date.now(), doing });
  for (const { words, doing } of sent)
    if (around.said(words) > 1)
      found.push({ what: `"${words}" is in its chat more than once`, at: Date.now(), doing });

  const report = [
    `${count} doings in ${lasted.toFixed(0)} minutes, seed ${seed}; ${sent.length} messages sent.`,
    "",
    ...momentTable(around.moments().slice(before)),
    "",
    "| What the robot did | Times |",
    "|---|---|",
    ...[...done.entries()].map(([name, times]) => `| ${name} | ${times} |`),
    "",
    `Pressed ${pressed.size} different things.`,
  ].join("\n");
  writeFileSync(
    join(around.out, "robot-pressed.json"),
    JSON.stringify(Object.fromEntries([...pressed].sort(([, a], [, b]) => b - a)), null, 1),
  );
  return { report, found: found.map(({ what, doing }) => `${what}, at doing ${doing}`) };
}
