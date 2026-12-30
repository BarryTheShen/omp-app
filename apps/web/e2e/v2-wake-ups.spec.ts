import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { toolsOf } from "./chat-tools";
import { chatList, transcript } from "./middle";
import { expect, realTest, screenshots, startNewChat } from "./real-omp";
import { LateAnswers } from "./slow-link";

/**
 * A chat's wake-ups (`apps/ui/src/wakeUps/`, the server's `A0.wakeUps`), on real omp: set in the chat's menu, or by the
 * chat itself; at their time they begin a turn in it, as a notice of the app's and never as words of the person's.
 */
realTest.describe("a chat's wake-ups", () => {
  realTest.setTimeout(300_000);
  realTest.use({ seedSessions: 2 });
  const dialog = (page: Page) => page.getByRole("dialog", { name: "Wake-ups" });
  const rows = (within: Locator) =>
    within.getByRole("list", { name: "Wake-ups" }).getByRole("listitem");

  async function open(page: Page, title: string): Promise<void> {
    const at = chatList(page).getByRole("listitem").filter({ hasText: title });
    await at.hover();
    await at.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Wake-ups…" }).click();
  }

  realTest(
    "are added, switched off, changed and taken away in the chat's menu and in Settings, each at the press",
    async ({ realApp }) => {
      mkdirSync(screenshots, { recursive: true });
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: link.attach });
      await open(page, "Seeded chat 1");
      await expect(dialog(page)).toContainText("Seeded chat 1");
      await expect(dialog(page)).toContainText("None yet.");
      await dialog(page).getByRole("button", { name: "Add a wake-up" }).click();
      const form = dialog(page).getByRole("form", { name: "Add a wake-up" });
      const text = form.getByRole("textbox", { name: "What it does then" });
      const days = form.getByRole("group", { name: "Days" });
      await expect(days.getByRole("button", { pressed: true })).toHaveCount(7);
      await form.getByRole("button", { name: "Add", exact: true }).click();
      await expect(form.getByRole("alert")).toHaveText("Write what it does then.");
      await text.fill("Look for new papers.");
      await expect(form.getByRole("alert")).toHaveCount(0);
      for (const day of ["Sat", "Sun"]) await days.getByRole("button", { name: day }).click();
      await expect(days.getByRole("button", { pressed: true })).toHaveCount(5);
      await page.screenshot({ path: join(screenshots, "wake-ups-form.png") });

      // A click beside the dialog is no Cancel: what was typed is there again.
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);
      await open(page, "Seeded chat 1");
      await expect(text).toHaveValue("Look for new papers.");
      await form.getByRole("button", { name: "Add", exact: true }).click();
      const mine = rows(dialog(page));
      await expect(mine).toHaveCount(1);
      await expect(mine).toContainText("Weekdays at 9:00 AM");
      await expect(mine).toContainText("Look for new papers.");
      await expect(mine).toContainText(/Next: .*9:00 AM/, { timeout: 30_000 });
      await page.screenshot({ path: join(screenshots, "wake-ups.png") });

      link.stall();
      const on = mine.getByRole("switch", { name: "Weekdays at 9:00 AM" });
      await on.click();
      await expect(on).not.toBeChecked({ timeout: 1_000 });
      await expect(mine).toContainText("Off", { timeout: 1_000 });
      link.release();
      await page.keyboard.press("Escape");
      // The other chat has none of it.
      await open(page, "Seeded chat 2");
      await expect(dialog(page)).toContainText("None yet.");
      await page.keyboard.press("Escape");

      await page.reload();
      await open(page, "Seeded chat 1");
      await expect(mine).toContainText("Off");
      await mine.getByRole("button", { name: "Change: Weekdays at 9:00 AM" }).click();
      const change = dialog(page).getByRole("form", { name: "Change the wake-up" });
      await change.getByRole("textbox", { name: "What it does then" }).fill("Look for old papers.");
      await change.getByRole("button", { name: "Save" }).click();
      // Changed, it is on again.
      await expect(on).toBeChecked();
      await expect(mine).toContainText("Look for old papers.");
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: "Settings", exact: true }).first().click();
      const all = page
        .getByRole("dialog", { name: "Settings" })
        .getByRole("region", { name: "Wake-ups", exact: true });
      const its = all.getByRole("region", { name: "Seeded chat 1" });
      await expect(rows(its)).toHaveCount(1);
      await expect(rows(its)).toContainText(/Next: /);
      await all.scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(screenshots, "wake-ups-settings.png") });
      // On a low page the form is taller than what is left of it: what it changed is in sight once it is shut.
      const size = page.viewportSize() ?? { width: 1280, height: 720 };
      await page.setViewportSize({ ...size, height: 560 });
      const again = rows(its).getByRole("button", { name: /^Change: / });
      await again.click();
      const low = its.getByRole("form", { name: "Change the wake-up" });
      await expect(low.getByRole("button", { name: "Mon" })).toBeInViewport();
      await low.getByRole("button", { name: "Save" }).click();
      await expect(again).toBeInViewport();
      await page.setViewportSize(size);
      link.stall();
      await rows(its)
        .getByRole("button", { name: /^Remove: / })
        .click();
      await expect(all).toContainText("None yet.", { timeout: 1_000 });
      link.release();
      await page.reload();
      await open(page, "Seeded chat 1");
      await expect(dialog(page)).toContainText("None yet.");
      await page.keyboard.press("Escape");

      // On a phone they are in the menu under the chat's title too, and the form has all of its keys to reach.
      await chatList(page)
        .getByRole("button", { name: /^Seeded chat 1(,|$)/ })
        .click();
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole("heading", { level: 1 }).getByRole("button").click();
      await page.getByRole("menuitem", { name: "Wake-ups…" }).click();
      await dialog(page).getByRole("button", { name: "Add a wake-up" }).click();
      await form.getByRole("button", { name: "Add", exact: true }).scrollIntoViewIfNeeded();
      await expect(form.getByRole("button", { name: "Add", exact: true })).toBeInViewport();
      await page.screenshot({ path: join(screenshots, "wake-ups-phone.png") });
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "one that the chat set itself begins a turn at its time, headed with it, while another chat is shown",
    async ({ realApp }) => {
      mkdirSync(screenshots, { recursive: true });
      const page = await realApp.open({ path: "/" });
      const { call } = await toolsOf(page);
      const at = new Date(Math.ceil((Date.now() + 20_000) / 60_000) * 60_000);
      const clock = at.toISOString().slice(11, 16);
      await call(
        "bash",
        { command: `wake_up set --at ${clock} --zone UTC --text 'count_reply morning'` },
        /Set: this chat is woken every day/,
      );
      const its = chatList(page).getByRole("button", { name: /^call_tool bash/ });
      await expect(its).toBeVisible();
      await startNewChat(page);
      const rang = async (): Promise<number | null> => {
        const kept = await readFile(join(realApp.appDataDir, "wake-ups.json"), "utf8");
        const { wakeUps } = JSON.parse(kept) as { wakeUps: { last: number | null }[] };
        return wakeUps[0]?.last ?? null;
      };
      expect(await rang()).toBeNull();
      await expect.poll(rang, { timeout: 120_000 }).toBe(at.getTime());
      await its.click();
      const notice = transcript(page).locator('[data-custom-type="app-notice"]');
      await expect(notice).toHaveCount(1);
      await expect(notice).toContainText(/^Wake-up for \w{3}, \w{3} \d+, /);
      await expect(notice).toContainText("count_reply morning");
      await expect(transcript(page).getByText(/count-\d+ morning/)).toBeVisible();
      await page.screenshot({ path: join(screenshots, "wake-ups-in-the-chat.png") });

      await open(page, "call_tool bash");
      const mine = rows(dialog(page));
      await expect(mine).toContainText("Set by the chat");
      await expect(mine).toContainText(/Last: /);
      expect(realApp.problems).toEqual([]);
    },
  );
});
