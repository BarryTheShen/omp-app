import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { expect, type RealApp, realTest, startNewChat } from "./real-omp";

/** The new UI's transcript (`apps/ui`, under `/v2/`) on real omp: a failed request and what it offers. */
realTest.describe("new UI transcript", () => {
  realTest.setTimeout(240_000);

  async function newChat(realApp: RealApp): Promise<Page> {
    const page = await realApp.open({ path: "/" });
    await startNewChat(page);
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute(
      "data-live",
      "true",
      { timeout: 120_000 },
    );
    return page;
  }

  /** The failed replies omp saved in its session files. */
  async function failedReplies(agentDir: string): Promise<number> {
    const root = join(agentDir, "sessions");
    const files = (await readdir(root, { recursive: true })).filter((name) =>
      name.endsWith(".jsonl"),
    );
    let count = 0;
    for (const name of files) {
      const lines = (await readFile(join(root, name), "utf8")).split("\n");
      count += lines.filter((line) => line.includes('"stopReason":"error"')).length;
    }
    return count;
  }

  realTest(
    "a failed request shows once, with Copy error, Switch model and Retry",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      const box = page.getByRole("textbox", { name: "Message" });
      await box.fill("provider_failure_long");
      await box.press("Enter");

      const failure = page.getByRole("alert").filter({ hasText: "The request failed" });
      await expect(failure).toHaveCount(1, { timeout: 60_000 });
      await expect(failure).toContainText("The fake provider rejected this request.");

      await failure.getByRole("button", { name: "Copy error" }).click();
      await expect(failure.getByRole("button", { name: "Copied" })).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
        "The fake provider rejected this request.",
      );

      await failure.getByRole("button", { name: "Switch model" }).click();
      const findModel = page.getByPlaceholder("Search models");
      await expect(findModel).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(findModel).toBeHidden();

      // omp's own `/retry` runs the failed turn again; the fake provider fails it again.
      await failure.getByRole("button", { name: "Retry" }).click();
      await expect.poll(() => failedReplies(realApp.agentDir), { timeout: 60_000 }).toBe(2);
      await expect(page.getByRole("button", { name: "Retry" })).toHaveCount(1, { timeout: 60_000 });

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a tool call stopped and retried shows as running again, not as aborted, then its new result",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      const box = page.getByRole("textbox", { name: "Message" });
      const transcript = page.getByRole("region", { name: "Transcript" });
      const stopped = transcript.getByText("Stopped", { exact: true });
      await box.fill("slow_tool 8");
      await box.press("Enter");
      const call = transcript.getByText("sleep 8; echo slow-tool-done").first();
      await expect(call).toBeVisible({ timeout: 60_000 });
      await page.getByRole("button", { name: "Stop" }).first().click();
      await expect(stopped).toBeVisible({ timeout: 30_000 });

      // omp's retry runs the stopped call again (its tool replay): meanwhile the stop and its result are gone.
      await box.click();
      await page.keyboard.press("Alt+R");
      await expect(page.getByText("Running bash")).toBeVisible({ timeout: 30_000 });
      await expect(stopped).toHaveCount(0);

      // The rerun's result came back: the model's reply quotes it, and the stop stays gone.
      await expect(transcript.getByText("tool said: slow-tool-done")).toBeVisible({
        timeout: 60_000,
      });
      await expect(stopped).toHaveCount(0);

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a code block in a reply shows Copy under the pointer, and it copies the code alone",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      const box = page.getByRole("textbox", { name: "Message" });
      await box.fill("stream_code");
      await box.press("Enter");

      const block = page.locator("pre").filter({ hasText: "export const answer" });
      await expect(block).toBeVisible({ timeout: 60_000 });
      // The block is drawn again, as a settled reply, when the turn ends; the Copy button to press is that one.
      await expect(page.getByRole("button", { name: "Stop" })).toBeHidden({ timeout: 60_000 });
      const copy = page.getByRole("button", { name: "Copy code" });
      // The pointer rests on the message box, away from the block (the click that opened the chat left it mid-window).
      await box.hover();
      await expect(copy).toHaveCSS("opacity", "0");
      await block.hover();
      await expect(copy).toHaveCSS("opacity", "1");
      await copy.click();
      await expect(copy).toHaveText("Copied");
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        [
          "export function sum(values: number[]): number {",
          "  let total = 0;",
          "  for (const value of values) {",
          "    total += value;",
          "  }",
          "  return total;",
          "}",
          "",
          "export const answer = sum([1, 2, 3]);",
        ].join("\n"),
      );
      await expect(copy).toHaveText("Copy", { timeout: 5_000 });
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a table keeps its words whole in a narrow column, and a table wider than the chat scrolls inside itself",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      await page.setViewportSize({ width: 1000, height: 800 });
      const box = page.getByRole("textbox", { name: "Message" });
      await box.fill("table_probe");
      await box.press("Enter");
      const tables = page.locator(".tr-md table");
      await expect(tables).toHaveCount(2, { timeout: 60_000 });
      await expect(page.getByRole("button", { name: "Stop" })).toBeHidden({ timeout: 60_000 });

      // Each one-word cell of the short column is drawn on one line, not broken letter by letter (#2777).
      const lines = await tables
        .first()
        .locator("tbody td:first-child")
        .evaluateAll((cells) =>
          cells.map((cell) => {
            const range = document.createRange();
            range.selectNodeContents(cell);
            return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
          }),
        );
      expect(lines).toEqual([1, 1, 1]);

      // The table with a long address is wider than the chat: it scrolls inside itself and stays within its column.
      const wide = await tables.nth(1).evaluate((table) => ({
        scrolls: table.scrollWidth > table.clientWidth,
        overflowX: getComputedStyle(table).overflowX,
        within:
          table.getBoundingClientRect().width <=
          (table.parentElement?.getBoundingClientRect().width ?? 0) + 1,
      }));
      expect(wide).toEqual({ scrolls: true, overflowX: "auto", within: true });
      expect(realApp.problems).toEqual([]);
    },
  );
});

