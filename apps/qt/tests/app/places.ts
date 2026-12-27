import { mkdirSync, writeFileSync } from "node:fs";
import { mkdir, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Desktop, type Item, inside, keep, type Rect } from "./desktop";
import type { Hand, Where } from "./screens";
import { LONG_TURN } from "./screens";
import { Server, until } from "./server";
import { WAITING } from "./words";

/** The hand that goes through `screens.ts` in this app, and keeps each screen in OMP_TEST_OUT/places. */
const OUT = join(process.env.OMP_TEST_OUT ?? ".", "places");
/** OMP_PLACES_SIZE=2560x1440, OMP_PLACES_SCALE=1.5, OMP_PLACES_LIGHT=1: the window's size in the screen's own pixels, its
 *  scale, and the light theme. */
const [W = 1600, H = 900] = (process.env.OMP_PLACES_SIZE ?? "1600x900").split("x").map(Number);
/** The hours are told as where the web's tests run. */
process.env.TZ = process.env.OMP_PLACES_TZ ?? "America/Chicago";
const SCALE = Number(process.env.OMP_PLACES_SCALE ?? "1");
const LIGHT = process.env.OMP_PLACES_LIGHT === "1";

/** The chats the web's tests start with (`seedSessions`, `seedLongTurn`), there before the server is. */
async function seed(server: Server): Promise<void> {
  const bucket = join(server.root, "agent/sessions", `-${server.folder.slice(1).replace(/[/\\:]/g, "-")}`);
  await mkdir(bucket, { recursive: true });
  const usage = {
    input: 1,
    output: 1,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 2,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  const write = async (id: string, when: Date, messages: readonly object[]): Promise<void> => {
    const stamp = when.toISOString();
    const lines: object[] = [{ type: "session", version: 3, id, timestamp: stamp, cwd: server.folder }];
    let parent: string | null = null;
    for (const [at, message] of messages.entries()) {
      const entry = `e${String(at).padStart(6, "0")}`;
      lines.push({
        type: "message",
        id: entry,
        parentId: parent,
        timestamp: stamp,
        message: { ...message, timestamp: when.getTime() },
      });
      parent = entry;
    }
    const file = join(bucket, `${stamp.replace(/[:.]/g, "-")}_${id}.jsonl`);
    await writeFile(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
    await utimes(file, when, when);
  };
  const user = (text: string): object => ({ role: "user", content: [{ type: "text", text }] });
  const omp = { role: "assistant", api: "openai-completions", provider: "fake", model: "fake-model", usage };
  for (let at = 0; at < 30; at += 1)
    await write(
      `01a00000-0000-7000-8000-${String(at).padStart(12, "0")}`,
      new Date(Date.UTC(2026, 8, 1) + at * 3_600_000),
      [user(`Seeded chat ${at + 1}`)],
    );
  await write("01a11111-0000-7000-8000-000000000001", new Date(Date.UTC(2026, 9, 1)), [
    user("Run the long job"),
    ...Array.from({ length: LONG_TURN }, (_, step) => [
      {
        ...omp,
        content: [
          { type: "toolCall", id: `call_${step}`, name: "bash", arguments: { command: `echo step-${step}` } },
        ],
        stopReason: "toolUse",
      },
      {
        role: "toolResult",
        toolCallId: `call_${step}`,
        toolName: "bash",
        content: [{ type: "text", text: `step-${step}` }],
        isError: false,
      },
    ]).flat(),
    { ...omp, content: [{ type: "text", text: `All ${LONG_TURN} steps are done.` }], stopReason: "stop" },
  ]);
}

const fits = (name: string | RegExp, value: string | undefined): boolean =>
  value !== undefined &&
  (typeof name === "string" ? value.replaceAll(/\s+/g, " ").trim() === name : name.test(value.trim()));
const seenOf = (item: Item): Rect => item.seen ?? item;
const middleIn = (rect: Rect, item: Rect): boolean =>
  item.x + item.w / 2 >= rect.x &&
  item.x + item.w / 2 <= rect.x + rect.w &&
  item.y + item.h / 2 >= rect.y &&
  item.y + item.h / 2 <= rect.y + rect.h;
/** What a popup lies over is not there; a dialog lies over all. */
const DIALOG = /Palette|SettingsSheet|Dialog/;
function onTop(items: readonly Item[]): Item[] {
  const popups = items.filter((item) => item.kind === "PopupItem");
  return items.filter(
    (item) =>
      !popups.some(
        (popup) =>
          popup.turn > item.turn && (DIALOG.test(popup.id ?? "") || middleIn(popup, seenOf(item))),
      ),
  );
}

export interface Going {
  readonly hand: Hand;
  readonly app: Desktop;
  readonly server: Server;
  close(): Promise<void>;
}

export async function going(files: Readonly<Record<string, string>>): Promise<Going> {
  mkdirSync(OUT, { recursive: true });
  const server = await Server.start({
    files,
    uncommitted: true,
    before: seed,
    env: {
      PI_NO_TITLE: "1",
      OMP_APP_DEVICE_ACCESS: "1",
      ANTHROPIC_API_KEY: ["sk", "ant", "k".repeat(30)].join("-"),
    },
  });
  const app = await Desktop.open(server, { size: [W, H], scale: SCALE });
  const area = (items: readonly Item[], part: Where["in"]): Rect => {
    const list = items.find((item) => item.id === "chat-list");
    const left = list === undefined ? 0 : list.x + list.w + 8 * SCALE;
    const side = items.find((item) => item.id === "side-panel");
    const right = side === undefined ? W - 40 * SCALE : side.x;
    switch (part) {
      case "list":
        return { x: 0, y: 0, w: left, h: H };
      case "rail":
        return { x: W - 44 * SCALE, y: 0, w: 44 * SCALE, h: H };
      case "panel":
        return side === undefined ? { x: -9, y: -9, w: 1, h: 1 } : { x: side.x, y: 0, w: side.w, h: H };
      case "main":
        return { x: left, y: 0, w: right - left, h: H };
      case "box":
        return { x: left, y: H - 150 * SCALE, w: right - left, h: 150 * SCALE };
      default:
        return { x: 0, y: 0, w: W, h: H };
    }
  };
  /** What `name` means now: the innermost items with it, from the top. */
  const all = async (name: string | RegExp, where: Where): Promise<Item[]> => {
    const items = await app.see();
    const place = area(items, where.in);
    const found = onTop(items).filter(
      (item) => (fits(name, item.text) || fits(name, item.name)) && middleIn(place, seenOf(item)),
    );
    return found
      .filter((item) => !found.some((other) => other.turn > item.turn && inside(item, other)))
      .sort((a, b) => a.y - b.y || a.x - b.x);
  };
  const one = async (name: string | RegExp, where: Where): Promise<Item> => {
    let last: Item | undefined;
    return until(
      `${String(name)}${where.in === undefined ? "" : ` in the ${where.in}`}`,
      async () => {
        const now = (await all(name, where)).at(where.at ?? 0);
        const still = now !== undefined && last !== undefined && now.x === last.x && now.y === last.y;
        last = now;
        return still ? now : undefined;
      },
      where.within ?? 8_000,
      80,
    );
  };
  const hand: Hand = {
    async press(name, where = {}) {
      await app.press(await one(name, where));
      // The rail's hint would lie over the panel it opens.
      if (where.in === "rail") app.move(800, 2);
      await Bun.sleep(250);
    },
    async hover(name, where = {}) {
      const at = seenOf(await one(name, where));
      app.move(at.x + at.w / 2, at.y + at.h / 2);
      await Bun.sleep(300);
    },
    async sees(name, where = {}) {
      await one(name, where);
    },
    async gone(name, where = {}) {
      await until(`gone: ${String(name)}`, async () => (await all(name, where)).length === 0, where.within ?? 8_000);
    },
    there: async (name, where = {}) => (await all(name, where)).length > 0,
    read: (pattern) =>
      until(
        String(pattern),
        async () => {
          for (const item of (await app.see()).reverse()) {
            const found = pattern.exec(item.text ?? "");
            if (found !== null) return found[1] ?? found[0];
          }
        },
        20_000,
      ),
    async key(...keys) {
      app.key(...keys);
      await Bun.sleep(250);
    },
    async type(words) {
      app.type(words);
      await Bun.sleep(150);
    },
    async newChat() {
      await app.newChat();
      await one(/Fake Model/, { in: "box", within: 30_000 });
    },
    say: (words) => app.say(words),
    rest: (ms) => Bun.sleep(ms),
    down: async () => {
      app.wheel({ x: 600, y: 500, w: 20, h: 20 }, 3);
      await Bun.sleep(600);
    },
    async tell(name) {
      if (!/pointed at/.test(name)) app.move(800, 2);
      await Bun.sleep(900);
      await until(
        "nothing waits",
        async () => !(await app.see("whole")).some((item) => /^Counting…/.test(item.text ?? "") || WAITING.test(item.text ?? "")),
        25_000,
      ).catch(() => undefined);
      await app.settle(2_000);
      const file = name.replaceAll(/[^\w]+/g, "-");
      // A long page is built between frames: it is told once it has stopped growing.
      let whole = await app.see("whole");
      const calm = name.startsWith("Settings") ? 12 : 4;
      for (let same = 0, looks = 0; same < calm && looks < 60; looks++) {
        await Bun.sleep(250);
        const now = await app.see("whole");
        same = now.length === whole.length ? same + 1 : 0;
        whole = now;
      }
      writeFileSync(join(OUT, `${file}.json`), JSON.stringify(whole));
      app.picture(`places/${file}`);
      console.log(`TOLD ${name}`);
      for (const one of await app.misfits()) console.log(`MISFIT ${name}: ${one}`);
    },
    missed(name, why) {
      console.log(`MISSED ${name}: ${why}`);
      app.picture(`places/missed-${name.replaceAll(/[^\w]+/g, "-")}`);
    },
  };
  await hand.press(LIGHT ? /^Light/ : /^Dark/, { in: "list", at: -1 });
  return {
    hand,
    app,
    server,
    async close() {
      if (app.ended !== undefined) await keep(app, "the end").catch(() => undefined);
      await app.quit();
      await server.stop();
    },
  };
}
