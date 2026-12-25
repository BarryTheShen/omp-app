import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { removeTree } from "./modules/A1/fs/remove-tree";
import { dayIn, MomentLog } from "./moment-log";

const DATA = resolve(import.meta.dir, "../../../.data");
const OLD = "7d32953 1797931105234";
const NEW = "7d32953 1797945000000";

const use = (t: string, minutes: number, more: object = {}) => ({
  t,
  ev: "use",
  device: "iphone",
  id: "215a",
  app: OLD,
  server: "0.3.1",
  ms: minutes * 60_000,
  ...more,
});
const wait = (t: string, name: string, ms: number, blame: string, more: object = {}) => ({
  t,
  ev: "moment",
  device: "iphone",
  id: "215a",
  app: OLD,
  server: "0.3.1",
  type: "wait",
  name,
  ms,
  noticed: true,
  blame,
  why: `because of the ${blame}`,
  steps: [{ at: 0, what: "tap" }],
  ...more,
});

async function logOf(
  files: Record<string, readonly object[]>,
  run: (log: MomentLog, dir: string) => Promise<void>,
): Promise<void> {
  await mkdir(DATA, { recursive: true });
  const dir = await mkdtemp(join(DATA, "moment-log-"));
  try {
    for (const [day, lines] of Object.entries(files))
      await writeFile(
        join(dir, `${day}.jsonl`),
        `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
      );
    await run(new MomentLog({ dir, now: () => Date.parse("2026-12-22T14:00:00Z") }), dir);
  } finally {
    await removeTree(dir);
  }
}

describe("the slow moments read back", () => {
  test("what waits on one stall is one moment, whose its longest was; each kind is counted for itself", async () => {
    await logOf(
      {
        "2026-12-22": [
          use("2026-12-22T09:00:00.000Z", 5),
          wait("2026-12-22T09:01:00.000Z", "chat: opened", 6_000, "network"),
          wait("2026-12-22T09:01:01.000Z", "workbench: list", 2_000, "design"),
          // Eight seconds after the first ended: still the same trouble to its person.
          wait("2026-12-22T09:01:14.000Z", "chat: opened", 2_000, "design"),
          wait("2026-12-22T09:03:00.000Z", "chat: opened", 1_500, "design"),
          // Nobody could notice it, and a line cut short.
          wait("2026-12-22T09:04:00.000Z", "jobs: list", 1_500, "app", { noticed: false }),
        ],
      },
      async (log, dir) => {
        await writeFile(
          join(dir, "2026-12-21.jsonl"),
          '{"t":"2026-12-21T10:00:00Z","ev":"use","dev',
        );
        const { device, days, kinds } = await log.summary({ days: 7, timeZone: "UTC" });
        expect(device).toBe("iphone");
        expect(days).toEqual([
          {
            day: "2026-12-22",
            useMs: 300_000,
            moments: 2,
            blames: { network: 1, server: 0, design: 1, app: 0, unexplained: 0 },
          },
        ]);
        expect(
          kinds.map(({ name, count, typical, worst }) => [name, count, typical, worst]),
        ).toEqual([
          ["chat: opened", 3, 2_000, 6_000],
          ["workbench: list", 1, 2_000, 2_000],
        ]);
      },
    );
  });

  test("something that moved is one kind, whatever the app added about it, and is found by that name", async () => {
    const moved = (at: string, name: string) => ({
      ...wait(at, name, 0, "app"),
      type: "jump",
      px: 40,
    });
    await logOf(
      {
        "2026-12-22": [
          use("2026-12-22T09:00:00.000Z", 5),
          moved("2026-12-22T09:01:00.000Z", "message box (chat, keyboard opening at 33)"),
          moved("2026-12-22T09:02:00.000Z", "message box (thread, keyboard closed at 0)"),
          // Left before it was there: a wait of its own.
          wait("2026-12-22T09:03:00.000Z", "usage: this chat (left)", 4_000, "network"),
        ],
      },
      async (log) => {
        const { kinds } = await log.summary({ days: 7, timeZone: "UTC" });
        expect(kinds.map(({ name, count }) => [name, count])).toEqual([
          ["message box moved", 2],
          ["usage: this chat (left)", 1],
        ]);
        const told = await log.recent({ device: "iphone", name: "message box moved", limit: 5 });
        expect(told).toHaveLength(2);
      },
    );
  });

  test("days are the person's own, and versions come in the order they were used", async () => {
    await logOf(
      {
        "2026-12-20": [use("2026-12-20T23:00:00.000Z", 9)],
        "2026-12-21": [
          use("2026-12-21T15:00:00.000Z", 10),
          // 01:00 on Dec 22 in Shanghai.
          use("2026-12-21T17:00:00.000Z", 20),
          wait("2026-12-21T17:01:00.000Z", "chat: opened", 3_000, "design"),
        ],
        "2026-12-22": [use("2026-12-22T13:00:00.000Z", 30, { app: NEW, server: "0.3.2" })],
      },
      async (log) => {
        const { days, versions } = await log.summary({ days: 2, timeZone: "Asia/Shanghai" });
        expect(days.map(({ day, useMs, moments }) => [day, useMs / 60_000, moments])).toEqual([
          ["2026-12-21", 19, 0],
          ["2026-12-22", 50, 1],
        ]);
        // What it was is the last day's, unless another day or a version is asked for.
        const kinds = async (of?: { day: string } | { app: string }) =>
          (
            await log.summary({
              days: 2,
              timeZone: "Asia/Shanghai",
              ...(of === undefined ? {} : { of }),
            })
          ).kinds.map((kind) => kind.name);
        expect(await kinds()).toEqual(["chat: opened"]);
        expect(await kinds({ day: "2026-12-21" })).toEqual([]);
        expect([await kinds({ app: OLD }), await kinds({ app: NEW })]).toEqual([
          ["chat: opened"],
          [],
        ]);
        expect(
          versions.map(({ app, server, useMs, moments }) => [app, server, useMs, moments]),
        ).toEqual([
          [OLD, "0.3.1", 39 * 60_000, 1],
          [NEW, "0.3.2", 30 * 60_000, 0],
        ]);
      },
    );
  });

  test("the device asked for, else the one used most; none at all is nothing to show", async () => {
    await logOf(
      {
        "2026-12-22": [
          use("2026-12-22T09:00:00.000Z", 5),
          use("2026-12-22T09:00:00.000Z", 50, { device: "omp-desktop" }),
        ],
      },
      async (log) => {
        expect((await log.summary({ days: 1 })).device).toBe("omp-desktop");
        expect((await log.summary({ days: 1, device: "iphone" })).device).toBe("iphone");
        expect((await log.summary({ days: 1, device: "gone" })).devices).toHaveLength(2);
      },
    );
    await logOf({}, async (log) => {
      expect(await log.summary({ days: 14 })).toEqual({
        devices: [],
        device: null,
        days: [],
        versions: [],
        of: null,
        kinds: [],
      });
    });
  });

  test("a day that grew is read again; the newest moments come first, with what happened", async () => {
    await logOf(
      {
        "2026-12-21": [wait("2026-12-21T09:00:00.000Z", "chat: opened", 9_000, "network")],
        "2026-12-22": [
          use("2026-12-22T09:00:00.000Z", 5),
          wait("2026-12-22T09:01:00.000Z", "chat: opened", 6_000, "network", {
            chat: "01a1",
            path: "relay tok",
          }),
          wait("2026-12-22T09:02:00.000Z", "workbench: list", 2_000, "design"),
        ],
      },
      async (log, dir) => {
        expect((await log.summary({ days: 1, timeZone: "UTC" })).days[0]?.moments).toBe(2);
        const more = {
          ...wait("2026-12-22T09:30:00.000Z", "", 0, "design"),
          type: "jump",
          name: "text",
          px: 340,
        };
        await writeFile(join(dir, "2026-12-22.jsonl"), `${JSON.stringify(more)}\n`, { flag: "a" });
        expect((await log.summary({ days: 1, timeZone: "UTC" })).days[0]?.moments).toBe(3);
        const newest = await log.recent({ device: "iphone", limit: 2 });
        expect(newest.map(({ name, unit, amount }) => [name, unit, amount])).toEqual([
          ["text moved", "pt", 340],
          ["workbench: list", "ms", 2_000],
        ]);
        const opens = await log.recent({ device: "iphone", name: "chat: opened", limit: 5 });
        expect(opens.map(({ amount, chat, path }) => [amount, chat, path])).toEqual([
          [6_000, "01a1", "relay tok"],
          [9_000, undefined, undefined],
        ]);
        expect(opens[0]?.steps).toEqual([{ at: 0, what: "tap" }]);
        const before = { device: "iphone", limit: 5, timeZone: "UTC", of: { day: "2026-12-21" } };
        expect((await log.recent(before)).map(({ amount }) => amount)).toEqual([9_000]);
      },
    );
  });

  test("a time zone this computer does not know falls back to its own", () => {
    expect(dayIn("Nowhere/Land")(0)).toMatch(/^19(69|70)-\d{2}-\d{2}$/);
  });
});