/** omp's IRC message and a launch's ended processes, as a chat's file holds them (#2827). */
const NOTICES_AT = Date.UTC(2026, 10, 4, 15, 0, 0);
const usage = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
/** A long agent message: it starts folded. */
const LONG_REPORT = [
  "**WEBKIT FOLLOW-UP** on the desktop and the phone.",
  "",
  "1. theme_pick 256 ms",
  "2. chat_list_switch 144 ms",
  "3. Ctrl+Tab 136 ms, the same with and without hidden tabs.",
].join("\n");
const NOTICE_ENTRIES = [
  {
    type: "message",
    message: {
      role: "user",
      content: [{ type: "text", text: "notices question" }],
      timestamp: NOTICES_AT,
    },
  },
  {
    type: "custom_message",
    customType: "irc:incoming",
    content:
      '<irc>\nIncoming IRC message from agent `StressA`:\n\nBB probe passed with no findings.\n\nIf response expected, reply via `write` (`path: "agent://StressA"`); may finish current step first.\n</irc>',
    display: true,
    details: { id: "irc-1", from: "StressA", message: "BB probe passed with no findings." },
    timestamp: "2026-11-04T15:00:05.000Z",
  },
  {
    type: "custom_message",
    customType: "irc:incoming",
    content: `<irc>\nIncoming IRC message from agent \`CensusProbe\`:\n\n${LONG_REPORT}\n</irc>`,
    display: true,
    details: { id: "irc-2", from: "CensusProbe", message: LONG_REPORT },
    timestamp: "2026-11-04T15:00:06.000Z",
  },
  {
    type: "custom_message",
    customType: "launch-completion",
    content: "Launch finished.",
    display: true,
    details: {
      daemons: [
        {
          name: "dev-server",
          state: "exited",
          exitCode: 0,
          startedAt: NOTICES_AT,
          exitedAt: NOTICES_AT + 2_500,
        },
      ],
    },
    timestamp: "2026-11-04T15:00:08.000Z",
  },
  {
    type: "message",
    message: {
      role: "assistant",
      content: [{ type: "text", text: "All done here." }],
      api: "openai-completions",
      provider: "fake",
      model: "fake-model",
      usage,
      stopReason: "stop",
      timestamp: NOTICES_AT + 10_000,
    },
  },
];

