import type { Page } from "@playwright/test";
import { expect, realTest } from "./real-omp";

/** A saved chat of about `bytes` of question and answer turns; its last answer starts with the returned marker. */
function longChat(bytes: number): {
  readonly entries: Record<string, unknown>[];
  readonly marker: string;
} {
  const answer = "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(18);
  const base = Date.UTC(2026, 9, 20);
  const entries: Record<string, unknown>[] = [];
  let size = 0;
  let turn = 0;
  while (size < bytes) {
    turn += 1;
    const at = (offset: number) => new Date(base + turn * 2000 + offset).toISOString();
    const question = {
      type: "message",
      timestamp: at(0),
      message: { role: "user", content: `scroll question ${turn}`, timestamp: base + turn * 2000 },
    };
    const reply = {
      type: "message",
      timestamp: at(1000),
      message: {
        role: "assistant",
        content: [{ type: "text", text: `scroll answer ${turn}: ${answer}` }],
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
        stopReason: "stop",
        timestamp: base + turn * 2000 + 1000,
      },
    };
    entries.push(question, reply);
    size += JSON.stringify(question).length + JSON.stringify(reply).length;
  }
  return { entries, marker: `scroll answer ${turn}:` };
}

const CHAT = longChat(5_000_000);

/** The first row on screen: its first words and its distance from the transcript's top edge. */
function topRow(page: Page): Promise<{ readonly text: string; readonly top: number } | null> {
  return page.evaluate(() => {
    const root = document.querySelector("section[aria-label='Transcript']");
    if (root === null) return null;
    const frame = root.getBoundingClientRect();
    const first = [...root.querySelectorAll<HTMLElement>(".tl-item")]
      .map((element) => ({ element, rect: element.getBoundingClientRect() }))
      .filter(({ rect }) => rect.bottom > frame.top + 4 && rect.top < frame.bottom)
      .sort((a, b) => a.rect.top - b.rect.top)[0];
    return first === undefined
      ? null
      : {
          text: first.element.innerText.replace(/\s+/g, " ").slice(0, 60),
          top: first.rect.top - frame.top,
        };
  });
}

/** How far the transcript is from its end, in pixels. */
function fromEnd(page: Page): Promise<number> {
  return page.evaluate(() => {
    const root = document.querySelector<HTMLElement>("section[aria-label='Transcript']");
    return root === null ? -1 : Math.round(root.scrollHeight - root.scrollTop - root.clientHeight);
  });
}

/** The transcript's scroll position, in pixels. */
function scrollTop(page: Page): Promise<number> {
  return page.evaluate(
    () => document.querySelector<HTMLElement>("section[aria-label='Transcript']")?.scrollTop ?? -1,
  );
}

/**
 * Waits until a wheel step's animation has ended: once the transcript has moved, its position the same over 4
 * animation frames in a row. Headless WebKit now and then stops drawing frames for over half a second in the middle of
 * a step, the page's timers running on, and the animation finishes once frames come back; a fixed wait read such a
 * step half done. A step that never moves (no room above) is read after 1 s; 3 s at most, frames or not.
 */
function settled(page: Page): Promise<void> {
  return page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const root = document.querySelector<HTMLElement>("section[aria-label='Transcript']");
        if (root === null) {
          resolve();
          return;
        }
        const start = performance.now();
        setTimeout(resolve, 3000);
        const from = root.scrollTop;
        let last = from;
        let still = 0;
        let moved = false;
        const frame = (): void => {
          const top = root.scrollTop;
          if (top !== from) moved = true;
          still = top === last ? still + 1 : 0;
          last = top;
          if ((moved && still >= 4) || (!moved && performance.now() - start >= 1000)) resolve();
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
  );
}

/**
 * Takes the transcript to the top of what is loaded as a reader dragging the scroll bar there does: the reader's own
 * input first (a wheel step up, which leaves the end, so the transcript no longer follows the latest output), then the
 * position. A position written with no input before it is not the reader's: the transcript, following the latest
 * output, takes it back to the end within 100 ms, so a check after such a write ran at the chat's end, and the older
 * entries were asked only when a render at the top came first.
 */
async function readerToTop(page: Page): Promise<void> {
  await page.getByRole("region", { name: "Transcript" }).hover();
  await page.mouse.wheel(0, -300);
  await settled(page);
  await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>("section[aria-label='Transcript']");
    if (root !== null) root.scrollTop = 0;
  });
}

