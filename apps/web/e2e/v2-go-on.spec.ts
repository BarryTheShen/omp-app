import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { chatList, messageBox, transcript } from "./middle";
import { expect, realTest, screenshots, startNewChat } from "./real-omp";

/**
 * "Continue in pi…" (`apps/ui/src/goOn/`, the server's `A0.goOn`), on real omp and pi: from a chat's menu a new chat begins
 * on the other program that knows the first one's summary and its last messages. The first one stays, and each says in a
 * line which the other is.
 */
realTest.describe("a chat gone on with in another program", () => {
  realTest.setTimeout(300_000);
  realTest.use({ pi: true });
  const rows = (page: Page, title: string) =>
    chatList(page).getByRole("button", { name: new RegExp(`^${title}(,|$)`) });
  const dialog = (page: Page, program = "pi") =>
    page.getByRole("dialog", { name: `Continue in ${program}` });
  const notice = (page: Page, words: string) =>
    transcript(page).locator('[data-custom-type="app-notice"]').filter({ hasText: words });

  async function say(page: Page, text: string, answer: string | RegExp): Promise<void> {
    await expect(messageBox(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
    await messageBox(page).fill(text);
    // (Enter begins a new line on a phone.)
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(transcript(page)).toContainText(answer, { timeout: 90_000 });
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, {
      timeout: 60_000,
    });
  }

  realTest(
    "from its row's menu: the new chat opens, knows what it goes on with, and has the name and the thread; each leads to the other",
    async ({ realApp }) => {
      mkdirSync(screenshots, { recursive: true });
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await say(page, "count_reply roof", /count-\d+ roof/);
      await page
        .getByRole("navigation", { name: "Side panel" })
        .getByRole("button", { name: "Workbench", exact: true })
        .click();
      const panel = page.getByRole("complementary", { name: "Side panel" });
      await panel.getByRole("button", { name: "New thread" }).click();
      const form = panel.getByRole("region", { name: "New thread" });
      await form.getByRole("textbox", { name: "Title" }).fill("The gutter");
      await form.getByRole("button", { name: "Open thread" }).click();
      const thread = panel.getByRole("button", { name: /^The gutter, Open/ });
      await expect(thread).toBeVisible();
      // The chat is told of it, and answers.
      await expect(notice(page, "The gutter")).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, {
        timeout: 60_000,
      });

      // An agent: it takes the feature requests, may message everyone and has a wake-up.
      const row = chatList(page).getByRole("listitem").filter({ hasText: "count_reply roof" });
      const pick = async (name: string, role: "menuitem" | "menuitemcheckbox" = "menuitem") => {
        await row.hover();
        await row.getByRole("button", { name: "More" }).click();
        await page.getByRole(role, { name }).click();
      };
      await pick("Move to Agents");
      await pick("May message everyone", "menuitemcheckbox");
      await page.keyboard.press("Escape");
      await pick("Receives feature requests", "menuitemcheckbox");
      await page.keyboard.press("Escape");
      await pick("Wake-ups…");
      const wakeUps = page.getByRole("dialog", { name: "Wake-ups" });
      await wakeUps.getByRole("button", { name: "Add wake-up" }).click();
      await wakeUps.getByRole("textbox", { name: "Instructions" }).fill("Look at the gutter.");
      await wakeUps.getByRole("button", { name: "Add", exact: true }).click();
      await expect(wakeUps).toContainText("Look at the gutter.");
      await page.keyboard.press("Escape");

      await pick("Continue in pi…");
      await expect(dialog(page)).toContainText(
        "a summary and the last messages of “count_reply roof”",
      );
      const along = dialog(page).getByRole("checkbox");
      await expect(along).toHaveCount(2);
      for (const name of ["Move its open thread and the feature requests", "Move its wake-up"])
        await expect(dialog(page).getByRole("checkbox", { name })).toBeChecked();
      await expect(dialog(page)).toContainText("Only the existing chat can message all chats");
      await page.screenshot({ path: join(screenshots, "go-on-asked.png") });
      await dialog(page).getByRole("button", { name: "Continue" }).click();
      await expect(dialog(page)).toHaveCount(0, { timeout: 60_000 });

      // The new one is on the screen, with what it knows folded to a line.
      const from = notice(page, "Continued from “count_reply roof”, on omp");
      await expect(from).toBeVisible({ timeout: 60_000 });
      await expect(rows(page, "count_reply roof")).toHaveCount(2, { timeout: 60_000 });
      await from.getByRole("button").click();
      await expect(from).toContainText("Go on with the fake chat.");
      await expect(from).not.toContainText("Its last messages");
      const current = chatList(page)
        .getByRole("listitem")
        .filter({ has: page.locator('[aria-current="true"]') });
      await current.hover();
      await current.getByRole("button", { name: "More" }).click();
      const mark = (name: string) => page.getByRole("menuitemcheckbox", { name });
      await expect(mark("Receives feature requests")).toBeChecked();
      await expect(mark("May message everyone")).not.toBeChecked();
      await page.getByRole("menuitem", { name: "Wake-ups…" }).click();
      await expect(wakeUps).toContainText("Look at the gutter.");
      await page.keyboard.press("Escape");
      await page.screenshot({ path: join(screenshots, "go-on-begun.png") });
      await expect(thread).toBeVisible();

      // To the first one, which says where its work goes on, and back.
      await from.getByRole("link", { name: "Open that chat" }).click();
      const to = notice(page, "Continued in “count_reply roof”, on pi");
      await expect(to).toBeVisible({ timeout: 60_000 });
      await expect(thread).toHaveCount(0);
      await to.getByRole("link", { name: "Open that chat" }).click();
      await expect(from).toBeVisible({ timeout: 60_000 });
      await expect(thread).toBeVisible();

      // And from there to omp again: this one says so too.
      const shown = page.locator('[aria-current="true"]');
      const second = chatList(page).getByRole("listitem").filter({ has: shown });
      await second.hover();
      await second.getByRole("button", { name: "More" }).click();
      await page.getByRole("menuitem", { name: "Continue in omp…" }).click();
      await dialog(page, "omp").getByRole("button", { name: "Continue" }).click();
      const back = notice(page, "Continued from “count_reply roof”, on pi");
      await expect(back).toBeVisible({ timeout: 60_000 });
      await back.getByRole("button").click();
      await back.getByRole("link", { name: "Open that chat" }).click();
      await expect(notice(page, "Continued in “count_reply roof”, on omp")).toBeVisible({
        timeout: 60_000,
      });
    },
  );

  realTest(
    "on a phone, from its title: stopped, nothing begins; hidden, the new chat comes to the list by itself",
    async ({ realApp, browser }) => {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
      });
      const page = await realApp.open({ path: "/", context });
      await say(page, "count_reply slow_summary", /count-\d+ slow_summary/);
      const ask = async (): Promise<void> => {
        await page.getByRole("heading", { level: 1 }).getByRole("button").click();
        await page.getByRole("menuitem", { name: "Continue in pi…" }).click();
        await dialog(page).getByRole("button", { name: "Continue" }).click();
        await expect(dialog(page)).toContainText("Writing the summary…");
      };
      await ask();
      await page.screenshot({ path: join(screenshots, "go-on-writing.png") });
      await dialog(page).getByRole("button", { name: "Stop" }).click();
      await expect(dialog(page)).toHaveCount(0);

      await ask();
      await dialog(page).getByRole("button", { name: "Hide" }).click();
      await expect(dialog(page)).toHaveCount(0);
      await page.getByRole("button", { name: "Chats", exact: true }).click();
      // One, not two: the stopped one never began.
      await expect(rows(page, "count_reply slow_summary")).toHaveCount(2, { timeout: 60_000 });
      await page.waitForTimeout(3_000);
      await expect(rows(page, "count_reply slow_summary")).toHaveCount(2);
      await context.close();
    },
  );
});