realTest.describe("new UI transcript: omp's own messages", () => {
  realTest.use({ seedEntries: { entries: NOTICE_ENTRIES } });

  realTest(
    "an IRC message shows who wrote it and what it says, and a launch's process its row, not the text for the model (#2827)",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await page
        .getByRole("navigation", { name: "Chats" })
        .getByRole("button", { name: /^notices question/ })
        .click({ timeout: 120_000 });
      const transcript = page.getByRole("region", { name: "Transcript" });
      await expect(transcript.getByText("All done here.")).toBeVisible({ timeout: 60_000 });
      await expect(transcript.getByText("Message from StressA")).toBeVisible();
      await expect(transcript.getByText("BB probe passed with no findings.")).toBeVisible();
      // A long one starts folded: who wrote it and the start of its first line; its button opens it and folds it again.
      const report = transcript.getByRole("button", { name: /^Message from CensusProbe/ });
      await expect(report).toHaveAttribute("aria-expanded", "false");
      await expect(report).toContainText("WEBKIT FOLLOW-UP on the desktop and the phone.");
      await expect(transcript.getByText("chat_list_switch 144 ms")).toHaveCount(0);
      await report.click();
      await expect(report).toHaveAttribute("aria-expanded", "true");
      await expect(transcript.getByText("chat_list_switch 144 ms")).toBeVisible();
      await report.click();
      await expect(transcript.getByText("chat_list_switch 144 ms")).toHaveCount(0);
      await expect(transcript.getByText("Supervised process completed")).toBeVisible();
      await expect(transcript.getByText("dev-server")).toBeVisible();
      // None of what omp tells the model.
      await expect(transcript).not.toContainText("<irc>");
      await expect(transcript).not.toContainText("If response expected");
      await expect(transcript).not.toContainText("irc:incoming");
      expect(realApp.problems).toEqual([]);
    },
  );
});

/** A chat of `count` questions and answers of about 1 KB each; a phone reads older entries in windows of 128 KB. */
const LONG_AT = Date.UTC(2026, 10, 1, 12);
const LONG_TEXT =
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor. ".repeat(10);
const LONG_USAGE = {
  input: 1,
  output: 1,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 2,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};
function questionsAndAnswers(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const asked = LONG_AT + index * 120_000;
    return [
      {
        type: "message",
        timestamp: new Date(asked).toISOString(),
        message: {
          role: "user",
          content: [{ type: "text", text: `Question ${index + 1}: ${LONG_TEXT}` }],
          timestamp: asked,
        },
      },
      {
        type: "message",
        timestamp: new Date(asked + 5_000).toISOString(),
        message: {
          role: "assistant",
          content: [{ type: "text", text: `Answer ${index + 1}. ${LONG_TEXT}` }],
          api: "openai-completions",
          provider: "fake",
          model: "fake-model",
          usage: LONG_USAGE,
          stopReason: "stop",
          timestamp: asked + 5_000,
        },
      },
    ];
  }).flat();
}
/** Several of a phone's older windows long. */
const LONG_CHAT = questionsAndAnswers(120);
/** About five of a phone's older windows long. */
const VERY_LONG_CHAT = questionsAndAnswers(300);

/** A tool's long output: most of a step's bytes, as in a working chat (about 40 KB). */
const TOOL_OUTPUT = Array.from(
  { length: 1_100 },
  (_, line) => `build line ${line}: compiled a module`,
).join("\n");

/**
 * A chat like a working one: each question runs a tool whose output fills most of the step's bytes, so one of a phone's
 * 128 KB windows draws about nine rows, a screen or two (a real chat's windows drew a median of 7.5 rows).
 */
function toolSteps(count: number) {
  const fake = {
    api: "openai-completions",
    provider: "fake",
    model: "fake-model",
    usage: LONG_USAGE,
  };
  return Array.from({ length: count }, (_, index) => {
    const asked = LONG_AT + index * 120_000;
    const call = `call_${index + 1}`;
    return [
      {
        type: "message",
        timestamp: new Date(asked).toISOString(),
        message: {
          role: "user",
          content: [{ type: "text", text: `Question ${index + 1}: build it and show the log.` }],
          timestamp: asked,
        },
      },
      {
        type: "message",
        timestamp: new Date(asked + 1_000).toISOString(),
        message: {
          role: "assistant",
          content: [
            {
              type: "toolCall",
              id: call,
              name: "bash",
              arguments: { command: `cat build-${index + 1}.log` },
            },
          ],
          ...fake,
          stopReason: "toolUse",
          timestamp: asked + 1_000,
        },
      },
      {
        type: "message",
        timestamp: new Date(asked + 2_000).toISOString(),
        message: {
          role: "toolResult",
          toolCallId: call,
          toolName: "bash",
          content: [{ type: "text", text: TOOL_OUTPUT }],
          isError: false,
          timestamp: asked + 2_000,
        },
      },
      {
        type: "message",
        timestamp: new Date(asked + 5_000).toISOString(),
        message: {
          role: "assistant",
          content: [{ type: "text", text: `Answer ${index + 1}. ${LONG_TEXT}` }],
          ...fake,
          stopReason: "stop",
          timestamp: asked + 5_000,
        },
      },
    ];
  }).flat();
}
/** About twenty windows read `TOOL_WINDOW_BYTES` at a time, each a screen or two tall. */
const TOOL_CHAT = toolSteps(60);
/** Three steps of cut tool output (2 KB each, with the question and the call) to a window. */
const TOOL_WINDOW_BYTES = 8 * 1024;

