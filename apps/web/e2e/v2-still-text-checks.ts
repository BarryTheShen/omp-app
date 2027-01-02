import type { Locator, Page } from "@playwright/test";
import { toolsOf } from "./chat-tools";
import { expect, type RealApp, realTest } from "./real-omp";

/**
 * What stands over the line that is read is drawn, or changes its height, and the line stays where it is: diagrams whose
 * drawer comes late, a card whose program answers late, a widget that grows and shrinks all the time, formulas and a
 * chart. Filmed: where the line is in each frame as the page shows it. In Chromium, Firefox and WebKit, some of it with
 * the browser's own hold on the text taken away, as the desktop window's engine (WebKitGTK) has none.
 */

const lines = (count: number, what: string): string =>
  Array.from({ length: count }, (_, at) => `Line ${at + 1} of what ${what}.`).join("\n\n");

/** One of each, none of which has the height its source lets one guess. */
const FIGURES = [
  "```mermaid flowchart LR",
  "A[Build] --> B[Test]",
  "```",
  "",
  "The formula $\\frac{a}{b} + \\sqrt{x^2 + y^2}$, and another:",
  "",
  "$$\\sum_{n=1}^{\\infty} \\frac{1}{n^2} = \\frac{\\pi^2}{6}$$",
  "",
  "```mermaid flowchart TD",
  "A[Build] --> B{Tests pass?}",
  "B -->|yes| C[Package]",
  "B -->|no| D[Fix]",
  "D --> E[Look again]",
  "E --> A",
  "```",
  "",
  "| Model | Speed |",
  "|---|---|",
  "| Alpha | 12 ms |",
  "| Beta | 30 ms |",
  "| Gamma | 21 ms |",
  "",
  "```ui",
  '<Card title="Cost">',
  '  <Stat label="Per month" value="$160" />',
  '  <Steps items={["Order", "Install", "Run", "Look", "Mend", "Ship"]} current={1} />',
  '  <Stat label="Per year" value="$1920" />',
  '  <Stat label="Per day" value="$5" />',
  "</Card>",
  "```",
  "",
  "```widget",
  '<div id="box" style="height:200px">A widget</div>',
  "<script>",
  "let high = false;",
  'setInterval(() => { high = !high; document.getElementById("box").style.height = high ? "460px" : "200px"; }, 400);',
  "</script>",
  "```",
].join("\n");

/** What the reader reads, well under the figures. */
const READ = "Line 50 of what follows.";
const LONG = `Here they are.\n\n${FIGURES}\n\n${lines(60, "follows")}`;

const USAGE = {
  input: 10,
  output: 20,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 30,
  cost: { total: 0 },
};

/** A saved chat: some turns, then `LONG`, then some more, and figures once more in its newest reply. */
function savedChat(): Record<string, unknown>[] {
  const base = Date.UTC(2026, 9, 20);
  const replies = [
    "One.",
    "Two.",
    LONG,
    "Three.",
    "Four.",
    `${FIGURES.replaceAll("A widget", "The last widget")}\n\n${lines(40, "comes last")}\n\nIts end.`,
  ];
  return replies.flatMap((text, turn) => {
    const at = base + turn * 2_000;
    return [
      {
        type: "message",
        timestamp: new Date(at).toISOString(),
        message: { role: "user", content: `still question ${turn}`, timestamp: at },
      },
      {
        type: "message",
        timestamp: new Date(at + 1_000).toISOString(),
        message: {
          role: "assistant",
          content: [{ type: "text", text }],
          api: "openai-completions",
          provider: "fake",
          model: "fake-model",
          usage: USAGE,
          stopReason: "stop",
          timestamp: at + 1_000,
        },
      },
    ];
  });
}

interface FilmWindow {
  film?: { tops: number[]; on: boolean };
  startFilm: (list: string, words: string) => void;
}

/**
 * Notes where the line is in each frame as the page shows it: once the page's scripts, its layout and all it puts right
 * after that are done. Its `ResizeObserver`s are heard in rounds that go deeper into the page each time, so the last of
 * some ever deeper elements tells when they are. The place itself an `IntersectionObserver` tells, which is asked after
 * them: asked by a script, WebKit would first put right what it otherwise shows a frame late. (Firefox asks it before.)
 */
