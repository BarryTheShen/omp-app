import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NAME } from "./called";
import { type Server, until } from "./server";
import { WAITING } from "./words";

/** Something on screen, as the app's robot tells it (`cpp/robot.cpp`), with its place on the screen. */
export interface Item {
  readonly kind: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** What of it is seen, where a scrolled view or a panel cuts it. */
  readonly seen?: Pick<Item, "x" | "y" | "w" | "h">;
  readonly text?: string;
  readonly name?: string;
  readonly id?: string;
  readonly disabled?: boolean;
  readonly focus?: boolean;
  readonly checked?: boolean;
  /** The row of the chat in the window you are in. */
  readonly selected?: boolean;
  readonly color?: string;
  readonly px?: number;
  /** Where its words are drawn, for what draws words itself. */
  readonly drawn?: Pick<Item, "x" | "y" | "w" | "h">;
  /** Its words end in "…": there is no room for all of them. */
  readonly cut?: boolean;
  /** Its turn in what is drawn: a later one is over (or in) an earlier one. */
  readonly turn: number;
  // Only in `whole`: scrolled out of sight; how much it is faded; its weight; an icon by its name; a box and its colours.
  readonly out?: boolean;
  readonly opacity?: number;
  readonly weight?: number;
  readonly icon?: string;
  readonly box?: boolean;
  readonly fill?: string;
  readonly line?: string;
  readonly radius?: number;
}

export type Rect = Pick<Item, "x" | "y" | "w" | "h">;

/** Something that does not fit: how it is wrong, where by the app's own files, by how much, and what it says. */
interface Misfit {
  readonly kind: string;
  readonly place: string;
  readonly px: number;
  readonly words: string;
}
type Words = string | RegExp;

/** Which item is meant: all that is given must fit. `says`: its text or its name. */
export interface Which {
  readonly says?: Words;
  readonly text?: Words;
  readonly name?: Words;
  readonly id?: string;
  readonly kind?: Words;
  /** Only within this place: a rectangle, or an item (then only what is in it or over it). */
  readonly in?: Rect | Item;
  /** Of several, this one from the top (0 the first; -1 the last). */
  readonly at?: number;
  /** Of several, the one drawn over the others. */
  readonly top?: true;
}

/** The app may stand still this long, and no longer, for anything a person does (on the test machine). */
export const STILL_MS = 200;

const fits = (words: Words | undefined, value: string | undefined): boolean =>
  words === undefined ||
  (value !== undefined && (typeof words === "string" ? value.trim() === words : words.test(value)));
export const inside = (rect: Rect | Item, item: Item): boolean => {
  if ("turn" in rect && item.turn <= rect.turn) return false;
  const seen = item.seen ?? item;
  const x = seen.x + seen.w / 2;
  const y = seen.y + seen.h / 2;
  return x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
};
const run = (program: string, ...args: string[]): string => {
  const { status, stdout, stderr } = spawnSync(program, args, { encoding: "utf8" });
  if (status !== 0) throw new Error(`${program} ${args.join(" ")}: ${stderr || status}`);
  return stdout;
};

/** `place` as it stands in this look: an item's turn is another one once a chat before it has more or fewer rows. */
const now = (items: readonly Item[], place: Rect | Item): Rect | Item =>
  ("turn" in place &&
    items.find(
      (item) =>
        item.kind === place.kind &&
        item.id === place.id &&
        item.name === place.name &&
        item.x === place.x &&
        item.y === place.y,
    )) ||
  place;

/** Those of `items` that are meant. */
export function pick(items: readonly Item[], which: Which): Item[] {
  const place = which.in && now(items, which.in);
  const found = items.filter(
    (item) =>
      (which.says === undefined || fits(which.says, item.text) || fits(which.says, item.name)) &&
      fits(which.text, item.text) &&
      fits(which.name, item.name) &&
      fits(which.kind, item.kind) &&
      (which.id === undefined || item.id === which.id) &&
      (place === undefined || inside(place, item)),
  );
  if (which.top === true) return found.slice(-1);
  if (which.at === undefined) return found;
  const one = found.sort((a, b) => a.y - b.y || a.x - b.x).at(which.at);
  return one === undefined ? [] : [one];
}

/** The installed desktop app in a window of its own, used as a person uses it: mouse, keys, and what is on screen. */
export class Desktop {
  #app: ChildProcess | undefined;
  #robot: Socket | undefined;
  #answers = "";
  #waiting: ((line: string) => void)[] = [];