/** What the test does with one of the page's reads of an older window: pass it on, or answer it with a failure. */
type OlderRead = (pass: () => void, fail: () => void) => void;

/** Safari on an iPhone: TanStack Virtual handles touches as iOS's from its user agent. */
const IPHONE_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0.1 Mobile/15E148 Safari/604.1";

/**
 * The app on a phone's screen with a seeded chat of `last` questions and answers open at its end; `olderRead` sees each
 * read of an older window. A `userAgent` makes the page another browser's. `windowBytes` reads each of the chat's
 * windows (its first and the older ones) that small, so a chat of cut tool outputs (2 KB each) still comes in many.
 */
async function openLongChat(
  realApp: RealApp,
  browser: Browser,
  olderRead: OlderRead,
  userAgent?: string,
  last = 120,
  windowBytes?: number,
): Promise<{ page: Page; context: BrowserContext }> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    ...(userAgent === undefined ? {} : { userAgent }),
  });
  const page = await realApp.open({
    path: "/",
    context,
    beforeLoad: (opened) =>
      opened.routeWebSocket(
        () => true,
        (webSocket) => {
          const server = webSocket.connectToServer();
          webSocket.onMessage((received) => {
            if (typeof received !== "string" || !received.includes('"method":"readEntryWindow"')) {
              server.send(received);
              return;
            }
            const message =
              windowBytes === undefined
                ? received
                : received.replace(/"byteBudget":\d+/, `"byteBudget":${windowBytes}`);
            if (!message.includes('"before"')) {
              server.send(message);
              return;
            }
            const { id } = JSON.parse(message) as { id: string };
            olderRead(
              () => server.send(message),
              () =>
                webSocket.send(
                  JSON.stringify({
                    type: "result",
                    id,
                    ok: false,
                    error: { code: "internal", message: "The read failed.", retryable: false },
                  }),
                ),
            );
          });
          server.onMessage((message) => webSocket.send(message));
        },
      ),
  });
  await page.getByRole("button", { name: "Chats", exact: true }).tap();
  await page
    .getByRole("navigation", { name: "Chats" })
    .getByRole("button", { name: /^Question 1:/ })
    .tap({ timeout: 120_000 });
  await expect(
    page.getByRole("region", { name: "Transcript" }).getByText(`Answer ${last}.`, { exact: false }),
  ).toBeVisible({ timeout: 60_000 });
  return { page, context };
}