/**
 * Where the row whose text starts with `text` is, from the transcript's top edge, and its place in the list (it grows
 * when older entries load above); null when the row is not drawn.
 */
function rowPlace(
  page: Page,
  text: string,
): Promise<{ readonly top: number; readonly index: number } | null> {
  return page.evaluate((wanted) => {
    const root = document.querySelector("section[aria-label='Transcript']");
    if (root === null) return null;
    const match = [...root.querySelectorAll<HTMLElement>(".tl-item")].find((element) =>
      element.innerText.replace(/\s+/g, " ").startsWith(wanted),
    );
    return match === undefined
      ? null
      : {
          top: match.getBoundingClientRect().top - root.getBoundingClientRect().top,
          index: Number(match.dataset.index),
        };
  }, text);
}

/**
 * The drawn rows whose slot (where the next row starts, less where they start) is not their own height: rows drawn over
 * the next one or apart from it. Each as its first words, its slot and its height.
 */
function slotsOffHeights(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const rows = [
      ...document.querySelectorAll<HTMLElement>("section[aria-label='Transcript'] .tl-item"),
    ]
      .map((element) => ({
        element,
        start: Number(
          /translateY\((-?[\d.]+)px\)/.exec(element.style.transform)?.[1] ?? Number.NaN,
        ),
        height: element.getBoundingClientRect().height,
      }))
      .sort((a, b) => a.start - b.start);
    const off: string[] = [];
    for (let index = 0; index + 1 < rows.length; index += 1) {
      const row = rows[index];
      const next = rows[index + 1];
      if (row === undefined || next === undefined) continue;
      const slot = next.start - row.start;
      if (Math.abs(slot - row.height) > 1)
        off.push(
          `${row.element.innerText.replace(/\s+/g, " ").slice(0, 40)}: slot ${Math.round(slot)}, height ${Math.round(row.height)}`,
        );
    }
    return off;
  });
}

/**
 * The transcript's scrolling in one engine (`browserName` is chosen at the top of the file that calls this): a live
 * chat shows its end, each wheel step up moves the line being read as far as the wheel asked while rows above are
 * measured, older entries loading above keep the line being read where it is, and a streaming reply changes only its
 * own row and stays at the bottom.
 */