  private constructor(
    readonly root: string,
    readonly size: readonly [number, number],
    readonly scale: number,
  ) {}

  /** An app nobody has opened yet. */
  static async installed(
    options: { size?: readonly [number, number]; scale?: number } = {},
  ): Promise<Desktop> {
    const root = await mkdtemp(join(tmpdir(), "desk-app-"));
    await mkdir(join(root, "home"));
    return new Desktop(root, options.size ?? [1280, 800], options.scale ?? 1);
  }

  /** Opens it for the first time, paired with `server`. */
  static async open(
    server: Server,
    options: { size?: readonly [number, number]; scale?: number; origin?: string } = {},
  ): Promise<Desktop> {
    const app = await Desktop.installed(options);
    await app.start();
    try {
      await app.pair(options.origin ?? server.origin, server.code());
    } catch (failure) {
      await keep(app, "pairing");
      throw failure;
    }
    return app;
  }

  async pair(origin: string, code: string): Promise<void> {
    await this.enter(origin, code);
    await this.one({ says: /^New chat/ }, 30_000);
  }

  /** Asks to pair with the server at `origin`. */
  async enter(origin: string, code: string): Promise<void> {
    await this.press({ name: "Server address" });
    this.key("ctrl+a");
    this.type(origin);
    await this.press({ name: "One-time code" });
    this.key("ctrl+a");
    this.type(code);
    this.key("Return");
  }

  /** What said last that it waits, in a place asked for (`words`). */
  waitedFor = "";
  /** When it was last started (`Date.now()`). */
  began = 0;

  /** What stood in the window as it first answered, about its first frame (`start`'s `first`). */
  first: Item[] = [];

