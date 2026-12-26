import type { Page } from "@playwright/test";
import { BadLine, type Weather } from "../../../packages/server/test/bad-line/bad-line";
import { expect, realTest } from "../e2e/real-omp";
import { CLEAR, chatRow, LINE_HOST, messageBox, newChat, rail } from "./app";

/**
 * A computer back after a long time away, on a line that carries next to nothing (the owner's of Dec 26: 3 KB a second,
 * its answers seconds late). His chat stood there as working, its clock running, an hour after a usage rule had paused
 * it, and the usage panel showed a number from before: what says how things stand now came behind all that had happened.
 */
const CRAWL: Weather = { delayMs: 700, jitterMs: 200, bytesPerSecond: 4_000 };

/**
 * The steps each chat works through meanwhile, and what each of them prints, in bytes that do not pack: more events than
 * the server keeps, and less than the stand-in model's context holds.
 */
const STEPS = Number(process.env.AWAY_STEPS ?? 40);
const PRINTS = 2_000;

/** One frame of the page's link: when it was there, its size as text, and what it is. */
interface Heard {
  readonly at: number;
  readonly bytes: number;
  readonly what: string;
}

/** Keeps what the page's links bring, each call's answer by its call. */
function listen(page: Page): Heard[] {
  const heard: Heard[] = [];
  const calls = new Map<string, string>();
  const read = (payload: string | Buffer): Record<string, unknown> => {
    try {
      return JSON.parse(String(payload)) as Record<string, unknown>;
    } catch {
      return {};
    }
  };
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      const { type, id, port, method, args } = read(payload);
      const chat = (args as { method?: string } | undefined)?.method;
      if (type === "call") calls.set(String(id), [port, method, chat].filter(Boolean).join("."));
    });
    socket.on("framereceived", ({ payload }) => {
      const frame = read(payload);
      const event = (frame.payload as { event?: { type?: string } } | undefined)?.event?.type;
      const what =
        frame.type === "result"
          ? (calls.get(String(frame.id)) ?? "result")
          : String(event ?? frame.stream ?? frame.type);
      heard.push({ at: Date.now(), bytes: String(payload).length, what });
    });
  });
  return heard;
}

realTest.use({ seedSessions: 30 });

realTest(
  "back after a long time on a line that crawls: the chat says first what it does now, then shows its newest messages",
  async ({ realApp }) => {
    realTest.setTimeout(600_000);
    realApp.allowProblem(/^console error: (?:WebSocket connection|Failed to load resource)/);
    const near = await realApp.open({ path: "/" });
    const other = await realApp.open({ path: "/" });
    const port = Number(new URL(near.url()).port);
    const line = await BadLine.start({
      listen: { host: LINE_HOST, port },
      to: { host: "127.0.0.1", port },
      weather: CLEAR,
    });
    try {
      await newChat(near, "hello");
      await newChat(other, "beside");
      let heard: Heard[] = [];
      const far = await realApp.open({
        path: "/",
        host: "localhost",
        beforeLoad: async (opened) => {
          heard = listen(opened);
        },
      });
      // Two chats beside each other, and the usage panel.
      await chatRow(far, "beside").click();
      await expect(far.getByText("pong", { exact: true }).first()).toBeVisible();
      await far.keyboard.press("Control+Shift+O");
      await chatRow(far, "hello").click();
      await expect(messageBox(far)).toHaveCount(2);
      await expect(messageBox(far).last()).toHaveAttribute("data-live", "true", {
        timeout: 60_000,
      });
      await rail(far, "Usage").click();
      await far.waitForTimeout(3_000);

      line.die();
      line.cut();
      const gone = Date.now();
      const send = async (page: Page, text: string): Promise<void> => {
        await messageBox(page).last().fill(text);
        await messageBox(page).last().press("Enter");
      };
      const done = `worked through ${STEPS} steps`;
      await Promise.all(
        [near, other].map(async (page) => {
          await send(page, `work_through ${STEPS} of ${PRINTS}`);
          await expect(page.getByText(done)).toBeVisible({ timeout: 240_000 });
        }),
      );
      await send(near, "slow_tool 280");
      await near.getByRole("button", { name: "Pause", exact: true }).click({ timeout: 60_000 });
      await expect(near.getByText("Paused", { exact: true })).toBeVisible({ timeout: 30_000 });

      // Long: more than the minute after which a page asks how its chats stand as soon as it is back.
      await far.waitForTimeout(Math.max(0, 70_000 - (Date.now() - gone)));
      line.become(CRAWL);
      line.recover();
      const back = Date.now();
      const first = async (there: () => Promise<boolean>): Promise<number> => {
        while (Date.now() - back < 200_000) {
          if (await there()) return Date.now();
          await far.waitForTimeout(100);
        }
        return Number.POSITIVE_INFINITY;
      };
      const [paused, newest] = await Promise.all([
        first(() => far.getByText("Paused", { exact: true }).first().isVisible()),
        first(async () => (await far.getByText(done).count()) === 2),
      ]);
      await far.waitForTimeout(5_000);

      const since = heard.filter(({ at }) => at >= back);
      const linked = since.find(({ what }) => what === "welcome")?.at ?? Number.NaN;
      const usage = since.find(({ what }) => what.startsWith("A1.usageLimitStore.read"))?.at;
      const kilobytes = (until: number): number =>
        Math.round(
          since.filter(({ at }) => at <= until).reduce((sum, { bytes }) => sum + bytes, 0) / 1024,
        );
      const say = (name: string, at: number | undefined): string =>
        `${name} ${at === undefined ? "never" : `${at - linked} ms`} (${kilobytes(at ?? Number.POSITIVE_INFINITY)} KB before)`;
      console.log(
        `AWAY linked after ${linked - back} ms; ${say("paused", paused)}, ${say("usage", usage)}, ${say("newest", newest)}`,
      );
      for (const { at, bytes, what } of since)
        if (bytes > 1_500 || what.includes("get_state") || what.includes("usage"))
          console.log(`AWAY   ${at - linked} ms ${Math.round(bytes / 102.4) / 10} KB ${what}`);
      const events = since.filter(({ what }) => /^(message|tool)_/.test(what));
      console.log(
        `AWAY   events of the chats: ${events.length}, ${Math.round(events.reduce((sum, { bytes }) => sum + bytes, 0) / 1024)} KB`,
      );
      expect(paused - linked).toBeLessThan(5_000);
      expect((usage ?? Number.POSITIVE_INFINITY) - linked).toBeLessThan(5_000);
      // On this line their 40 KB alone take ten seconds.
      expect(newest - linked).toBeLessThan(30_000);
    } finally {
      await line.close();
    }
  },
);
