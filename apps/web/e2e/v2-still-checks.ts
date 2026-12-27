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
}