  get #env(): Record<string, string> {
    const home = join(this.root, "home");
    return {
      ...(process.env as Record<string, string>),
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
      XDG_DATA_HOME: join(home, ".local/share"),
      XDG_STATE_HOME: join(home, ".local/state"),
      XDG_CACHE_HOME: join(home, ".cache"),
      // One app at a time is by its run folder: each test's app has its own.
      XDG_RUNTIME_DIR: this.root,
      DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS ?? "",
      QT_QPA_PLATFORM: "xcb",
      QT_SCALE_FACTOR: String(this.scale),
      OMP_DESKTOP_ROBOT: join(this.root, "robot"),
      OMP_DESKTOP_STALLS: "1",
      // The tests run as root, where Chromium's own sandbox does not start: a page of a notebook or a chat ended the app.
      QTWEBENGINE_DISABLE_SANDBOX: "1",
      // What Qt says of itself, such as `qt.qml.gc.statistics.debug=true` (each run of its garbage collector).
      ...(process.env.OMP_TEST_QT_LOG ? { QT_LOGGING_RULES: process.env.OMP_TEST_QT_LOG } : {}),
    };
  }

  /** What the system runs for a link, or for another click on the app's icon: how it ended. */
  async launch(...args: string[]): Promise<number | null> {
    const log = openSync(join(this.root, "app.log"), "a");
    const app = spawn("omp-desktop", args, { env: this.#env, stdio: ["ignore", log, log] });
    return new Promise((resolve) => app.once("exit", resolve));
  }

  /**
   * Starts it (again, after `quit`) with the settings and keys it had; `settled: false` gives it back while it still draws.
   * `link`: by a link to a chat.
   */
  async start({
    settled = true,
    first = false,
    link,
  }: {
    settled?: boolean;
    first?: boolean;
    link?: string;
  } = {}): Promise<void> {
    const socket = join(this.root, "robot");
    const log = openSync(join(this.root, "app.log"), "a");
    this.#more = [];
    this.began = Date.now();
    this.#app = spawn("omp-desktop", link === undefined ? [] : [link], {
      env: this.#env,
      stdio: ["ignore", log, log],
    });
    this.#robot = await until("the app's window", () => this.#reach(socket), 30_000);
    if (first) this.first = await this.see();
    const window = await until("the app's window", () => this.#window()).catch((failure: Error) => {
      // A window that never came says why in the app's own words.
      throw new Error(`${failure.message}: ${this.log().slice(-1_500)}`);
    });
    this.#sized(window, this.size);
    run("xdotool", "windowfocus", "--sync", window);
    // With OMP_TEST_GDB a debugger waits beside it, and writes where a crash was.
    if (process.env.OMP_TEST_GDB === "1") {
      const watch = [
        "-ex",
        "handle SIGPIPE SIGUSR2 nostop noprint pass",
        "-ex",
        "continue",
        "-ex",
        "bt 70",
        "-ex",
        "thread apply all bt 14",
      ];
      const into = openSync(join(this.root, "gdb.log"), "a");
      spawn("gdb", ["-q", "-batch", "-p", String(this.#app.pid), ...watch], {
        stdio: ["ignore", into, into],
      });
      await Bun.sleep(3_000);
    }
    if (!settled) return;
    await this.settle();
    await this.stood();
  }

  #windows(): string[] {
    const pid = String(this.#app?.pid);
    const all = ["search", "--onlyvisible", "--all", "--pid", pid, "--name", NAME];
    const found = spawnSync("xdotool", all, { encoding: "utf8" }).stdout.trim();
    return found === "" ? [] : found.split("\n");
  }
  #window(): string | undefined {
    return this.#windows().find((window) => !this.#more.includes(window));
  }
  /** The windows of the app opened after the first, in their order. */
  #more: string[] = [];

  /** Opens a second window of the app over the first. From then on what is seen and pressed is in the one with the keys. */
  async second(): Promise<void> {
    const before = this.#windows();
    this.key("ctrl+shift+n");
    const one = await until(
      "a second window",
      () => this.#windows().find((window) => !before.includes(window)),
      20_000,
    );
    this.#more.push(one);
    this.#sized(one, this.size);
    await this.#toFront(one);
  }
  /** The first window over the second, or the second over the first again. */
  async toFirst(): Promise<void> {
    await this.#toFront(await until("the first window", () => this.#window()));
  }
  async toSecond(): Promise<void> {
    const second = this.#more.at(-1);
    if (second === undefined) throw new Error("there is no second window");
    await this.#toFront(second);
  }
  async #toFront(window: string): Promise<void> {
    run("xdotool", "windowactivate", "--sync", window, "windowfocus", "--sync", window);
    await until("the window in front", async () => (await this.see()).length > 0);
    await this.settle();
  }
  /** Closes the second window, by the window manager's key. */
  async closeSecond(): Promise<void> {
    await this.toSecond();
    const second = this.#more.pop() as string;
    this.key("alt+F4");
    await until("the second window gone", () => !this.#windows().includes(second));
    await this.toFirst();
  }

  #sized(window: string, size: readonly [number, number]): void {
    run("xdotool", "windowmove", window, "0", "0", "windowsize", window, ...size.map(String));
  }

  /** Makes the window another size, as dragging its corner does. */
  async resize(...size: readonly [number, number]): Promise<void> {
    this.#sized(await until("the app's window", () => this.#window()), size);
    await this.settle();
  }

  #reach(path: string): Promise<Socket | undefined> {
    return new Promise((resolve) => {
      const socket = connect(path);
      socket.once("error", () => resolve(undefined));
      socket.once("connect", () => {
        socket.on("data", (chunk: Buffer) => {
          this.#answers += chunk.toString();
          for (
            let end = this.#answers.indexOf("\n");
            end !== -1;
            end = this.#answers.indexOf("\n")
          ) {
            const line = this.#answers.slice(0, end);
            this.#answers = this.#answers.slice(end + 1);
            this.#waiting.shift()?.(line);
          }
        });
        socket.once("close", () => {
          for (const waiting of this.#waiting.splice(0)) waiting("{}");
        });
        resolve(socket);
      });
    });
  }

  async #ask<T>(what: string): Promise<T> {
    if (this.ended !== undefined)
      throw new Error(`the app ended (${this.ended}): ${this.log().slice(-600)}`);
    const answer = new Promise<string>((resolve) => this.#waiting.push(resolve));
    this.#robot?.write(`${JSON.stringify({ do: what })}\n`);
    const line = await Promise.race([answer, Bun.sleep(30_000).then(() => undefined)]);
    if (this.ended !== undefined)
      throw new Error(`the app ended (${this.ended}): ${this.log().slice(-600)}`);
    if (line === undefined) {
      const where = spawnSync(
        "gdb",
        ["-q", "-batch", "-p", String(this.#app?.pid), "-ex", "bt 40"],
        { encoding: "utf8", timeout: 60_000 },
      );
      console.log(
        `STANDS STILL\n${where.stdout
          .split("\n")
          .filter((each) => each.startsWith("#"))
          .join("\n")}`,
      );
      throw new Error("the app stands still: no answer for 30 s");
    }
    return JSON.parse(line) as T;
  }

  get pid(): number | undefined {
    return this.#app?.pid;
  }

  /** How it ended, when it did: its exit code, or the signal of a crash. */
  get ended(): string | undefined {
    const app = this.#app;
    if (app === undefined) return undefined;
    return app.signalCode ?? (app.exitCode === null ? undefined : `code ${app.exitCode}`);
  }

  /** All that is on screen, from the top; `whole`: with what is scrolled out of view, icons and boxes. */
  async see(how: "see" | "whole" = "see"): Promise<Item[]> {
    const told = await this.#ask<{ windows?: (Rect & { active: boolean; items: Item[] })[] }>(how);
    const all = told.windows ?? [];
    // Of several windows of the app the one with the keys: the others lie under it.
    const windows = this.#more.length === 0 ? all : all.filter((window) => window.active);
    const moved = <R extends Rect>(rect: R, by: Rect): R => ({
      ...rect,
      x: (rect.x + by.x) * this.scale,
      y: (rect.y + by.y) * this.scale,
      w: rect.w * this.scale,
      h: rect.h * this.scale,
    });
    let turn = 0;
    return windows.flatMap((window) =>
      window.items.map((item) => ({
        ...moved(item, window),
        turn: turn++,
        kind: item.kind.replace(/(?:_QMLTYPE_\d+|_QML_\d+)+$/, ""),
        ...(item.seen === undefined ? {} : { seen: moved(item.seen, window) }),
        ...(item.drawn === undefined ? {} : { drawn: moved(item.drawn, window) }),
      })),
    );
  }

  async all(which: Which): Promise<Item[]> {
    return pick(await this.see(), which);
  }

  /** The item meant, once it is there. */
  async one(which: Which, withinMs = 10_000): Promise<Item> {
    try {
      return await until("it", async () => (await this.all(which)).at(0), withinMs);
    } catch {
      const words = (await this.see()).flatMap((item) => item.name ?? item.text ?? []);
      throw new Error(
        `not on screen within ${withinMs / 1000} s: ${describe(which)}\non screen: ${[...new Set(words)].join(" | ").slice(0, 1500)}`,
      );
    }
  }

  /**
   * As `one`, once it stays where it is: two looks in a row see it at the same place. In a panel that opens, or a list that
   * gets a row, the pointer came to where it had been.
   */
  async still(which: Which, withinMs = 10_000): Promise<Item> {
    let before = await this.one(which, withinMs);
    for (let looks = 0; looks < 40; looks += 1) {
      const now = await this.one(which, withinMs);
      if (now.x === before.x && now.y === before.y && now.w === before.w && now.h === before.h)
        return now;
      before = now;
    }
    return before;
  }

  async gone(which: Which, withinMs = 10_000): Promise<void> {
    await until(
      `gone: ${describe(which)}`,
      async () => (await this.all(which)).length === 0,
      withinMs,
    );
  }

  /** A press goes where the thing was first seen, for a test that takes the time; else it waits for it to stay there. */
  atOnce = false;

  /** Presses it, in the middle of what is seen of it. */
  async press(
    which: Which | Item,
    options: {
      /** 8 and 9 are the ones at the mouse's side. */
      button?: 1 | 2 | 3 | 8 | 9;
      times?: number;
      orElse?: Which;
      withinMs?: number;
    } = {},
  ): Promise<void> {
    let item: Item;
    if ("x" in which) item = which;
    else {
      try {
        const within = options.orElse === undefined ? options.withinMs : 1_000;
        item = await (this.atOnce ? this.one(which, within) : this.still(which, within));
      } catch (failure) {
        if (options.orElse === undefined) throw failure;
        item = await this.one(options.orElse, options.withinMs);
      }
    }
    const at = item.seen ?? item;
    this.move(at.x + at.w / 2, at.y + at.h / 2);
    run(
      "xdotool",
      "click",
      "--repeat",
      String(options.times ?? 1),
      "--delay",
      "60",
      String(options.button ?? 1),
    );
  }

  move(x: number, y: number): void {
    run("xdotool", "mousemove", String(Math.round(x)), String(Math.round(y)));
  }

  /** Takes it at one place and lets it go at another. */
  drag(from: readonly [number, number], to: readonly [number, number]): void {
    this.move(...from);
    run("xdotool", "mousedown", "1");
    for (let part = 1; part <= 20; part += 1) {
      const between = (a: number, b: number): number => a + ((b - a) * part) / 20;
      this.move(between(from[0], to[0]), between(from[1], to[1]));
    }
    run("xdotool", "mouseup", "1");
  }

  type(words: string): void {
    run("xdotool", "type", "--delay", "8", "--", words);
  }

  key(...names: string[]): void {
    // A function key by its place on the keyboard: by its name xdotool holds Alt down with it.
    const keys = names.map((one) =>
      one.replace(/\bF(\d+)$/i, (_, n) =>
        String(Number(n) <= 10 ? 66 + Number(n) : 84 + Number(n)),
      ),
    );
    run("xdotool", "key", "--delay", "30", ...keys);
  }

  /** Puts a picture on the clipboard, as copying one in another app does. */
  async copyPicture(folder: string, size = "240x140"): Promise<void> {
    const file = join(folder, "copied.png");
    // 8 bits a colour, as a screenshot has: about 100 KB at this size.
    run("convert", "-size", size, "plasma:fractal", "-seed", "7", "-depth", "8", file);
    // xclip stays, to hand the picture out when it is asked for.
    const holder = spawn("xclip", ["-selection", "clipboard", "-t", "image/png", "-i", file], {
      stdio: "ignore",
      detached: true,
    });
    holder.unref();
    await Bun.sleep(300);
  }

  /** Copies text. */
  copyText(text: string): void {
    spawnSync("xclip", ["-i", "-selection", "clipboard"], {
      input: text,
      stdio: ["pipe", "ignore", "ignore"],
      timeout: 5_000,
    });
  }

  /** Copies a file, as a file manager does. */
  copyFile(path: string): void {
    // xclip goes on by itself, to hand it out when it is asked for.
    spawnSync(
      "bash",
      ["-c", `printf 'file://%s\\n' "$0" | xclip -i -selection clipboard -t text/uri-list`, path],
      { timeout: 5_000 },
    );
  }

  /** Turns the wheel over it, with `held` down: notches down, or up when negative. */
  wheel(over: Rect, notches: number, held?: "shift"): void {
    this.move(over.x + over.w / 2, over.y + over.h / 2);
    run(
      "xdotool",
      ...(held === undefined ? [] : ["keydown", held]),
      "click",
      "--repeat",
      String(Math.abs(notches)),
      "--delay",
      "40",
      notches > 0 ? "5" : "4",
      ...(held === undefined ? [] : ["keyup", held]),
    );
  }

  /** Waits until what is on screen holds still. */
  async settle(withinMs = 5_000): Promise<Item[]> {
    let last = "";
    const end = Date.now() + withinMs;
    for (;;) {
      const items = await this.see();
      const now = JSON.stringify(items);
      if (now === last || Date.now() > end) return items;
      last = now;
      await Bun.sleep(120);
    }
  }

  /** What does not fit on the screen, now and still a second later: the app's own look at itself (`cpp/misfits.cpp`). */
  async misfits(): Promise<string[]> {
    await this.settle(1_000);
    const look = async (): Promise<string[]> => {
      const { misfits = [] } = await this.#ask<{ misfits?: Misfit[] }>("fits");
      return misfits.map(({ kind, place, px, words }) => `${kind}: ${place} (${px} px): ${words}`);
    };
    const first = await look();
    if (first.length === 0) return [];
    await Bun.sleep(1_000);
    const second = new Set(await look());
    return first.filter((one) => second.has(one));
  }

  /** The longest the window stood still since this was last asked, in ms. */
  async stood(): Promise<number> {
    const { turn = 0, busy = 0 } = await this.#ask<{ turn?: number; busy?: number }>("frames");
    this.busy = busy;
    return turn;
  }
  /** The most work of the window's thread in one go meanwhile, in ms of the processor: the same on a busy machine. */
  busy = 0;

  /** Does something a person does, waits until it is done, and gives how long the window stood still meanwhile. */
  async pause(doing: () => Promise<unknown>): Promise<number> {
    await this.stood();
    await doing();
    await this.settle();
    return this.stood();
  }

  /** The message box of the chat in front. */
  box(): Promise<Item> {
    return this.one({ name: "Message", kind: "TextArea", at: -1 });
  }

  /** A new chat in the place of what is shown. */
  async newChat(): Promise<void> {
    this.key("ctrl+o");
    await until("an empty chat", async () => {
      const box = (await this.all({ name: "Message", kind: "TextArea" })).at(-1);
      if (box?.focus !== true || box.text !== "") return false;
      const over = { x: box.x, y: 0, w: box.w, h: box.y };
      return (await this.all({ kind: "Rich", in: over })).length === 0;
    });
  }

  /** Writes in the chat in front and sends it. */
  async say(words: string): Promise<void> {
    await this.press(await this.box());
    this.type(words);
    await until("the words in the box", async () => (await this.box()).text === words);
    this.key("Return");
    await until("an empty box", async () => (await this.box()).text === "");
  }

  /** The words in a place, in the order they are drawn; null while the place is not there, or says that it waits. */
  async words(place: Which): Promise<string | null> {
    const items = await this.see();
    const part = pick(items, place).at(0);
    if (part === undefined) return null;
    const words = items
      .filter((item) => item.text !== undefined && item.text.trim() !== "" && inside(part, item))
      .map((item) => (item.text as string).trim());
    const waiting = words.filter((one) => WAITING.test(one));
    if (waiting.length > 0) this.waitedFor = waiting.join(", ");
    return waiting.length > 0 ? null : words.join("\n");
  }

  /** What the chat in front shows. */
  async transcript(): Promise<Item> {
    return this.one({ id: "transcript" });
  }

  log(): string {
    return readFileSync(join(this.root, "app.log"), "utf8");
  }

  /** What Qt and the app's own QML complained of. */
  complaints(): string[] {
    return (
      this.log()
        .split("\n")
        .filter((line) =>
          /(?:TypeError|ReferenceError|Error:|binding loop|Unable to assign|Cannot |is not defined)/i.test(
            line,
          ),
        )
        // The test machine's own: its graphics card has no video decoder, its desktop no place for icons, and a widget's
        // Chromium finds neither a system bus nor a graphics card there.
        .filter(
          (line) =>
            !/^omp\.probe|VDPAU|No native (?:SystemTrayIcon|Menu) impl|3rdparty\/chromium\//.test(
              line,
            ),
        )
    );
  }

  picture(name: string): string {
    const folder = process.env.OMP_TEST_OUT ?? this.root;
    mkdirSync(folder, { recursive: true });
    const file = join(folder, `${name}.png`);
    run("import", "-window", "root", file);
    return file;
  }

  /** Ends it, as its window's × does; `SIGKILL` as a crash or a power cut does. */
  async quit(signal: "SIGTERM" | "SIGKILL" = "SIGTERM"): Promise<void> {
    const app = this.#app;
    if (app === undefined || app.exitCode !== null) return;
    const ended = new Promise((resolve) => app.once("exit", resolve));
    app.kill(signal);
    await Promise.race([ended, Bun.sleep(5_000).then(() => app.kill("SIGKILL"))]);
    this.#robot?.destroy();
  }
}

