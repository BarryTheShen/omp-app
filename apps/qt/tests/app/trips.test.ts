import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Desktop, keep } from "./desktop";
import { first } from "./features";
import { chatRow, close, FIRST, type OverLine, overLine, railButton } from "./line";
import { PATIENCE, until } from "./server";

/**
 * On a line that is only far away, each question that waits for another one's answer costs a whole round trip: a chat was
 * up to date after four, and the chats of a start came after three more than the link.
 */
process.env.QT_MESSAGE_PATTERN = "%{time process} %{category}: %{message}";
/** 300 ms each way. */
const TRIP = 600;

let world: OverLine | undefined;
beforeAll(async () => {
  world = await overLine("none");
  await first(world.app);
  world.line.become({ delayMs: TRIP / 2, bytesPerSecond: 1e9 });
}, 240_000);
afterAll(async () => {
  if (world !== undefined) await close(world);
}, 60_000);

interface Said {
  readonly kind: string;
  /** Milliseconds since the app began. */
  readonly from: number;
  readonly to: number;
  readonly fields: Readonly<Record<string, unknown>>;
}
/** What the app wrote of its waits since its log had `length` characters. */
const said = (app: Desktop, length: number): Said[] =>
  [
    ...readFileSync(join(app.root, "app.log"), "utf8")
      .slice(length)
      .matchAll(/^\s*([\d.]+) omp\.probe: (\S+) (\{.*\})$/gm),
  ].map((found) => {
    const fields = JSON.parse(found[3] as string) as Record<string, unknown>;
    const to = Number(found[1]) * 1_000;
    return { kind: found[2] as string, from: to - Number(fields.ms ?? 0), to, fields };
  });
const length = (app: Desktop): number => readFileSync(join(app.root, "app.log"), "utf8").length;

const check = (name: string, run: (app: Desktop) => Promise<void>): void => {
  test(
    name,
    async () => {
      if (world === undefined) throw new Error("the app did not open");
      try {
        await run(world.app);
      } catch (failure) {
        await keep(world.app, name).catch(() => undefined);
        throw failure;
      }
    },
    90_000 * PATIENCE,
  );
};

check("a chat is up to date within two round trips", async (app) => {
  const opened = async (name: string): Promise<number> => {
    const from = length(app);
    await app.press(chatRow(name));
    const line = await until(`${name} open`, () =>
      said(app, from).find(({ kind }) => kind === "chat-open"),
    );
    return line.fields.live_ms as number;
  };
  await opened("Seeded chat 20");
  // Its omp runs already: how long one takes to start is not the line's.
  expect(await opened(FIRST)).toBeLessThan(2 * TRIP);
});

check(
  "a chat's whole history is asked for beside its numbers, not once they are here",
  async (app) => {
    const from = length(app);
    await app.press(railButton("Usage"));
    const [numbers, whole] = await until("both answers", () => {
      const calls = said(app, from);
      const of = (port: string): Said | undefined =>
        calls.find(({ fields }) => fields.port === port);
      const both = [of("A0.status"), of("A0.stats")] as const;
      return both[0] !== undefined && both[1] !== undefined
        ? ([both[0], both[1]] as const)
        : undefined;
    });
    expect(whole.from - numbers.from).toBeLessThan(TRIP / 2);
    await app.press(railButton("Usage"));
  },
);

check("a page asks the same once", async (app) => {
  app.key("ctrl+comma");
  const sheet = await app.one({ id: "settings-sheet" });
  const from = length(app);
  await app.press({ kind: "ItemDelegate", name: /^Tools(?:,|$)/, in: sheet });
  const lists = (): unknown[] =>
    said(app, from)
      .filter(({ fields }) => fields.method === "servers")
      .map(({ fields }) => fields.port);
  await until("both lists", () => new Set(lists()).size === 2);
  // Another one asked beside them would have its answer by now.
  await Bun.sleep(TRIP / 2);
  expect(lists()).toHaveLength(2);
  app.key("Escape");
});

check(
  "a start shows the chats of last time at once, and the server's within three round trips",
  async (app) => {
    await app.quit();
    const from = length(app);
    await app.start({ settled: false, first: true });
    expect(app.first.some(({ kind }) => kind === "ChatListRow")).toBe(true);
    const list = await until(
      "the server's list",
      () => said(app, from).find(({ fields }) => fields.method === "listSessions"),
      30_000,
    );
    const asked = said(app, from).filter(({ kind }) => kind === "call");
    const linked = Math.min(...asked.map(({ from }) => from));
    expect(list.to - linked).toBeLessThan(2 * TRIP);
  },
);
