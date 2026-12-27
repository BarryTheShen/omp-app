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

/** A film under way on the page: what it noted so far, until `stop`. */
interface Film {
  readonly changes: unknown[];
  stop: boolean;
}

interface FilmingWindow {
  film: Film;
  filmFrames: <T>(read: () => T, compare: (now: T, before: T | undefined) => void) => Film;
}

/**
 * Puts `filmFrames` on the page: `read` looks at what the page shows, and `compare` hears each frame's look with the one
 * before. A look is what the page painted: it is taken once the frame is laid out, by the size of an empty element that
 * changes with every frame and every change of the page, and the last look before the paint counts. (One taken in a task
 * after the frame saw a row that had come in since then and went again before the next frame: nobody saw it.)
 */
async function readyToFilm(page: Page): Promise<void> {
  await page.evaluate(() => {
    const filming = window as unknown as FilmingWindow;
    if (filming.filmFrames !== undefined) return;
    filming.filmFrames = <T>(read: () => T, compare: (now: T, before: T | undefined) => void) => {
      const film: Film = { changes: [], stop: false };
      filming.film = film;
      // Beside the body, whose changes are watched, and deeper than anything in it: sizes that change while the page tells
      // of others are told in the same frame only when they stand deeper than those.
      const outer = document.documentElement.appendChild(document.createElement("div"));
      outer.style.cssText = "position: fixed; top: 0; left: 0; visibility: hidden";
      let deep: HTMLElement = outer;
      for (let depth = 0; depth < 128; depth += 1)
        deep = deep.appendChild(document.createElement("div"));
      let drawings = 0;
      const anew = (): void => {
        drawings = (drawings + 1) % 1_024;
        deep.style.width = `${drawings / 32}px`;
      };
      let look: { readonly now: T } | undefined;
      const laidOut = new ResizeObserver(() => {
        look = { now: read() };
      });
      laidOut.observe(deep);
      const changed = new MutationObserver(anew);
      changed.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      let before: T | undefined;
      const frame = (): void => {
        if (look !== undefined) {
          compare(look.now, before);
          before = look.now;
          look = undefined;
        }
        if (film.stop) {
          laidOut.disconnect();
          changed.disconnect();
          outer.remove();
          return;
        }
        anew();
        requestAnimationFrame(frame);
      };
      requestAnimationFrame(frame);
      return film;
    };
  });
}

/** Films the transcript frame by frame until `stopFilm`: where each row stands in each frame. */
export async function startFilm(page: Page): Promise<void> {
  await readyToFilm(page);
  await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>("section[aria-label='Transcript']");
    if (root === null) throw new Error("no transcript to film");
    const start = performance.now();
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
    type Look = { at: number; view: number; rows: Map<string, Place> };
    const read = (): Look => {
      const edge = root.getBoundingClientRect();
      const rows = new Map<string, Place>();
      for (const row of root.querySelectorAll<HTMLElement>(".tl-item")) {
        const box = row.getBoundingClientRect();
        if (box.bottom <= edge.top || box.top >= edge.bottom) continue;
        let element = known.get(row.firstElementChild ?? row);
        if (element === undefined) {
          element = ++made;
          known.set(row.firstElementChild ?? row, element);
        }
        rows.set(row.dataset.key ?? "", {
          top: box.top - edge.top,
          height: box.height,
          kind: row.dataset.kind ?? "",
          element,
          words: (row.textContent ?? "").replace(/\s+/g, " ").slice(0, 28),
        });
      }
      return { at: Math.round(performance.now() - start), view: edge.height, rows };
    };
    const film = (window as unknown as FilmingWindow).filmFrames(read, (look, last) => {
      if (last === undefined) return;
      const [now, before] = [look.rows, last.rows];
      const why: string[] = [];
      if (last.view !== look.view)
        why.push(`view ${Math.round(last.view)}→${Math.round(look.view)}`);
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
        film.changes.push({ at: look.at, by: Math.round(by), why });
    });
  });
}