export const describe = (which: Which): string =>
  Object.entries(which)
    .map(
      ([key, value]) => `${key} ${value instanceof RegExp ? String(value) : JSON.stringify(value)}`,
    )
    .join(", ");

/** Keeps what was on screen when a check failed, beside its picture. */
export async function keep(app: Desktop, name: string): Promise<void> {
  // The words the app keeps for each box, and what it said.
  const state = join(app.root, "home/.local/state/omp-desktop");
  const drafts = spawnSync(
    "sh",
    [
      "-c",
      `cd '${state}/drafts' 2>/dev/null && grep -r . . ; ls -la --time-sort=yes --full-time -R . | head -40`,
    ],
    {
      encoding: "utf8",
    },
  ).stdout;
  const file = app.picture(`failed-${name.replace(/[^a-z0-9]+/gi, "-").slice(0, 80)}`);
  const items = await app.see().catch(() => []);
  const gdb = join(app.root, "gdb.log");
  const crash = existsSync(gdb)
    ? readFileSync(gdb, "utf8")
        .split("\n")
        .filter((line) => /^#|^Thread|SIG/.test(line))
    : [];
  writeFileSync(
    file.replace(/png$/, "txt"),
    items
      .map(
        (item) =>
          `${Math.round(item.x)},${Math.round(item.y)} ${Math.round(item.w)}x${Math.round(item.h)} ${item.kind} ${item.id ?? ""} ${JSON.stringify(item.name ?? "")} ${JSON.stringify(item.text ?? "")}${item.focus ? " FOCUS" : ""}${item.disabled ? " disabled" : ""}`,
      )
      .join("\n")
      .concat(
        "\n\nkept for its boxes:\n",
        drafts,
        "\n\nits log:\n",
        app.log().slice(-6_000),
        "\n\n",
        crash.join("\n"),
      ),
  );
}
