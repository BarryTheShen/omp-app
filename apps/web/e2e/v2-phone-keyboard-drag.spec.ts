import type { Browser, BrowserContext, Page } from "@playwright/test";
import { expect, realTest } from "./real-omp";

/**
 * With the keyboard up on an iPhone, a drag past the end of the chat panned the whole page, and the app pulled it back
 * at every step of the pan and its momentum: it shook for about two seconds. Now a drag no box can take along its
 * direction is stopped while the keyboard is up, and no box hands a drag on to the page at its end. The keyboard is
 * played by a stand-in visual viewport, set before the app loads.
 */
realTest.describe("new UI on a phone, drags with the keyboard up", () => {
  realTest.setTimeout(240_000);

  /** Puts the stand-in keyboard up (the visible height) or down (`null`). */
  const keyboard = (page: Page, height: number | null) =>
    page.evaluate(
      (height) => (window as unknown as { keyboard: (h: number | null) => void }).keyboard(height),
      height,
    );

  /** A one-finger drag by (dx, dy) starting on the first element `selector` names: whether the page stopped it. */
  const drag = (page: Page, selector: string, dx: number, dy: number) =>
    page.evaluate(
      ({ selector, dx, dy }) => {
        const target = document.querySelector(selector);
        if (target === null) throw new Error(`no ${selector}`);
        const rect = target.getBoundingClientRect();
        const x = rect.left + Math.min(20, rect.width / 2);
        const y = rect.top + Math.min(20, rect.height / 2);
        const touch = (cx: number, cy: number) =>
          new Touch({ identifier: 1, target, clientX: cx, clientY: cy });
        const fire = (type: string, touches: Touch[], changed: Touch[]) => {
          const event = new TouchEvent(type, {
            touches,
            targetTouches: touches,
            changedTouches: changed,
            bubbles: true,
            cancelable: true,
          });
          target.dispatchEvent(event);
          return event.defaultPrevented;
        };
        fire("touchstart", [touch(x, y)], [touch(x, y)]);
        const stopped = fire("touchmove", [touch(x + dx, y + dy)], [touch(x + dx, y + dy)]);
        fire("touchend", [], [touch(x + dx, y + dy)]);
        return stopped;
      },
      { selector, dx, dy },
    );

  /** A phone's page whose keyboard is played by a stand-in visual viewport (`keyboard`), set before the app loads. */
  const phoneWithKeyboard = async (browser: Browser): Promise<BrowserContext> => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    await context.addInitScript(() => {
      const listeners = new Map<string, Set<EventListener>>();
      const real = window.visualViewport;
      const stand = {
        height: window.innerHeight,
        width: window.innerWidth,
        scale: 1,
        offsetTop: 0,
        offsetLeft: 0,
        pageTop: 0,
        pageLeft: 0,
        addEventListener: (type: string, listener: EventListener) => {
          const set = listeners.get(type) ?? new Set();
          set.add(listener);
          listeners.set(type, set);
        },
        removeEventListener: (type: string, listener: EventListener) =>
          listeners.get(type)?.delete(listener),
      };
      Object.defineProperty(window, "visualViewport", { value: stand, configurable: true });
      Object.assign(window, {
        keyboard: (height: number | null) => {
          stand.height = height ?? real?.height ?? window.innerHeight;
          for (const listener of listeners.get("resize") ?? []) listener(new Event("resize"));
        },
      });
    });
    return context;
  };

  realTest(
    "with the keyboard up a drag no box can take is stopped; the chat and the box's own drags go on",
    async ({ realApp, browser }) => {
      const context = await phoneWithKeyboard(browser);
      const page = await realApp.open({ path: "/", context });
      const box = page.getByRole("textbox", { name: "Message" });
      await expect(box).toHaveAttribute("placeholder", /^(Fake Model|Message omp)/, {
        timeout: 120_000,
      });
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
      await box.fill("long_reply_probe");
      await page.getByRole("button", { name: "Send" }).tap();
      await expect(page.getByText("Paragraph 40 of a long reply.")).toBeVisible({
        timeout: 60_000,
      });

      await box.tap();
      await keyboard(page, 478);
      await expect
        .poll(() => page.locator("#root").evaluate((root) => innerHeight > root.clientHeight + 100))
        .toBe(true);
      const topBar = '[data-tour="phone-top-bar"]';
      const chat = 'section[aria-label="Transcript"] .tl-item p';
      const quickKey = '[data-tour="quick-prompts-key"]';
      // The chat scrolls, and at its end it hands nothing on to the page.
      expect(await drag(page, chat, 0, -60)).toBe(false);
      expect(await drag(page, chat, 0, 60)).toBe(false);
      expect(
        await page
          .locator('section[aria-label="Transcript"]')
          .evaluate((section) => getComputedStyle(section).overscrollBehaviorY),
      ).toBe("contain");
      // Nothing scrolls on ⚡ beside Send: a drag on it either way would pan the page.
      expect(await drag(page, quickKey, -80, 3)).toBe(true);
      expect(await drag(page, quickKey, 2, -50)).toBe(true);
      // Nothing scrolls in the top bar: a drag there would pan the page.
      expect(await drag(page, topBar, 0, -50)).toBe(true);
      // iOS moves the caret and the selection with a finger on the focused box.
      await expect(box).toBeFocused();
      expect(await drag(page, 'textarea[aria-label="Message"]', 30, 0)).toBe(false);

      // The keyboard down: nothing is stopped.
      await keyboard(page, null);
      expect(await drag(page, topBar, 0, -50)).toBe(false);
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );

  realTest(
    "a question's own answer, typed in as the keyboard comes up, is shown above the keyboard though its card shrinks after (#153)",
    async ({ realApp, browser }) => {
      const context = await phoneWithKeyboard(browser);
      const page = await realApp.open({ path: "/", context });
      const box = page.getByRole("textbox", { name: "Message" });
      await expect(box).toHaveAttribute("placeholder", /^(Fake Model|Message omp)/, {
        timeout: 120_000,
      });
      await box.fill("checkbox_ask_two");
      await page.getByRole("button", { name: "Send" }).tap();
      const questions = page.getByRole("dialog", { name: "Questions from omp" });
      await expect(questions).toBeVisible({ timeout: 60_000 });
      // The second question's Other…, low in the card: its box is near the bottom of the screen.
      await questions.getByRole("checkbox", { name: "Other…" }).last().tap();
      const own = questions.getByRole("textbox", { name: /^Your own answer: Which tools/ });
      await own.tap();
      await keyboard(page, 553);
      // The whole box above the keyboard (the visible height), and within its card's scroll area.
      await expect
        .poll(() => own.evaluate((field) => Math.round(field.getBoundingClientRect().bottom)), {
          timeout: 3_000,
        })
        .toBeLessThanOrEqual(553);
      const inArea = await own.evaluate((field) => {
        let area = field.parentElement;
        while (area !== null && !/(auto|scroll)/.test(getComputedStyle(area).overflowY))
          area = area.parentElement;
        const box = field.getBoundingClientRect();
        const view = area?.getBoundingClientRect();
        return view === undefined || (box.top >= view.top - 1 && box.bottom <= view.bottom + 1);
      });
      expect(inArea).toBe(true);
      await expect(own).toBeFocused();
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );

  realTest(
    "a Workbench question's answer, typed in as the keyboard comes up, is shown above the keyboard and the reply box (#153)",
    async ({ realApp, browser }) => {
      const context = await phoneWithKeyboard(browser);
      const page = await realApp.open({ path: "/", context });
      const box = page.getByRole("textbox", { name: "Message" });
      await expect(box).toHaveAttribute("placeholder", /^(Fake Model|Message omp)/, {
        timeout: 120_000,
      });
      const said = page.getByRole("region", { name: "Transcript" });
      const run = async (text: string, answer: RegExp): Promise<string> => {
        const before = await said.getByText(answer).count();
        await box.fill(text);
        await page.getByRole("button", { name: "Send" }).tap();
        await expect(said.getByText(answer)).toHaveCount(before + 1, { timeout: 90_000 });
        return (await said.getByText(answer).last().textContent()) ?? "";
      };
      const opened = await run(
        'call_tool thread_open {"title":"Keyboard check","kind":"question","text":"Which limit?"}',
        /tool said: Opened thread [a-z0-9]+/,
      );
      const id = /Opened thread ([a-z0-9]+)/.exec(opened)?.[1] ?? "";
      for (let n = 1; n <= 3; n++)
        await run(
          `call_tool thread_update ${JSON.stringify({ id, text: `Update ${n}: ${"a sentence long enough to wrap on a phone. ".repeat(4)}` })}`,
          /tool said: Posted/,
        );
      await run(
        `call_tool thread_ask ${JSON.stringify({ id, questions: [{ id: "limit", header: "Limit", question: "30 s or 10 s?" }] })}`,
        /tool said: Asked in thread/,
      );
      await page.getByRole("button", { name: "Details" }).tap();
      const details = page.getByRole("region", { name: "Chat details" });
      await details.getByRole("tab", { name: /^Workbench/ }).tap();
      await details.getByRole("button", { name: /^Keyboard check/ }).tap();
      // A question with no choices is answered in its own words.
      const own = details.getByRole("textbox", { name: "Your answer" });
      await own.tap();
      await keyboard(page, 553);
      await expect
        .poll(() => own.evaluate((field) => Math.round(field.getBoundingClientRect().bottom)), {
          timeout: 3_000,
        })
        .toBeLessThanOrEqual(553);
      const inArea = await own.evaluate((field) => {
        let area = field.parentElement;
        while (area !== null && !/(auto|scroll)/.test(getComputedStyle(area).overflowY))
          area = area.parentElement;
        const box = field.getBoundingClientRect();
        const view = area?.getBoundingClientRect();
        return view === undefined || (box.top >= view.top - 1 && box.bottom <= view.bottom + 1);
      });
      expect(inArea).toBe(true);
      await expect(own).toBeFocused();
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );

  realTest(
    "in the iPhone app, whose keyboard shrinks the whole page, a question's own answer is shown above it (#155)",
    async ({ realApp, browser }) => {
      const context = await phoneWithKeyboard(browser);
      const page = await realApp.open({ path: "/", context });
      const box = page.getByRole("textbox", { name: "Message" });
      await expect(box).toHaveAttribute("placeholder", /^(Fake Model|Message omp)/, {
        timeout: 120_000,
      });
      await box.fill("checkbox_ask_two");
      await page.getByRole("button", { name: "Send" }).tap();
      const questions = page.getByRole("dialog", { name: "Questions from omp" });
      await expect(questions).toBeVisible({ timeout: 60_000 });
      await questions.getByRole("checkbox", { name: "Other…" }).last().tap();
      const own = questions.getByRole("textbox", { name: /^Your own answer: Which tools/ });
      await own.tap();
      // Capacitor's `resize: "native"`: the web view itself gets shorter, so the page and the visible area are one height.
      await page.setViewportSize({ width: 390, height: 553 });
      await keyboard(page, 553);
      await expect
        .poll(() => own.evaluate((field) => Math.round(field.getBoundingClientRect().bottom)), {
          timeout: 3_000,
        })
        .toBeLessThanOrEqual(553);
      const inArea = await own.evaluate((field) => {
        let area = field.parentElement;
        while (area !== null && !/(auto|scroll)/.test(getComputedStyle(area).overflowY))
          area = area.parentElement;
        const box = field.getBoundingClientRect();
        const view = area?.getBoundingClientRect();
        return view === undefined || (box.top >= view.top - 1 && box.bottom <= view.bottom + 1);
      });
      expect(inArea).toBe(true);
      await expect(own).toBeFocused();
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );
});
