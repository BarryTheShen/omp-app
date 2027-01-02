import type { Page } from "@playwright/test";
import { toolsOf } from "./chat-tools";
import { chatRow, messageBox, transcript } from "./middle";
import { expect, realTest, waitForFiniteAnimations } from "./real-omp";

/**
 * The most the app can have to show, at every width: a paused chat with a long list of things to do, a subagent at work,
 * messages that wait and many questions, all with long names; its Workbench, one of its threads, the chat list and the
 * dashboard. What has no room there is found by the app's own look at itself (`apps/ui/src/perf/misfits.ts`).
 */
const WINDOWS = [
  [320, 568],
  [390, 844],
  [768, 1024],
  [1024, 768],
  [1280, 800],
  [1720, 980],
] as const;
const LONG =
  "Measure how long the first reply of a chat takes over a slow line, on each device and in each browser";

/** What does not fit on the page now. */
const now = (page: Page) =>
  page.evaluate(() =>
    (
      window as unknown as {
        __ompMisfits: {
          now(): { kind: string; place: string; px: number; width: number; words: string }[];
        };
      }
    ).__ompMisfits
      .now()
      .map(({ kind, place, px, words }) => `${kind}: ${place} (${px} px): ${words}`),
  );

realTest(
  "the most a chat, its Workbench and the dashboard can hold fits at every width",
  async ({ realApp, browser }) => {
    realTest.setTimeout(420_000);
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const first = await realApp.open({ context });
    const { call, opened } = await toolsOf(first);
    const items = Array.from({ length: 128 }, (_, at) => `${LONG}, round ${at + 1}`);
    await call("todo", { op: "init", items }, /Remaining items/);
    const names = ["Slow first reply", LONG, `${LONG}, and what the phone does meanwhile`];
    for (const [at, name] of names.entries()) {
      const id = await opened(name);
      const question = (n: number) => ({
        id: `q${n}`,
        header: n === 0 ? "When" : `Which of the ways, ${n}`,
        type: (["decide", "tell", "do"] as const)[n % 3],
        question: `${LONG}: ${n + 1}?`,
        context: `${LONG}.\n\n${LONG}.`,
        options: [
          { label: "Tonight", description: LONG },
          { label: "Only once every check on every device came back without a fault" },
          { label: "Never" },
        ],
      });
      const questions = Array.from({ length: 4 * at + 1 }, (_, n) => question(n));
      await call("thread_ask", { id, questions }, /Asked in thread/);
    }
    await messageBox(first).fill(`/rename ${LONG}`);
    await messageBox(first).press("Enter");
    await expect(chatRow(first, LONG)).toBeVisible({ timeout: 60_000 });
    await messageBox(first).fill("spawn_held_subagent please");
    await messageBox(first).press("Enter");
    await expect(transcript(first).getByText("LongProbe").first()).toBeVisible({ timeout: 60_000 });
    // Paused, it keeps what is written to it above its box.
    await first.keyboard.press("Control+k");
    const search = first
      .getByRole("dialog", { name: "Palette", exact: true })
      .getByRole("combobox", { name: "Search the palette" });
    await search.fill("Pause this chat");
    await search.press("Enter");
    await expect(first.locator('[data-tour="paused"]')).toBeVisible({ timeout: 30_000 });
    const waiting = first.getByRole("list", { name: "Queued messages" }).getByRole("listitem");
    for (const [at, words] of [LONG, `${LONG}, and on the phone`].entries()) {
      await messageBox(first).fill(words);
      await messageBox(first).press("Enter");
      await expect(waiting).toHaveCount(at + 1, { timeout: 15_000 });
    }
    const found: string[] = [];
    for (const [width, height] of WINDOWS) {
      const phone = width < 640;
      const page = await realApp.open({
        context,
        beforeLoad: (each) => each.setViewportSize({ width, height }),
      });
      const look = async (where: string) => {
        await waitForFiniteAnimations(page);
        for (const one of await now(page)) found.push(`${width} px, ${where}: ${one}`);
        await page.screenshot({
          path: `../../.data/screenshots/worst-${width}-${where.replace(/\W+/g, "-")}.png`,
        });
      };
      // A narrow page opens on the chat or on the list, as it was left.
      const list = async () => {
        const back = page
          .locator('[data-tour="phone-top-bar"]')
          .getByRole("button", { name: /^Chats/ });
        await expect(chatRow(page, LONG).or(back).first()).toBeVisible({ timeout: 30_000 });
        if (await back.isVisible()) await back.click();
        await expect(chatRow(page, LONG)).toBeVisible();
      };
      if (phone) await list();
      else await expect(chatRow(page, LONG)).toBeVisible({ timeout: 30_000 });
      await look("the chat list");
      await chatRow(page, LONG).click();
      await expect(page.getByRole("button", { name: /questions for you/ }).first()).toBeVisible({
        timeout: 60_000,
      });
      await look("the chat");
      if (phone)
        await page
          .getByRole("button", { name: /Details$/ })
          .first()
          .click();
      await page
        .getByRole("button", { name: /^Workbench/ })
        .or(page.getByRole("tab", { name: /^Workbench/ }))
        .first()
        .click();
      const thread = page.getByRole("button", { name: new RegExp(`^${LONG}, and what`) }).first();
      await expect(thread).toBeVisible({ timeout: 30_000 });
      await look("its Workbench");
      await thread.click();
      await expect(page.getByText("Only once every check").first()).toBeVisible({
        timeout: 30_000,
      });
      await look("a thread");
      // Every other panel beside the chat, the thread left open in Workbench.
      const panels = phone
        ? page.getByRole("tablist", { name: "Details" }).getByRole("tab")
        : page.getByRole("navigation", { name: "Side panel" }).locator("button[aria-pressed]");
      if (phone) await page.getByRole("button", { name: "Threads", exact: true }).click();
      for (const panel of await panels.all()) {
        const name = (await panel.getAttribute("aria-label")) ?? (await panel.innerText()).trim();
        if (/^(Workbench|Dashboard)/.test(name)) continue;
        await panel.click();
        await look(`the panel ${name}`);
      }
      if (phone) {
        const more = page.getByRole("button", { name: "More", exact: true });
        await more.click();
        const rest = await page.getByRole("menuitem").allInnerTexts();
        for (const name of rest) {
          if (!(await page.getByRole("menu").isVisible())) await more.click();
          await page.getByRole("menuitem", { name: name.trim() }).click();
          await look(`the panel ${name.trim()}`);
        }
      }
      await page.goto(page.url().replace(/[#?].*$/, ""));
      if (phone) await list();
      await page
        .getByRole("button", { name: /^Dashboard(,|$)/ })
        .first()
        .click();
      const dashboard = page.locator('[data-tour="dashboard"]');
      await expect(dashboard).toBeVisible();
      for (const tab of await dashboard.getByRole("tab").all()) {
        const name = (await tab.innerText()).trim().split("\n")[0] ?? "";
        await tab.click();
        await look(`the dashboard, ${name}`);
      }
      await page.close();
    }
    await context.close();
    for (const one of found) console.log(`WORST ${one}`);
    expect(found).toEqual([]);
  },
);