realTest.describe("new UI transcript: a long chat's earlier messages on a phone", () => {
  realTest.use({ seedEntries: { entries: LONG_CHAT } });
  realTest.setTimeout(240_000);

  /**
   * Scrolls the transcript up with the wheel, as a reader does, until its top band reads `band` on screen. Each window
   * read keeps the reader's place, so the band it changed is above the view until the reader scrolls up to it.
   */
  async function upTo(page: Page, band: RegExp): Promise<void> {
    const transcript = page.getByRole("region", { name: "Transcript" });
    const edge = transcript.locator("[data-transcript-edge]");
    await transcript.hover();
    await expect(async () => {
      await page.mouse.wheel(0, -100_000);
      await expect(edge).toHaveText(band, { timeout: 2_000 });
      await expect(edge).toBeInViewport({ timeout: 2_000 });
    }).toPass({ timeout: 90_000 });
  }

  realTest(
    "at the top it says Loading earlier messages while it reads them, and shows the day the chat began above its first message",
    async ({ realApp, browser }) => {
      // Each older window answers 1.5 s late, so the top shows its read under way.
      const { page, context } = await openLongChat(realApp, browser, (pass) => {
        setTimeout(pass, 1_500);
      });
      const transcript = page.getByRole("region", { name: "Transcript" });
      const edge = transcript.locator("[data-transcript-edge]");
      await transcript.hover();
      await page.mouse.wheel(0, -100_000);
      await expect(edge).toHaveText("Loading earlier messages…");
      await expect(edge).toBeInViewport();
      await upTo(page, /^Beginning of the chat · Nov 1, 2026$/);
      await expect(edge).toBeInViewport();
      await expect(transcript.getByText("Question 1:", { exact: false })).toBeVisible();
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );

  realTest(
    "the next earlier messages are read ahead once the chat is open, before the reader scrolls, one window at a time",
    async ({ realApp, browser }) => {
      let reads = 0;
      const { page, context } = await openLongChat(realApp, browser, (pass) => {
        reads += 1;
        pass();
      });
      // Nobody scrolls: the window before what is shown is read once the open's work is through, and only that one.
      await expect.poll(() => reads, { timeout: 20_000 }).toBe(1);
      await page.waitForTimeout(3_000);
      expect(reads).toBe(1);
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );

  realTest(
    "an older window that could not be read says so, and Try again reads it",
    async ({ realApp, browser }) => {
      let [broken, reads] = [true, 0];
      const { page, context } = await openLongChat(realApp, browser, (pass, fail) => {
        reads += 1;
        if (broken) fail();
        else pass();
      });
      const transcript = page.getByRole("region", { name: "Transcript" });
      const edge = transcript.locator("[data-transcript-edge]");
      await transcript.hover();
      await page.mouse.wheel(0, -100_000);
      await expect(edge).toContainText("Could not load earlier messages.", { timeout: 20_000 });
      // A read that failed while the link stayed up is not repeated by itself. (The open's own read ahead is another, and
      // may come seconds after the reader's.)
      await expect(async () => {
        const asked = reads;
        await page.waitForTimeout(4_000);
        expect(reads).toBe(asked);
      }).toPass({ timeout: 30_000 });
      expect(reads).toBeLessThanOrEqual(2);
      await expect(edge).toContainText("Could not load earlier messages.");
      broken = false;
      // (The chat asks for its newest messages once more some seconds after it opened, and then for these too: a press
      // that came just after finds no button.)
      const again = edge.getByRole("button", { name: "Try again" });
      await again.tap({ timeout: 5_000 }).catch(() => undefined);
      await upTo(page, /^Beginning of the chat · Nov 1, 2026$/);
      await expect(transcript.getByText("Question 1:", { exact: false })).toBeVisible();
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );

  realTest(
    "on an iPhone, a swipe up that ends in a bounce at the top leaves every row above within reach once the scroll rests",
    async ({ realApp, browser }) => {
      const { page, context } = await openLongChat(
        realApp,
        browser,
        (pass) => pass(),
        IPHONE_SAFARI,
      );
      const transcript = page.getByRole("region", { name: "Transcript" });
      /** Rows drawn above the transcript's top: a bounce shows them, no scroll reaches them. */
      const drawnAbove = (): Promise<number> =>
        transcript.evaluate((element) => {
          const top = (element.firstElementChild as HTMLElement).getBoundingClientRect().top;
          return [...element.querySelectorAll("[data-index]")].filter(
            (row) => row.getBoundingClientRect().top < top - 1,
          ).length;
        });
      const finger = (down: boolean): Promise<void> =>
        transcript.evaluate((element, isDown) => {
          const touch = new Touch({ identifier: 1, target: element, clientX: 195, clientY: 400 });
          const touches = isDown ? [touch] : [];
          element.dispatchEvent(
            new TouchEvent(isDown ? "touchstart" : "touchend", {
              touches,
              targetTouches: touches,
              changedTouches: [touch],
              bubbles: true,
            }),
          );
        }, down);
      await page.waitForTimeout(1_000);

      // A finger drags the transcript up to the top of what is drawn. The rows above are measured on the way and the
      // next older window is read; TanStack holds the corrections while the finger is down.
      await finger(true);
      for (let step = 0; step < 100; step += 1) {
        const top = await transcript.evaluate((element) => {
          element.scrollTop = Math.max(0, element.scrollTop - 800);
          return element.scrollTop;
        });
        await page.waitForTimeout(30);
        if (top === 0) break;
      }

      // The bounce at the top as an iPhone reports it: a position past the top as the finger lifts, read so again
      // 150 ms after the last event, and the bounce settling at the top with no event after it.
      await transcript.evaluate((element) => {
        Object.defineProperty(element, "scrollTop", { configurable: true, get: () => -40 });
        element.dispatchEvent(new Event("scroll"));
      });
      await finger(false);
      await page.waitForTimeout(400);
      await transcript.evaluate((element) => Reflect.deleteProperty(element, "scrollTop"));

      // Once the scroll rests, nothing is drawn above the top and the transcript has room to scroll up.
      await expect.poll(drawnAbove).toBe(0);
      await expect
        .poll(() => transcript.evaluate((element) => element.scrollTop))
        .toBeGreaterThan(0);
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );

  realTest(
    "on an iPhone, a long swipe up stops at the top of what is shown, and the earlier messages read on the way go in once it rests, keeping the reader's place",
    async ({ realApp, browser }) => {
      let reads = 0;
      const { page, context } = await openLongChat(
        realApp,
        browser,
        (pass) => {
          reads += 1;
          pass();
        },
        IPHONE_SAFARI,
      );
      const transcript = page.getByRole("region", { name: "Transcript" });
      /** Whether the chat's first question is on screen in the transcript. */
      const firstInView = (): Promise<boolean> =>
        transcript.evaluate((element) => {
          const box = element.getBoundingClientRect();
          return [...element.querySelectorAll<HTMLElement>("[data-index]")].some((row) => {
            const rect = row.getBoundingClientRect();
            return (
              rect.bottom > box.top &&
              rect.top < box.bottom &&
              (row.textContent ?? "").includes("Question 1:")
            );
          });
        });
      await stands(transcript);

      // One swipe from the chat's end goes no higher than the top of what is shown, though the older window it read on
      // the way is already here.
      await swipeUpToTheTop(page, transcript);
      expect(reads).toBeGreaterThanOrEqual(1);
      const atTop = await rowAtTop(transcript);

      // Once the scroll rests, that window goes in above, and the row at the screen's top stays where it was.
      await expect
        .poll(() => transcript.evaluate((element) => element.scrollTop), { timeout: 10_000 })
        .toBeGreaterThan(0);
      await expect
        .poll(async () => Math.abs((await rowTopOf(transcript, atTop.key)) - atTop.top))
        .toBeLessThanOrEqual(2);

      // Swipe after swipe goes on, up to the chat's first question, with the chat's beginning above it.
      for (let swipe = 0; swipe < 30 && !(await firstInView()); swipe += 1) {
        await swipeUpToTheTop(page, transcript);
        await stands(transcript);
      }
      expect(await firstInView()).toBe(true);
      await expect(transcript.getByText(/^Beginning of the chat/)).toBeVisible();
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );

  realTest(
    "on an iPhone, a swipe up and straight back to the end keeps the last message at the bottom once the scroll rests",
    async ({ realApp, browser }) => {
      const { page, context } = await openLongChat(
        realApp,
        browser,
        (pass) => pass(),
        IPHONE_SAFARI,
      );
      const transcript = page.getByRole("region", { name: "Transcript" });
      const lastRow = transcript.locator("[data-index]").filter({ hasText: "Answer 120." });
      /** How far the transcript's bottom is below the last answer's bottom; null when that row is not drawn. */
      const belowLast = async (): Promise<number | null> => {
        const [box, row] = await Promise.all([
          transcript.boundingBox(),
          lastRow.boundingBox({ timeout: 1_000 }).catch(() => null),
        ]);
        return box === null || row === null
          ? null
          : Math.round(box.y + box.height - row.y - row.height);
      };
      const finger = (down: boolean): Promise<void> =>
        transcript.evaluate((element, isDown) => {
          const touch = new Touch({ identifier: 1, target: element, clientX: 195, clientY: 400 });
          const touches = isDown ? [touch] : [];
          element.dispatchEvent(
            new TouchEvent(isDown ? "touchstart" : "touchend", {
              touches,
              targetTouches: touches,
              changedTouches: [touch],
              bubbles: true,
            }),
          );
        }, down);
      // The first rest at the end sets the room above the first row.
      await page.waitForTimeout(1_500);

      // One finger: far up, with an older window read on the way (it waits for the scroll to rest), and straight back
      // down to the end.
      await finger(true);
      for (let step = 0; step < 30; step += 1) {
        await transcript.evaluate((element) => {
          element.scrollTop = Math.max(0, element.scrollTop - 1_500);
        });
        await page.waitForTimeout(40);
      }
      await transcript.evaluate((element) => {
        element.scrollTop = element.scrollHeight;
      });
      const atEnd = await belowLast();
      expect(atEnd).not.toBeNull();

      // The finger lifts and the scroll rests: the window read goes in, the room is set again, and the last message
      // stays where it was.
      // Taking the room away twice (once by the browser, which keeps the view at the shorter end, and once more by the
      // list) left the view 8,000 px above the end.
      await finger(false);
      await page.waitForTimeout(1_500);
      expect(await belowLast()).toBe(atEnd);
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );
});

/**
 * Rows drawn above the transcript's top (out of every scroll's reach), rows drawn over the top band, where the band is,
 * whether the screen's top says earlier messages are loading, and how many rows are on screen.
 */
function edgeLook(transcript: Locator): Promise<{
  above: number;
  overBand: number;
  bandInView: boolean;
  bandBelow: boolean;
  pill: boolean;
  rowsInView: number;
}> {
  return transcript.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const top = (element.firstElementChild as HTMLElement).getBoundingClientRect().top;
    const band = (
      element.querySelector("[data-transcript-edge]") as HTMLElement
    ).getBoundingClientRect();
    const rows = [...element.querySelectorAll("[data-index]")].map((row) =>
      row.getBoundingClientRect(),
    );
    return {
      above: rows.filter((row) => row.top < top - 1).length,
      overBand: rows.filter((row) => row.bottom > band.top + 1 && row.top < band.bottom - 1).length,
      bandInView: band.bottom > box.top && band.top < box.bottom,
      bandBelow: band.top >= box.bottom,
      pill: [...document.querySelectorAll('[role="status"]')].some((status) =>
        (status.textContent ?? "").includes("Loading earlier messages"),
      ),
      rowsInView: rows.filter((row) => row.bottom > box.top && row.top < box.bottom).length,
    };
  });
}

/**
 * Waits until the list stands: every row that was read is measured, and the room kept above the first one for what they
 * would grow by is set (after a scroll has rested) and gone again. A swipe begun before that, within some 1.5 s of an
 * opening on a busy machine, goes by a guess from the few rows measured first, and may run on into that room, whose top
 * says that earlier messages are loading.
 */
async function stands(transcript: Locator): Promise<void> {
  let looks = 0;
  let before = 0;
  await expect
    .poll(
      async () => {
        const { room, height } = await transcript.evaluate((element) => {
          const band = element.querySelector("[data-transcript-edge]") as HTMLElement;
          const list = element.firstElementChild as HTMLElement;
          return {
            room: Math.round(band.getBoundingClientRect().top - list.getBoundingClientRect().top),
            height: element.scrollHeight,
          };
        });
        looks = room === 0 && height === before ? looks + 1 : 0;
        before = height;
        return looks;
      },
      { intervals: [500], timeout: 30_000 },
    )
    .toBeGreaterThanOrEqual(3);
}

/** One finger down on the transcript, or lifted, as iOS reports it. */
function fingerOn(transcript: Locator, down: boolean): Promise<void> {
  return transcript.evaluate((element, isDown) => {
    const touch = new Touch({ identifier: 1, target: element, clientX: 195, clientY: 400 });
    const touches = isDown ? [touch] : [];
    element.dispatchEvent(
      new TouchEvent(isDown ? "touchstart" : "touchend", {
        touches,
        targetTouches: touches,
        changedTouches: [touch],
        bubbles: true,
      }),
    );
  }, down);
}

/**
 * One swipe up on an iPhone: a finger down, the view moved up `by` px a step until it goes no higher, then the finger
 * lifted. At every step no row is out of reach and none covers the top band, and the swipe never runs on past the top of
 * what is shown: the band never goes below the screen. Returns how far the view went.
 */
async function swipeUpToTheTop(page: Page, transcript: Locator, by = 600): Promise<number> {
  await fingerOn(transcript, true);
  let moved = 0;
  for (let step = 0; step < 400; step += 1) {
    const went = await transcript.evaluate((element, up) => {
      const from = element.scrollTop;
      element.scrollTop = Math.max(0, from - up);
      return from - element.scrollTop;
    }, by);
    await page.waitForTimeout(40);
    const seen = await edgeLook(transcript);
    expect(seen.above, `step ${step}: rows above the top`).toBe(0);
    expect(seen.overBand, `step ${step}: rows over the top band`).toBe(0);
    expect(seen.bandBelow, `step ${step}: the swipe ran on past what is shown`).toBe(false);
    moved += went;
    if (went === 0) break;
  }
  await fingerOn(transcript, false);
  return moved;
}

/** The row at the screen's top: its key and where it starts. */
function rowAtTop(transcript: Locator): Promise<{ key: string; top: number }> {
  return transcript.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const first = [...element.querySelectorAll<HTMLElement>("[data-index]")]
      .map((row) => ({ key: row.dataset.key ?? "", rect: row.getBoundingClientRect() }))
      .filter(({ rect }) => rect.bottom > box.top + 1)
      .sort((left, right) => left.rect.top - right.rect.top)[0];
    return { key: first?.key ?? "", top: first?.rect.top ?? Number.NaN };
  });
}

/** Where the row with this key starts now; NaN when it is not drawn. */
function rowTopOf(transcript: Locator, key: string): Promise<number> {
  return transcript.evaluate((element, wanted) => {
    const row = [...element.querySelectorAll<HTMLElement>("[data-index]")].find(
      (candidate) => candidate.dataset.key === wanted,
    );
    return row?.getBoundingClientRect().top ?? Number.NaN;
  }, key);
}

realTest.describe("new UI transcript: a chat that fits its window", () => {
  realTest.use({ seedEntries: { entries: questionsAndAnswers(10) } });

  realTest("all of it is drawn, from its first message on", async ({ realApp }) => {
    const page = await realApp.open({
      path: "/",
      beforeLoad: (opened) => opened.setViewportSize({ width: 1280, height: 6_000 }),
    });
    await page
      .getByRole("navigation", { name: "Chats" })
      .getByRole("button", { name: /^Question 1:/ })
      .click({ timeout: 120_000 });
    const transcript = page.getByRole("region", { name: "Transcript" });
    await expect(transcript.getByText("Answer 10.")).toBeVisible({ timeout: 60_000 });
    await expect(transcript.locator("[data-index]")).toHaveCount(20);
    expect(await transcript.evaluate((list) => list.scrollHeight - list.clientHeight)).toBe(0);
  });
});

realTest.describe("new UI transcript: a very long chat on an iPhone", () => {
  realTest.use({ seedEntries: { entries: VERY_LONG_CHAT } });
  realTest.setTimeout(240_000);

  realTest(
    "swipe after swipe up through older windows that come late: none runs on past what is shown, no row is out of reach, and the top band is never under a row",
    async ({ realApp, browser }) => {
      let reads = 0;
      // Each older window comes a second late, so a swipe meets the top while the band says it is loading.
      const { page, context } = await openLongChat(
        realApp,
        browser,
        (pass) => {
          reads += 1;
          setTimeout(pass, 1_000);
        },
        IPHONE_SAFARI,
        300,
      );
      const transcript = page.getByRole("region", { name: "Transcript" });
      await page.waitForTimeout(1_000);

      for (let swipe = 0; swipe < 3; swipe += 1) {
        await swipeUpToTheTop(page, transcript, 700);
        // The window under way comes and goes in above, at rest: the transcript can scroll up again.
        await expect
          .poll(() => transcript.evaluate((element) => element.scrollTop), { timeout: 15_000 })
          .toBeGreaterThan(0);
        expect(await edgeLook(transcript)).toMatchObject({ above: 0, overBand: 0, pill: false });
      }
      expect(reads).toBeGreaterThanOrEqual(3);
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );
});

realTest.describe("new UI transcript: a chat of long tool output on an iPhone", () => {
  realTest.use({ seedEntries: { entries: TOOL_CHAT } });
  realTest.setTimeout(240_000);

  realTest(
    "fifteen screens up a chat of long tool output, swipe after swipe: each stops at the top of what is shown and the next goes on after the rest",
    async ({ realApp, browser }) => {
      let reads = 0;
      // Each older window comes a little late, as over a phone's link.
      const { page, context } = await openLongChat(
        realApp,
        browser,
        (pass) => {
          reads += 1;
          setTimeout(pass, 150);
        },
        IPHONE_SAFARI,
        60,
        TOOL_WINDOW_BYTES,
      );
      const transcript = page.getByRole("region", { name: "Transcript" });
      await page.waitForTimeout(1_000);

      const travel = 15 * (await transcript.evaluate((element) => element.clientHeight));
      let moved = 0;
      for (let swipe = 0; swipe < 40 && moved < travel; swipe += 1) {
        moved += await swipeUpToTheTop(page, transcript, 400);
        await expect
          .poll(() => transcript.evaluate((element) => element.scrollTop), { timeout: 15_000 })
          .toBeGreaterThan(0);
      }
      expect(moved).toBeGreaterThanOrEqual(travel);
      expect(reads).toBeGreaterThanOrEqual(5);
      expect(await edgeLook(transcript)).toMatchObject({ above: 0, overBand: 0 });
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );
});