export function defineScrollChecks(engine: string): void {
  realTest.describe(`new UI transcript scrolling, ${engine}`, () => {
    realTest.setTimeout(240_000);
    realTest.use({ seedEntries: { entries: CHAT.entries } });

    async function openLongChat(page: Page): Promise<void> {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page
        .getByRole("navigation", { name: "Chats" })
        .getByRole("button", { name: /^scroll question 1/ })
        .click();
      await expect(
        page.getByRole("region", { name: "Transcript" }).getByText(CHAT.marker),
      ).toBeInViewport({
        timeout: 90_000,
      });
      await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute(
        "data-live",
        "true",
        {
          timeout: 120_000,
        },
      );
    }

    realTest(
      "a live chat shows its end, and each wheel step up moves the line being read as far as it asks, also while older entries load above",
      async ({ realApp }, testInfo) => {
        testInfo.setTimeout(360_000);
        const page = await realApp.open({ path: "/" });
        await openLongChat(page);
        // The box and the working row grow as the chat goes live; the end stays in view.
        await expect.poll(() => fromEnd(page), { timeout: 5_000 }).toBeLessThanOrEqual(2);
        await page.getByRole("region", { name: "Transcript" }).hover();
        const short: string[] = [];
        /** One wheel step up, checked; true when older entries loaded above the line read during it. */
        const step = async (label: string): Promise<boolean> => {
          const before = await topRow(page);
          const was = before === null ? null : await rowPlace(page, before.text);
          // The room above when the step starts: older entries that load above during it add room, not movement.
          const room = await scrollTop(page);
          await page.mouse.wheel(0, -300);
          // WebKit animates a wheel step: read it once it has ended.
          await settled(page);
          const now = before === null ? null : await rowPlace(page, before.text);
          const moved = now === null || was === null ? null : Math.round(now.top - was.top);
          // A step moves as far as it asks; near the very top, at least as far as there was room.
          if (moved === null ? room > 0 : moved > 304 || moved < Math.min(300, room) - 4)
            short.push(`${label}: ${moved} px`);
          // Older entries put in above during the step push the position on by their height while the line read stays
          // put: it ends past where the step alone took it, by a window of rows (in 8 logged runs, 1,500 to 205,000 px;
          // a row measured afresh corrects by far less). A row's index says less: the list draws a window of rows around
          // the screen, and three of those loads moved no index.
          const pushed = moved !== null && (await scrollTop(page)) - (room - moved) > 500;
          return pushed || (now !== null && was !== null && now.index > was.index);
        };
        for (let n = 1; n <= 15; n += 1) await step(`from the end, step ${n}`);
        // Near the top of what is loaded, so that the next older entries load above in the middle of the steps.
        await page.evaluate(() => {
          const root = document.querySelector<HTMLElement>("section[aria-label='Transcript']");
          if (root !== null) root.scrollTop = 6000;
        });
        await page.waitForTimeout(1500);
        let loadedAt: number | null = null;
        for (let n = 1; n <= 60 && (loadedAt === null || n <= loadedAt + 5); n += 1) {
          if ((await step(`near the top, step ${n}`)) && loadedAt === null) loadedAt = n;
        }
        expect(loadedAt, "older entries loaded above during the steps").not.toBeNull();
        expect(short).toEqual([]);
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "a message sent from further up leads to the chat's end, with its reply, after an Edit there too",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await openLongChat(page);
        const transcript = page.getByRole("region", { name: "Transcript" });
        const box = page.getByRole("textbox", { name: "Message" });
        const readsAbove = async (): Promise<void> => {
          await transcript.hover();
          for (let n = 0; n < 6; n += 1) {
            await page.mouse.wheel(0, -400);
            await settled(page);
          }
          await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
        };
        const sends = async (text: string): Promise<void> => {
          await box.fill(text);
          await box.press("Enter");
          await expect(transcript.getByText(text, { exact: true })).toBeInViewport();
          await expect(transcript.getByText("pong", { exact: true }).last()).toBeInViewport({
            timeout: 60_000,
          });
          await expect.poll(() => fromEnd(page), { timeout: 5_000 }).toBeLessThanOrEqual(2);
        };
        await readsAbove();
        await sends("said from above");
        await transcript.getByText("said from above", { exact: true }).hover();
        await page.getByRole("button", { name: "Edit this message" }).last().click();
        await expect(box).toHaveValue("said from above");
        await readsAbove();
        await sends("said better");
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "after the chat's width changed, each wheel step up still moves the line being read as far as it asks",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await openLongChat(page);
        const transcript = page.getByRole("region", { name: "Transcript" });
        await transcript.hover();
        // The rows' heights are known from the wide window.
        for (let n = 0; n < 12; n += 1) {
          await page.mouse.wheel(0, -300);
          await settled(page);
        }
        await page.getByRole("button", { name: "Jump to latest" }).click();
        await expect.poll(() => fromEnd(page), { timeout: 5_000 }).toBeLessThanOrEqual(2);
        await page.setViewportSize({ width: 860, height: 800 });
        await expect.poll(() => fromEnd(page), { timeout: 5_000 }).toBeLessThanOrEqual(2);
        await page.waitForTimeout(500);
        await transcript.hover();
        const off: string[] = [];
        for (let n = 1; n <= 10; n += 1) {
          const before = await topRow(page);
          await page.mouse.wheel(0, -300);
          await settled(page);
          const now = before === null ? null : await rowPlace(page, before.text);
          const moved = now === null || before === null ? null : Math.round(now.top - before.top);
          if (moved === null || Math.abs(moved - 300) > 4) off.push(`step ${n}: ${moved} px`);
        }
        expect(off).toEqual([]);
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "the page loaded again shows the place the reader was at, also one above the newest messages it has kept",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await openLongChat(page);
        // The place is looked for during 2.5 s (`PLACE_WITHIN_MS`), which a busy machine may not make: then it is left
        // and looked for again.
        for (let attempt = 1; ; attempt += 1) {
          // Into the older windows, which a page loaded again does not have at first.
          for (let n = 0; n < 2; n += 1) {
            await readerToTop(page);
            await page.waitForTimeout(1_500);
          }
          await page.getByRole("region", { name: "Transcript" }).hover();
          await page.mouse.wheel(0, 600);
          await settled(page);
          await page.waitForTimeout(500);
          const left = await topRow(page);
          expect(left).not.toBeNull();
          await page.reload();
          const back = expect.poll(async () => (await topRow(page))?.text, { timeout: 20_000 });
          if (attempt < 3) {
            const found = await back.toBe(left?.text).then(
              () => true,
              () => false,
            );
            if (!found) continue;
          } else await back.toBe(left?.text);
          await page.waitForTimeout(1_500);
          const now = await topRow(page);
          expect(now?.text).toBe(left?.text);
          expect(Math.abs((now?.top ?? 0) - (left?.top ?? 0))).toBeLessThanOrEqual(2);
          break;
        }
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "on a phone, going back to a chat left scrolled up shows the place the reader left; one left at its end shows its end",
      async ({ realApp, browser }) => {
        const context = await browser.newContext({
          viewport: { width: 390, height: 844 },
          hasTouch: true,
        });
        const page = await realApp.open({ path: "/", context });
        const list = page.getByRole("navigation", { name: "Chats" });
        const transcript = page.getByRole("region", { name: "Transcript" });
        const openChat = async (): Promise<void> => {
          if (!(await list.isVisible()))
            await page.getByRole("button", { name: "Chats", exact: true }).tap();
          await list.getByRole("button", { name: /^scroll question 1/ }).tap();
          await expect(transcript.locator(".tl-item").first()).toBeVisible({ timeout: 90_000 });
        };
        await openChat();
        await expect(transcript.getByText(CHAT.marker)).toBeInViewport({ timeout: 90_000 });
        // The reader scrolls up some way and reads there.
        await transcript.hover();
        for (let n = 0; n < 6; n += 1) {
          await page.mouse.wheel(0, -400);
          await settled(page);
        }
        await page.waitForTimeout(500);
        const left = await topRow(page);
        expect(left).not.toBeNull();
        expect(await fromEnd(page)).toBeGreaterThan(1500);

        /** The chat shows the row read when it was left, as far into it, and stays there once live. */
        const atPlaceLeft = async (): Promise<void> => {
          await expect
            .poll(async () => (await topRow(page))?.text, { timeout: 10_000 })
            .toBe(left?.text);
          expect(Math.abs(((await topRow(page))?.top ?? 0) - (left?.top ?? 0))).toBeLessThanOrEqual(
            2,
          );
          await page.waitForTimeout(1_000);
          expect((await topRow(page))?.text).toBe(left?.text);
        };
        // The list in between, as the phone's Chats button shows it over the chat.
        await openChat();
        await atPlaceLeft();
        // Another chat in between: the chat's view is drawn anew.
        await page.getByRole("button", { name: "New chat", exact: true }).tap();
        await expect(transcript.getByText(CHAT.marker)).toHaveCount(0, { timeout: 10_000 });
        await openChat();
        await atPlaceLeft();

        // Left at its end, the chat opens at its end.
        await transcript.hover();
        await page.mouse.wheel(0, 300);
        await page.evaluate(() => {
          const root = document.querySelector<HTMLElement>("section[aria-label='Transcript']");
          if (root !== null) root.scrollTop = root.scrollHeight;
        });
        await expect.poll(() => fromEnd(page), { timeout: 5_000 }).toBeLessThanOrEqual(2);
        await page.waitForTimeout(500);
        await openChat();
        await expect(transcript.getByText(CHAT.marker)).toBeInViewport({ timeout: 10_000 });
        await expect.poll(() => fromEnd(page), { timeout: 5_000 }).toBeLessThanOrEqual(2);
        expect(realApp.problems).toEqual([]);
        await context.close();
      },
    );

    realTest(
      "opening a long chat reads its older entries only once its own answers are in, one window until the reader scrolls up",
      async ({ realApp }) => {
        const going = new Set<unknown>();
        /** For each older window asked for: how many calls still waited for their answer then. */
        const olderReads: number[] = [];
        const page = await realApp.open({
          path: "/",
          beforeLoad: async (opened) => {
            opened.on("websocket", (socket) => {
              socket.on("framesent", ({ payload }) => {
                const frame = JSON.parse(String(payload)) as {
                  type?: string;
                  id?: unknown;
                  method?: string;
                  args?: { before?: unknown };
                };
                if (frame.type !== "call") return;
                if (frame.method === "readEntryWindow" && frame.args?.before !== undefined)
                  olderReads.push(going.size);
                going.add(frame.id);
              });
              socket.on("framereceived", ({ payload }) => {
                const frame = JSON.parse(String(payload)) as { type?: string; id?: unknown };
                if (frame.type === "result") going.delete(frame.id);
              });
            });
          },
        });
        await openLongChat(page);
        // An open reads the newest window only: older entries cost a phone's slow link a megabyte before it was live
        // (#2768). One window is read ahead once the link has been quiet for a while, on a fast link.
        await page.waitForTimeout(5_000);
        expect(olderReads.filter((waiting) => waiting > 0)).toEqual([]);
        expect(olderReads.length).toBeLessThanOrEqual(1);
        await readerToTop(page);
        await expect.poll(() => olderReads.length, { timeout: 15_000 }).toBeGreaterThan(0);
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "older entries loading above keep the line being read where it is",
      async ({ realApp }) => {
        // The older entries are held back until the line read is taken, as over a slow link: they then land above a
        // line the reader is already reading. Without the hold a fast load lands first, and nothing is checked.
        let release = (): void => undefined;
        const released = new Promise<void>((resolve) => {
          release = resolve;
        });
        let asked = false;
        const page = await realApp.open({
          path: "/",
          beforeLoad: (opened) =>
            opened.routeWebSocket(/\/ws/, (ws) => {
              const server = ws.connectToServer();
              const held = new Set<string>();
              ws.onMessage((message) => {
                const frame = JSON.parse(String(message)) as {
                  type?: string;
                  id?: unknown;
                  method?: string;
                  args?: { before?: unknown };
                };
                if (
                  frame.type === "call" &&
                  frame.method === "readEntryWindow" &&
                  frame.args?.before !== undefined
                ) {
                  held.add(String(frame.id));
                  asked = true;
                }
                server.send(message);
              });
              server.onMessage((message) => {
                const frame = JSON.parse(String(message)) as { type?: string; id?: unknown };
                if (frame.type === "result" && held.delete(String(frame.id))) {
                  void released.then(() => ws.send(message));
                  return;
                }
                ws.send(message);
              });
            }),
        });
        await openLongChat(page);
        await readerToTop(page);
        // At the top of what is loaded, the page asks for the next older entries.
        await expect.poll(() => asked, { timeout: 30_000 }).toBe(true);
        await page.waitForTimeout(300);
        const before = await topRow(page);
        expect(before).not.toBeNull();
        const text = before?.text ?? "";
        const was = await rowPlace(page, text);
        release();
        // They land above it: the line read is further down the list.
        await expect
          .poll(async () => (await rowPlace(page, text))?.index ?? -1, { timeout: 60_000 })
          .toBeGreaterThan(was?.index ?? 0);
        // Rows that land are measured over the next frames; the line read must not move meanwhile.
        await page.waitForTimeout(2000);
        const now = await rowPlace(page, text);
        expect(now).not.toBeNull();
        expect(Math.abs((now?.top ?? 0) - (before?.top ?? 0))).toBeLessThanOrEqual(2);
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "a streaming reply changes only its own row and stays at the bottom",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await openLongChat(page);
        const box = page.getByRole("textbox", { name: "Message" });
        await box.fill("stream_steady");
        await box.press("Enter");
        await expect(page.getByText(/Steady line 3:/)).toBeVisible({ timeout: 60_000 });
        const changes = await page.evaluate(async () => {
          const list = document.querySelector(".tl-item")?.parentElement ?? null;
          const root = document.querySelector<HTMLElement>("section[aria-label='Transcript']");
          if (list === null || root === null) return null;
          let outside = 0;
          const observer = new MutationObserver((records) => {
            const last = Math.max(
              ...[...list.querySelectorAll<HTMLElement>(".tl-item")].map((element) =>
                Number(element.dataset.index),
              ),
            );
            for (const record of records) {
              const node =
                record.target instanceof Element ? record.target : record.target.parentElement;
              const item = node?.closest<HTMLElement>(".tl-item");
              if (item !== null && item !== undefined && Number(item.dataset.index) !== last)
                outside += 1;
            }
          });
          observer.observe(list, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
          await new Promise((resolve) => setTimeout(resolve, 3000));
          observer.disconnect();
          return { outside, fromBottom: root.scrollHeight - root.scrollTop - root.clientHeight };
        });
        expect(changes?.outside).toBe(0);
        expect(changes?.fromBottom ?? 99).toBeLessThanOrEqual(2);
        await box.press("Escape");
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "a reader who follows never sees Jump to latest while a reply comes in and a question opens (#2821)",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await openLongChat(page);
        // Each time the button is put in the page, also for a single frame.
        await page.evaluate(() => {
          const counted = window as unknown as { jumpShown: number };
          counted.jumpShown = 0;
          let shown = false;
          new MutationObserver(() => {
            const now = document.querySelector("button[aria-label='Jump to latest']") !== null;
            if (now && !shown) counted.jumpShown += 1;
            shown = now;
          }).observe(document.body, { childList: true, subtree: true });
        });
        const box = page.getByRole("textbox", { name: "Message" });
        await box.fill("ask_user");
        await box.press("Enter");
        await expect(
          page.getByRole("dialog", { name: "The chat's questions", exact: true }),
        ).toBeVisible({
          timeout: 60_000,
        });
        await page.waitForTimeout(1_000);
        expect(
          await page.evaluate(() => (window as unknown as { jumpShown: number }).jumpShown),
        ).toBe(0);
        // A reader who scrolls up is offered it.
        await page.getByRole("region", { name: "Transcript" }).hover();
        await page.mouse.wheel(0, -600);
        await expect(page.getByRole("button", { name: "Jump to latest" })).toBeVisible();
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "a reply right after a long one starts at its own height, and its saved entry keeps it: the list never jumps by a reply",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await openLongChat(page);
        const transcript = page.getByRole("region", { name: "Transcript" });
        const box = page.getByRole("textbox", { name: "Message" });
        await box.fill("stream_steady");
        await box.press("Enter");
        await expect(transcript).toContainText("Steady line 239:", { timeout: 150_000 });
        // Every frame from here: where the next message is on the screen, once it shows. At the chat's end it moves up
        // as the reply grows below it; a frame drawn at the long reply's height threw it thousands of pixels and back.
        await page.evaluate(() => {
          const tops: (number | null)[] = [];
          (window as unknown as { tops: (number | null)[] }).tops = tops;
          const tick = (): void => {
            const row = [
              ...document.querySelectorAll<HTMLElement>(
                "section[aria-label='Transcript'] [data-index]",
              ),
            ].find((element) => element.textContent?.includes("stream_code after the long one"));
            tops.push(row === undefined ? null : row.getBoundingClientRect().top);
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        await box.fill("stream_code after the long one");
        await box.press("Enter");
        await expect(transcript).toContainText("export const answer = sum([1, 2, 3]);", {
          timeout: 60_000,
        });
        await page.waitForTimeout(1_500);
        const tops = await page.evaluate(
          () => (window as unknown as { tops: (number | null)[] }).tops,
        );
        const moves = tops.flatMap((top, index) => {
          const before = tops[index - 1];
          return top === null || before === null || before === undefined ? [] : [top - before];
        });
        expect(moves.length).toBeGreaterThan(10);
        // The reply is about 280 px in all: no single frame moves the message by more than that.
        expect(Math.max(...moves.map(Math.abs))).toBeLessThan(300);
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "rows added while the reader is up sit right under each other once Jump to latest reaches them (#2839)",
      async ({ realApp }, testInfo) => {
        testInfo.setTimeout(360_000);
        // Rows added one by one: each loop step its own card (Settings → App → Look → Group tool calls, off).
        const page = await realApp.open({
          path: "/",
          beforeLoad: (opened) =>
            opened.addInitScript(() => localStorage.setItem("omp-app.ui.group-tools", "off")),
        });
        await openLongChat(page);
        const box = page.getByRole("textbox", { name: "Message" });
        await box.fill("Please run the long_loop job.");
        await box.press("Enter");
        await expect(page.getByText(/loop-3/).first()).toBeVisible({ timeout: 90_000 });
        // The reader goes up while the loop adds its sixty steps below, unseen.
        await page.getByRole("region", { name: "Transcript" }).hover();
        for (let step = 0; step < 6; step += 1) {
          await page.mouse.wheel(0, -3000);
          await settled(page);
        }
        // The last row is not drawn while the reader is up: the turn has ended when Stop is gone.
        await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, {
          timeout: 180_000,
        });
        await page.getByRole("button", { name: "Jump to latest" }).click();
        await expect(page.getByText("loop finished")).toBeInViewport({ timeout: 30_000 });
        await settled(page);
        // A smooth jump left the rows it drew on the way at the 72 px estimate: 49 px steps drawn 23 px apart, and a
        // taller row drawn under the next one.
        expect(await slotsOffHeights(page)).toEqual([]);
        expect(realApp.problems).toEqual([]);
      },
    );
  });
}