function filming(): void {
  const wide = window as unknown as FilmWindow;
  wide.startFilm = (list, words) => {
    const film: { tops: number[]; on: boolean } = { tops: [], on: true };
    wide.film = film;
    let line: Element | null = null;
    const look = (): void => {
      if (line === null || !line.isConnected)
        line =
          [...document.querySelectorAll(`${list} p`)].find((each) => each.textContent === words) ??
          null;
      // A line that is gone stands nowhere, which no check takes for its place.
      if (line === null) film.tops.push(Number.MAX_SAFE_INTEGER);
      else if (navigator.userAgent.includes("Firefox"))
        film.tops.push(line.getBoundingClientRect().top);
      else {
        // (A busy page hears two frames' observers at once, in any order: each has its own frame to fill.)
        const frame = film.tops.push(Number.NaN) - 1;
        const place = new IntersectionObserver(([entry]) => {
          place.disconnect();
          if (entry !== undefined) film.tops[frame] = entry.boundingClientRect.top;
        });
        place.observe(line);
      }
    };
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;top:0;left:0;visibility:hidden";
    document.body.append(host);
    const rounds: HTMLElement[] = [];
    let deep: HTMLElement = host;
    for (let depth = 0; depth < 203; depth += 1) {
      deep = deep.appendChild(document.createElement("div"));
      if (depth >= 200) rounds.push(deep);
    }
    let count = 0;
    const tell = (round: number): void => {
      const element = rounds[round];
      if (element === undefined) look();
      else element.style.width = `${10 + (count % 50)}px`;
    };
    rounds.forEach((element, round) => {
      element.style.width = "0";
      new ResizeObserver(([entry]) => {
        if (entry !== undefined && entry.contentRect.width > 0) tell(round + 1);
      }).observe(element);
    });
    const frame = (): void => {
      if (!film.on) {
        host.remove();
        return;
      }
      count += 1;
      tell(0);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  };
}

const startFilm = (page: Page, list: string, words: string): Promise<void> =>
  page.evaluate(
    ([one, two]) => (window as unknown as FilmWindow).startFilm(one as string, two as string),
    [list, words],
  );

/** Takes the browser's own hold on the text away (scroll anchoring). */
function unanchored(): void {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("* { overflow-anchor: none !important }");
  document.adoptedStyleSheets = [sheet];
}

/** Where the line was in each frame. */
const endFilm = async (page: Page): Promise<readonly number[]> => {
  const tops = await page.evaluate(() => {
    const { film } = window as unknown as FilmWindow;
    if (film === undefined) return [];
    film.on = false;
    return film.tops.filter((top) => !Number.isNaN(top));
  });
  // (A headless WebKit draws few frames on a busy machine.)
  expect(tops.length).toBeGreaterThan(5);
  return tops;
};

/** How the line went, for a check that fails. */
const way = (tops: readonly number[]): string =>
  tops
    .flatMap((top, at) =>
      at === 0 || Math.abs(top - (tops[at - 1] as number)) < 0.5
        ? []
        : [`${at}: ${Math.round(top)}`],
    )
    .slice(0, 40)
    .join(", ");

/** The film's end: the line was in one place in all of it, `place` if it is known. */
async function stoodStill(page: Page, when: string, place?: number): Promise<void> {
  const tops = await endFilm(page);
  const from = place ?? (tops[0] as number);
  const away = Math.max(...tops.map((top) => Math.abs(top - from)));
  expect
    .soft(
      away,
      `the line, ${when}: ${Math.round(from)}, 0: ${Math.round(tops[0] as number)}, ${way(tops)}`,
    )
    .toBeLessThanOrEqual(1);
}

/** Waits until the list stands still: a scroll's own glide is over. */
async function atRest(line: Locator): Promise<void> {
  const top = () => line.evaluate((element) => element.getBoundingClientRect().top);
  let before = await top();
  await expect
    .poll(
      async () => {
        const now = await top();
        const same = Math.abs(now - before) < 0.5;
        before = now;
        return same;
      },
      { intervals: [200] },
    )
    .toBe(true);
}

/** Scrolls with the wheel, as a reader does, until `line` stands `under` px under the list's top. */
async function wheelTo(page: Page, list: Locator, line: Locator, under: number): Promise<void> {
  const view = await list.boundingBox();
  if (view === null) throw new Error("The list is not on the page.");
  await page.mouse.move(view.x + view.width / 2, view.y + view.height / 2);
  for (let turn = 0; turn < 40; turn += 1) {
    const at = await line.boundingBox();
    const off = at === null ? -600 : at.y - view.y - under;
    if (Math.abs(off) < 20) break;
    await page.mouse.wheel(0, Math.max(-600, Math.min(600, off)));
    await page.waitForTimeout(120);
  }
  await atRest(line);
  await page.waitForTimeout(400);
}

const figureHeights = (list: Locator): Promise<number[]> =>
  list
    .locator("figure.vf:not([data-kind=widget]) .vf-frame")
    .evaluateAll((all) => all.map((each) => Math.round(each.getBoundingClientRect().height)));

export function defineStillTextChecks(engine: "Chromium" | "Firefox" | "WebKit"): void {
  realTest.describe(`new UI: the line that is read, in ${engine}`, () => {
    realTest.setTimeout(300_000);
    realTest.use({ seedEntries: { entries: savedChat() } });

    /**
     * The page, whose scripts that come later wait, as on a slow line, until they are let through; `anchors`: the browser
     * holds the text itself where it can, which must not add to what the app does.
     */
    async function opened(realApp: RealApp, anchors: boolean) {
      // With the service worker kept out, a widget's page says that it has none.
      realApp.allowProblem(/service ?worker/i);
      // The film's own elements stand deeper than the app's, and the page tells of no others once it told of them.
      realApp.allowProblem(/ResizeObserver loop/);
      let letThrough = (): void => undefined;
      let gate: Promise<void> = Promise.resolve();
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (made) => {
          await made.setViewportSize({ width: 1500, height: 1000 });
          await made.addInitScript(filming);
          if (!anchors) await made.addInitScript(unanchored);
          await made.route(/\/(mermaid|esm-)[^/]*\.js$/, async (route) => {
            await gate;
            await route.continue();
          });
        },
      });
      const holdBack = (): void => {
        gate = new Promise((done) => {
          letThrough = done;
        });
      };
      return { page, holdBack, letThrough: () => letThrough() };
    }

    /**
     * Reads the line in `list` while everything over it is drawn, then while the widget goes on changing its height, and
     * then scrolls with the wheel meanwhile.
     */
    async function reads(
      page: Page,
      selector: string,
      list: Locator,
      letThrough: () => void,
    ): Promise<void> {
      const line = list.getByText(READ, { exact: true });
      const text = list.locator(".tr-mdx").filter({ hasText: READ });
      await wheelTo(page, list, line, 120);
      await expect(text.locator("figure.vf img")).toHaveCount(0);
      await startFilm(page, selector, READ);
      await page.waitForTimeout(500);
      letThrough();
      await expect(text.locator("figure.vf img")).toHaveCount(2, { timeout: 60_000 });
      await expect(text.locator(".vu-card")).toHaveCount(1, { timeout: 60_000 });
      await page.waitForTimeout(2_000);
      await stoodStill(page, "as the figures are drawn");

      await wheelTo(page, list, line, 120);
      await startFilm(page, selector, READ);
      for (let step = 0; step < 5; step += 1) {
        await page.mouse.wheel(0, -100);
        await page.waitForTimeout(350);
      }
      await atRest(line);
      await page.waitForTimeout(1_000);
      const places = await endFilm(page);
      const [from, to] = [places[0] as number, places.at(-1) as number];
      expect
        .soft(Math.abs(to - from - 500), `the wheel's own way: ${way(places)}`)
        .toBeLessThanOrEqual(2);
      const back = places.map((place, at) => (places[at - 1] ?? place) - place);
      expect
        .soft(Math.max(...back), `back against the wheel: ${way(places)}`)
        .toBeLessThanOrEqual(1);
    }

    realTest(
      "stays where it is in a chat while figures over it are drawn, and as they were drawn they have their room again",
      async ({ realApp }) => {
        const { page, holdBack, letThrough } = await opened(realApp, engine !== "Chromium");
        holdBack();
        await page
          .getByRole("navigation", { name: "Chats" })
          .getByRole("button", { name: /still question 0/ })
          .click();
        const list = page.getByRole("region", { name: "Transcript" });
        const selector = "section[aria-label='Transcript']";
        // At the chat's end, the end stays in view.
        await expect(list.getByText("Its end.", { exact: true })).toBeInViewport({
          timeout: 60_000,
        });
        await page.waitForTimeout(1_000);
        await startFilm(page, selector, "Its end.");
        await page.waitForTimeout(3_000);
        await stoodStill(page, "at the chat's end");

        await reads(page, selector, list, letThrough);

        // The page loaded again: nothing is drawn yet, and each has the room it had.
        const line = list.getByText(READ, { exact: true });
        await wheelTo(page, list, line, 120);
        const drawn = await figureHeights(list);
        // (Asked between two frames, the page tells where the line is before it is put right.)
        await startFilm(page, selector, READ);
        await page.waitForTimeout(1_000);
        const place = (await endFilm(page)).at(-1) ?? 0;
        holdBack();
        await page.reload();
        await expect(line).toBeInViewport({ timeout: 60_000 });
        await page.waitForTimeout(1_000);
        expect.soft(await figureHeights(list), "their room before they are drawn").toEqual(drawn);
        await startFilm(page, selector, READ);
        await page.waitForTimeout(500);
        letThrough();
        await expect(list.locator("figure.vf img").first()).toBeAttached({ timeout: 60_000 });
        await page.waitForTimeout(2_000);
        await stoodStill(page, "as they are drawn again", place);
      },
    );

    realTest(
      "stays where it is in a thread while figures over it are drawn",
      async ({ realApp }) => {
        const { page, holdBack, letThrough } = await opened(realApp, false);
        const { call, opened: thread } = await toolsOf(page);
        const id = await thread("Many figures");
        await call("thread_update", { id, text: LONG }, /Posted/);
        holdBack();
        await page
          .getByRole("navigation", { name: "Side panel" })
          .getByRole("button", { name: /^Workbench/ })
          .click();
        const panel = page.getByRole("complementary", { name: "Side panel" });
        await panel.getByRole("button", { name: /^Many figures, Open/ }).click();
        const timeline = panel
          .getByRole("region", { name: "Thread: Many figures" })
          .locator("div:has(> ol[aria-label='Timeline'])");
        await expect(timeline.getByText("Line 60 of what follows.")).toBeVisible({
          timeout: 60_000,
        });
        await reads(page, "div:has(> ol[aria-label='Timeline'])", timeline, letThrough);
      },
    );
  });
}
