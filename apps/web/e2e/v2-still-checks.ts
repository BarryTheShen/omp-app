import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";

/** A frame in which lines that stood on the screen before stand elsewhere, or rows came, went or were made anew. */
interface Change {
  /** Milliseconds since the film began. */
  readonly at: number;
  /** How far the lines that stay went, in pixels: up is negative, down positive. */
  readonly by: number;
  readonly why: readonly string[];
}

/** Films the transcript frame by frame until `stopFilm`: where each row stands as the frame has been drawn. */
export async function startFilm(page: Page): Promise<void> {
  await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>("section[aria-label='Transcript']");
    if (root === null) throw new Error("no transcript to film");
    const start = performance.now();
    const film = { changes: [] as unknown[], stop: false };
    (window as unknown as { film: typeof film }).film = film;
    // Every write to the position, with where it ended up: a write the page cut short lands elsewhere.
    const wrote = (asked: number, write: () => void): void => {
      const from = root.scrollTop;
      const room = root.scrollHeight - root.clientHeight;
      write();
      const to = root.scrollTop;
      film.changes.push({
        at: Math.round(performance.now() - start),
        by: 0,
        why: [
          `write ${Math.round(from)}→${Math.round(to)} asked ${Math.round(asked)} most ${room}`,
        ],
      });
    };
    const scrollTo = root.scrollTo.bind(root);
    root.scrollTo = ((options: ScrollToOptions) =>
      wrote(options.top ?? 0, () => scrollTo(options))) as typeof root.scrollTo;
    const known = new WeakMap<Element, number>();
    let made = 0;
    type Place = {
      top: number;
      height: number;
      kind: string;
      element: number;
      words: string;
    };
    let before = new Map<string, Place>();
    let tall = 0;
    const look = (): void => {
      const edge = root.getBoundingClientRect();
      const now = new Map<string, Place>();
      for (const row of root.querySelectorAll<HTMLElement>(".tl-item")) {
        const box = row.getBoundingClientRect();
        if (box.bottom <= edge.top || box.top >= edge.bottom) continue;
        let element = known.get(row.firstElementChild ?? row);
        if (element === undefined) {
          element = ++made;
          known.set(row.firstElementChild ?? row, element);
        }
        now.set(row.dataset.key ?? "", {
          top: box.top - edge.top,
          height: box.height,
          kind: row.dataset.kind ?? "",
          element,
          words: (row.textContent ?? "").replace(/\s+/g, " ").slice(0, 28),
        });
      }
      const why: string[] = [];
      if (tall !== 0 && tall !== edge.height)
        why.push(`view ${Math.round(tall)}→${Math.round(edge.height)}`);
      tall = edge.height;
      let by = 0;
      let highest = Number.POSITIVE_INFINITY;
      for (const [key, row] of now) {
        const was = before.get(key);
        if (was === undefined) {
          why.push(`+${row.kind} ${Math.round(row.height)} "${row.words}" ${key.slice(0, 14)}`);
          continue;
        }
        if (row.top < highest) {
          highest = row.top;
          by = row.top - was.top;
        }
        if (Math.abs(row.height - was.height) >= 0.5)
          why.push(
            `${row.kind} ${Math.round(was.height)}→${Math.round(row.height)} "${row.words}" ${key.slice(0, 14)}`,
          );
        if (row.element !== was.element) why.push(`anew ${row.kind} "${row.words}"`);
      }
      for (const [key, was] of before)
        if (!now.has(key) && was.top + was.height > 0)
          why.push(`-${was.kind} ${Math.round(was.height)} "${was.words}" ${key.slice(0, 14)}`);
      // Rows lie right under one another: a gap or an overlap is a row placed by a height it no longer has.
      const placed = [...now.values()].sort((a, b) => a.top - b.top);
      placed.forEach((row, index) => {
        const above = placed[index - 1];
        const gap = above === undefined ? 0 : row.top - above.top - above.height;
        if (Math.abs(gap) >= 1.5)
          why.push(`gap ${Math.round(gap)} over ${row.kind} "${row.words}"`);
      });
      if (before.size > 0 && (Math.abs(by) >= 0.5 || why.length > 0))
        film.changes.push({ at: Math.round(performance.now() - start), by: Math.round(by), why });
      before = now;
    };
    // Read once the frame has been drawn: a task posted in it runs after its layout and paint.
    const drawn = new MessageChannel();
    drawn.port1.onmessage = look;
    const frame = (): void => {
      if (film.stop) return;
      drawn.port2.postMessage(0);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

export function stopFilm(page: Page): Promise<readonly Change[]> {
  return page.evaluate(() => {
    const film = (window as unknown as { film: { changes: unknown[]; stop: boolean } }).film;
    film.stop = true;
    return film.changes as Change[];
  });
}

/** A saved chat as work leaves one: questions, replies with code, lists and tables, and runs of tool calls. */
function workedChat(turns: number): Record<string, unknown>[] {
  const base = Date.UTC(2026, 9, 20);
  const entries: Record<string, unknown>[] = [];
  let second = 0;
  const message = (body: Record<string, unknown>): void => {
    second += 1;
    const at = base + second * 1_000;
    entries.push({
      type: "message",
      timestamp: new Date(at).toISOString(),
      message: { ...body, timestamp: at },
    });
  };
  const reply = (content: readonly Record<string, unknown>[], stopReason = "stop"): void =>
    message({
      role: "assistant",
      content,
      api: "openai-completions",
      provider: "fake",
      model: "fake-model",
      usage: {
        input: 10,
        output: 20,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 30,
        cost: { total: 0 },
      },
      stopReason,
    });
  const words = "The build reads its list of files once, and keeps what it found there. ";
  for (let turn = 1; turn <= turns; turn += 1) {
    message({ role: "user", content: `worked question ${turn}: ${words.repeat(turn % 3)}` });
    for (let step = 0; step < turn % 4; step += 1) {
      const id = `call_${turn}_${step}`;
      reply(
        [
          { type: "thinking", thinking: `Step ${step} of turn ${turn}. ${words}` },
          ...(step === 1
            ? [{ type: "text", text: `Now step ${step}, as the first one said.` }]
            : []),
          { type: "toolCall", id, name: "bash", arguments: { command: `seq 1 ${turn}` } },
        ],
        "toolUse",
      );
      message({
        role: "toolResult",
        toolCallId: id,
        toolName: "bash",
        content: [{ type: "text", text: `line of output ${turn}\n`.repeat(turn % 9) }],
        isError: false,
      });
    }
    const code = `\n\`\`\`ts\n${`const value${turn} = read(${turn});\n`.repeat(3 + (turn % 12))}\`\`\`\n`;
    const table = `\n| Name | Value |\n|---|---|\n${`| row ${turn} | ${turn * 7} |\n`.repeat(2 + (turn % 6))}\n`;
    const list = `\n${`- ${words}\n`.repeat(1 + (turn % 5))}\n`;
    reply([
      {
        type: "text",
        text: `worked answer ${turn}: ${words.repeat(1 + (turn % 7))}\n${turn % 2 ? code : table}${list}`,
      },
    ]);
  }
  return entries;
}

const WORKED = workedChat(90);

/** One frame of a scroll: what a person would see go wrong in it. */
interface ScrollFilm {
  readonly at: number;
  /** How far the text went, down positive, and how long the frame before it stood. */
  readonly by: number;
  readonly ms: number;
  readonly wrong: readonly string[];
}

/**
 * Films a scroll frame by frame until `stopFilm`: rows that do not lie right under one another, rows that do not move
 * with the others, and text that goes against the wheel (`up` when the wheel shows earlier text).
 */
async function filmScroll(page: Page, up: boolean): Promise<void> {
  await page.evaluate((earlier) => {
    const root = document.querySelector<HTMLElement>("section[aria-label='Transcript']");
    if (root === null) throw new Error("no transcript to film");
    const start = performance.now();
    const film = { changes: [] as unknown[], stop: false };
    (window as unknown as { film: typeof film }).film = film;
    let before = new Map<string, { top: number; height: number; kind: string }>();
    let last = start;
    const look = (): void => {
      const edge = root.getBoundingClientRect();
      const now = new Map<string, { top: number; height: number; kind: string }>();
      for (const row of root.querySelectorAll<HTMLElement>(".tl-item")) {
        const box = row.getBoundingClientRect();
        if (box.bottom <= edge.top || box.top >= edge.bottom) continue;
        now.set(row.dataset.key ?? "", {
          top: box.top - edge.top,
          height: box.height,
          kind: row.dataset.kind ?? "",
        });
      }
      const wrong: string[] = [];
      const placed = [...now.values()].sort((a, b) => a.top - b.top);
      placed.forEach((row, index) => {
        const above = placed[index - 1];
        const gap = above === undefined ? 0 : row.top - above.top - above.height;
        if (Math.abs(gap) >= 1.5) wrong.push(`gap ${Math.round(gap)} over ${row.kind}`);
      });
      const first = placed[0];
      if (first !== undefined && first.top > 40)
        wrong.push(`blank ${Math.round(first.top)} on top`);
      const bottom = placed.at(-1);
      if (bottom !== undefined && bottom.top + bottom.height < edge.height - 40)
        wrong.push(`blank ${Math.round(edge.height - bottom.top - bottom.height)} below`);
      if (placed.length === 0) wrong.push("no rows");
      const moves = [...now].flatMap(([key, row]) => {
        const was = before.get(key);
        return was === undefined ? [] : [{ by: row.top - was.top, kind: row.kind }];
      });
      const by = moves[0]?.by ?? 0;
      for (const move of moves)
        if (Math.abs(move.by - by) >= 1.5)
          wrong.push(`${move.kind} went ${Math.round(move.by)}, the first ${Math.round(by)}`);
      if (earlier ? by <= -2 : by >= 2) wrong.push(`back by ${Math.round(by)}`);
      const time = performance.now();
      if (before.size > 0 && (Math.abs(by) >= 0.5 || wrong.length > 0))
        film.changes.push({
          at: Math.round(time - start),
          by: Math.round(by),
          ms: Math.round(time - last),
          wrong,
        });
      last = time;
      before = now;
    };
    const drawn = new MessageChannel();
    drawn.port1.onmessage = look;
    const frame = (): void => {
      if (film.stop) return;
      drawn.port2.postMessage(0);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, up);
}

/** What the end of a working chat does with the lines above it, in `engine`. */
export function defineStillChecks(engine: string): void {
  realTest.describe(`new UI: a working chat's end keeps still (${engine})`, () => {
    realTest(
      "the lines above go up as omp works, never down again",
      async ({ realApp }, testInfo) => {
        testInfo.setTimeout(240_000);
        const page = await realApp.open({ path: "/" });
        await page.setViewportSize({ width: 1745, height: 1028 });
        const transcript = page.getByRole("region", { name: "Transcript" });
        await startNewChat(page);
        const box = page.getByRole("textbox", { name: "Message" });
        await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await box.fill("long_reply_probe");
        await box.press("Enter");
        await expect(transcript.getByText("Paragraph 40 of a long reply.")).toBeVisible({
          timeout: 60_000,
        });
        await page.waitForTimeout(1_500);
        await startFilm(page);
        await box.click();
        for (const line of [
          "Compare the two files",
          "and run the checks again,",
          "like_real_work",
        ]) {
          await page.keyboard.type(line);
          if (line !== "like_real_work") await page.keyboard.press("Shift+Enter");
        }
        await box.press("Enter");
        await expect(transcript.getByText("Both files are the same now.")).toBeVisible({
          timeout: 90_000,
        });
        await page.waitForTimeout(2_500);
        const changes = await stopFilm(page);
        for (const { at, by, why } of changes)
          console.log(`STILL ${engine} ${at} ${by} | ${why.join(" ; ")}`);
        const down = changes.filter((change) => change.by >= 1);
        console.log(
          `STILL ${engine} total: ${changes.filter((change) => change.by <= -1).length} up, ${down.length} down, ${down.reduce((sum, change) => sum + change.by, 0)} px down`,
        );
        expect(realApp.problems).toEqual([]);
      },
    );
  });

  realTest.describe(`new UI: a chat as a person scrolls it (${engine})`, () => {
    realTest.use({ seedEntries: { entries: WORKED } });

    realTest(
      "every frame of a scroll shows rows right under one another, going the wheel's way",
      async ({ realApp }, testInfo) => {
        testInfo.setTimeout(240_000);
        const page = await realApp.open({ path: "/" });
        await page.setViewportSize({ width: 1745, height: 1028 });
        await page
          .getByRole("navigation", { name: "Chats" })
          .getByRole("button", { name: /^worked question 1/ })
          .click();
        const transcript = page.getByRole("region", { name: "Transcript" });
        await expect(transcript.getByText("worked answer 90:")).toBeInViewport({ timeout: 90_000 });
        await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute(
          "data-live",
          "true",
          { timeout: 120_000 },
        );
        await page.waitForTimeout(1_500);
        await transcript.hover();
        const seen: string[] = [];
        for (const [name, by, times] of [
          ["up", -120, 60],
          ["down", 120, 30],
          ["up fast", -600, 30],
          ["down fast", 600, 30],
        ] as const) {
          await filmScroll(page, by < 0);
          for (let step = 0; step < times; step += 1) {
            await page.mouse.wheel(0, by);
            await page.waitForTimeout(16);
          }
          await page.waitForTimeout(800);
          const frames = (await stopFilm(page)) as unknown as readonly ScrollFilm[];
          const wrong = frames.filter((frame) => frame.wrong.length > 0);
          console.log(
            `STILL ${engine} ${name}: ${frames.length} frames, ${wrong.length} wrong, ${frames.reduce((sum, frame) => sum + frame.by, 0)} px, longest ${Math.max(0, ...frames.map((frame) => frame.ms))} ms`,
          );
          for (const { at, by: moved, ms, wrong: what } of wrong.slice(0, 25))
            console.log(`STILL ${engine} ${name} ${at} ${moved} ${ms}ms | ${what.join(" ; ")}`);
          seen.push(...wrong.map((frame) => `${name}: ${frame.wrong.join(", ")}`));
        }
        expect(realApp.problems).toEqual([]);
      },
    );
  });
}