export function stopFilm(page: Page): Promise<readonly Change[]> {
  return page.evaluate(() => {
    const { film } = window as unknown as FilmingWindow;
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
  await readyToFilm(page);
  await page.evaluate((earlier) => {
    const root = document.querySelector<HTMLElement>("section[aria-label='Transcript']");
    if (root === null) throw new Error("no transcript to film");
    const start = performance.now();
    const read = () => {
      const edge = root.getBoundingClientRect();
      const rows = new Map<string, { top: number; height: number; kind: string }>();
      for (const row of root.querySelectorAll<HTMLElement>(".tl-item")) {
        const box = row.getBoundingClientRect();
        if (box.bottom <= edge.top || box.top >= edge.bottom) continue;
        rows.set(row.dataset.key ?? "", {
          top: box.top - edge.top,
          height: box.height,
          kind: row.dataset.kind ?? "",
        });
      }
      return { at: performance.now(), view: edge.height, place: root.scrollTop, rows };
    };
    const film = (window as unknown as FilmingWindow).filmFrames(read, (look, last) => {
      const now = look.rows;
      const before = last?.rows ?? new Map<string, { top: number; height: number; kind: string }>();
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
      if (bottom !== undefined && bottom.top + bottom.height < look.view - 40)
        wrong.push(`blank ${Math.round(look.view - bottom.top - bottom.height)} below`);
      if (placed.length === 0) wrong.push("no rows");
      const moves = [...now].flatMap(([key, row]) => {
        const was = before.get(key);
        return was === undefined ? [] : [{ by: row.top - was.top, kind: row.kind }];
      });
      // A frame late enough shows none of the rows of the one before: the list's own place tells how far it went.
      const by = moves[0]?.by ?? (last === undefined ? 0 : last.place - look.place);
      for (const move of moves)
        if (Math.abs(move.by - by) >= 1.5)
          wrong.push(`${move.kind} went ${Math.round(move.by)}, the first ${Math.round(by)}`);
      if (earlier ? by <= -2 : by >= 2) wrong.push(`back by ${Math.round(by)}`);
      if (last !== undefined && (Math.abs(by) >= 0.5 || wrong.length > 0))
        film.changes.push({
          at: Math.round(look.at - start),
          by: Math.round(by),
          ms: Math.round(look.at - last.at),
          wrong,
        });
    });
  }, up);
}

/**
 * Films a chat being opened, frame by frame until `stopFilm`: what the transcript shows, and each frame in which rows that
 * stay move, do not lie right under one another, or leave the screen blank.
 */
async function filmOpening(page: Page): Promise<void> {
  await readyToFilm(page);
  await page.evaluate(() => {
    const start = performance.now();
    type Place = { top: number; height: number; kind: string; words: string };
    const read = () => {
      const roots = [
        ...document.querySelectorAll<HTMLElement>("section[aria-label='Transcript']"),
      ].filter((one) => one.clientHeight > 0 && getComputedStyle(one).visibility !== "hidden");
      const rows = new Map<string, Place>();
      const edge = roots[0]?.getBoundingClientRect();
      if (edge !== undefined)
        for (const row of roots[0]?.querySelectorAll<HTMLElement>(".tl-item") ?? []) {
          const box = row.getBoundingClientRect();
          if (box.bottom <= edge.top || box.top >= edge.bottom) continue;
          rows.set(row.dataset.key ?? "", {
            top: box.top - edge.top,
            height: box.height,
            kind: row.dataset.kind ?? "",
            words: (row.textContent ?? "").replace(/\s+/g, " ").slice(0, 24),
          });
        }
      const at = Math.round(performance.now() - start);
      return { at, transcripts: roots.length, view: edge?.height ?? 0, rows };
    };
    let said = "";
    const film = (window as unknown as FilmingWindow).filmFrames(read, (look, last) => {
      const now = look.rows;
      const before = last?.rows ?? new Map<string, Place>();
      const why: string[] = [];
      if (look.transcripts > 1) why.push(`${look.transcripts} transcripts`);
      if (look.transcripts === 0) why.push("no transcript");
      else {
        const placed = [...now.values()].sort((a, b) => a.top - b.top);
        placed.forEach((row, index) => {
          const above = placed[index - 1];
          const gap = above === undefined ? 0 : row.top - above.top - above.height;
          if (Math.abs(gap) >= 1.5) why.push(`gap ${Math.round(gap)} over ${row.kind}`);
        });
        const [first, bottom] = [placed[0], placed.at(-1)];
        if (first === undefined || bottom === undefined) why.push("no rows");
        else {
          if (first.top > 60) why.push(`blank ${Math.round(first.top)} on top`);
          const under = look.view - bottom.top - bottom.height;
          if (under > 60) why.push(`blank ${Math.round(under)} below`);
        }
        const moved = [...now].flatMap(([key, row]) => {
          const was = before.get(key);
          return was === undefined ? [] : [Math.round(row.top - was.top)];
        });
        const by = moved[0] ?? 0;
        if (Math.abs(by) >= 2) why.push(`moved ${by}`);
        if (moved.some((one) => Math.abs(one - by) >= 2)) why.push("rows moved apart");
        const grown = [...now].filter(([key, row]) => {
          const was = before.get(key);
          return was !== undefined && Math.abs(was.height - row.height) >= 2;
        });
        if (grown.length > 0)
          why.push(
            `grew: ${grown.map(([key, row]) => `${row.kind} ${Math.round(before.get(key)?.height ?? 0)}→${Math.round(row.height)}`).join(", ")}`,
          );
        const shown = `${now.size} rows from "${first?.words ?? ""}" to "${bottom?.words ?? ""}"`;
        if (shown !== said) why.push(shown);
        said = shown;
      }
      if (why.length > 0) film.changes.push({ at: look.at, by: 0, why });
    });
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
        const told = ({ at, by, why }: Change): string => `${at} ms: ${by} px | ${why.join(" ; ")}`;
        const down = changes.filter((change) => change.by >= 2);
        console.log(
          `STILL ${engine} total: ${changes.filter((change) => change.by <= -1).length} up, ${down.length} down, ${down.reduce((sum, change) => sum + change.by, 0)} px down`,
        );
        expect(down.map(told), "lines that went down").toEqual([]);
        expect(
          changes.filter(({ why }) => why.some((one) => one.startsWith("gap"))).map(told),
          "rows apart from one another, or over one another",
        ).toEqual([]);
        expect(realApp.problems).toEqual([]);
      },
    );
  });

  realTest.describe(`new UI: a reader who leaves a working chat's end (${engine})`, () => {
    realTest(
      "what a reader who scrolled up reads stays where it is while omp adds rows, and a scroll goes as far as it asks",
      async ({ realApp }, testInfo) => {
        testInfo.setTimeout(240_000);
        // Each step of the loop a row of its own: many rows come in while the reader scrolls.
        const page = await realApp.open({
          path: "/",
          beforeLoad: (opened) =>
            opened.addInitScript(() => localStorage.setItem("omp-app.ui.group-tools", "off")),
        });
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
        await box.fill("Please run the long_loop job.");
        await box.press("Enter");
        await expect(page.getByText(/loop-3/).first()).toBeVisible({ timeout: 90_000 });
        await transcript.hover();
        // Where one paragraph stands in every frame from here on.
        await page.evaluate(() => {
          const root = document.querySelector<HTMLElement>("section[aria-label='Transcript']");
          const row = [...(root?.querySelectorAll<HTMLElement>(".tl-item") ?? [])].find((one) =>
            /Paragraph 1 of a long reply/.test(one.textContent ?? ""),
          );
          if (root === null || row === undefined) throw new Error("no reply to watch");
          const places: number[] = [];
          (window as unknown as { places: number[] }).places = places;
          const key = row.dataset.key;
          const frame = (): void => {
            const now = root.querySelector<HTMLElement>(`[data-key="${key}"]`);
            if (now !== null)
              places.push(
                Math.round(now.getBoundingClientRect().top - root.getBoundingClientRect().top),
              );
            requestAnimationFrame(frame);
          };
          requestAnimationFrame(frame);
        });
        const places = (): Promise<number[]> =>
          page.evaluate(() => (window as unknown as { places: number[] }).places.splice(0));
        // A little up from the end: rows come and go under what they see, and the end draws nearer and away again.
        await page.mouse.wheel(0, -40);
        await page.waitForTimeout(500);
        await places();
        await page.waitForTimeout(4_000);
        const near = await places();
        for (let step = 0; step < 8; step += 1) {
          await page.mouse.wheel(0, -60);
          await page.waitForTimeout(50);
        }
        await page.waitForTimeout(900);
        const during = await places();
        await page.waitForTimeout(2_500);
        const after = await places();
        // Down on the screen all the way, by what the wheel asked in all.
        const back = during.flatMap((top, at) => {
          const before = during[at - 1];
          return before !== undefined && top < before - 1 ? [`${before}→${top}`] : [];
        });
        const went = (during.at(-1) ?? 0) - (during[0] ?? 0);
        console.log(
          `STILL ${engine} leaving: near ${[...new Set(near)].join(" ")}, went ${went} of 480, back ${back.join(" ")}, then ${[...new Set(after)].join(" ")}${Math.abs(went - 480) > 4 ? ` | ${during.join(" ")}` : ""}`,
        );
        expect(Math.max(...near) - Math.min(...near), "a little above the end").toBeLessThan(2);
        expect(back, "against the wheel").toEqual([]);
        expect(Math.abs(went - 480), `went ${went} px of 480: ${during.join(" ")}`).toBeLessThan(5);
        expect(Math.max(...after) - Math.min(...after), "at rest").toBeLessThan(2);
        expect(realApp.problems).toEqual([]);
      },
    );
  });

  realTest.describe(`new UI: a chat as a person opens it (${engine})`, () => {
    realTest.use({ seedEntries: { entries: WORKED } });

    realTest(
      "an opened chat stands still from the first frame that shows it",
      async ({ realApp }, testInfo) => {
        testInfo.setTimeout(240_000);
        const page = await realApp.open({ path: "/" });
        await page.setViewportSize({ width: 1745, height: 1028 });
        const chats = page.getByRole("navigation", { name: "Chats" });
        const transcript = page.getByRole("region", { name: "Transcript" });
        const saved = chats.getByRole("button", { name: /^worked question 1/ });
        await expect(saved).toBeVisible({ timeout: 60_000 });
        // A second chat, to go to and fro.
        await startNewChat(page);
        const box = page.getByRole("textbox", { name: "Message" });
        await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await box.fill("long_reply_probe");
        await box.press("Enter");
        await expect(transcript.getByText("Paragraph 40 of a long reply.")).toBeVisible({
          timeout: 60_000,
        });
        await page.waitForTimeout(2_000);
        const other = chats.getByRole("button", { name: /^long_reply_probe/ });
        const restless: string[] = [];
        const told = async (name: string): Promise<void> => {
          for (const { at, why } of await stopFilm(page)) {
            const line = `${name} ${at} | ${why.join(" ; ")}`;
            console.log(`STILL ${engine} ${line}`);
            if (/moved|gap|blank|grew|transcripts/.test(line)) restless.push(line);
          }
        };
        for (const [name, button, words] of [
          ["first", saved, "worked answer 90:"],
          ["other", other, "Paragraph 40 of a long reply."],
          ["again", saved, "worked answer 90:"],
          ["other again", other, "Paragraph 40 of a long reply."],
        ] as const) {
          await filmOpening(page);
          await button.click();
          await expect(transcript.getByText(words)).toBeInViewport({ timeout: 60_000 });
          await page.waitForTimeout(2_500);
          await told(name);
        }
        // Left further up, a chat opens where its reader was.
        await saved.click();
        await expect(transcript.getByText("worked answer 90:")).toBeInViewport({ timeout: 60_000 });
        await transcript.hover();
        for (let step = 0; step < 20; step += 1) {
          await page.mouse.wheel(0, -400);
          await page.waitForTimeout(30);
        }
        await page.waitForTimeout(1_000);
        await other.click();
        await expect(transcript.getByText("Paragraph 40 of a long reply.")).toBeInViewport({
          timeout: 60_000,
        });
        await page.waitForTimeout(1_000);
        await filmOpening(page);
        await saved.click();
        await page.waitForTimeout(3_500);
        await told("where it was left");
        expect(restless, "frames in which an opened chat did not stand still").toEqual([]);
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
          seen.push(...wrong.map((frame) => `${name}, ${frame.at} ms: ${frame.wrong.join(", ")}`));
        }
        expect(seen, "frames that showed the text wrong").toEqual([]);
        expect(realApp.problems).toEqual([]);
      },
    );
  });
}
