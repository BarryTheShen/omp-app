import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";
import { LateAnswers } from "./slow-link";

/**
 * What is pressed shows at the press, while the server's answer is still on its way (`apps/ui/src/pressed.ts`): over the
 * owner's link from China an answer takes 0.3 to 1 s, and a row that had not moved was pressed again (Dec 25). Nothing the
 * server says arrives in these tests until `release`.
 */
const chats = (page: Page) => page.getByRole("navigation", { name: "Chats" });
const pinned = (page: Page) => chats(page).getByRole("region", { name: "Pinned" });
const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const transcript = (page: Page) => page.getByRole("region", { name: "Transcript" });
/** Shorter than the wait for any answer: there is none to wait for. */
const AT_ONCE = { timeout: 2_000 };

realTest.describe("a press shows before the server has answered", () => {
  realTest.setTimeout(240_000);

  realTest.describe("in the chat list", () => {
    realTest.use({ seedSessions: 3 });

    realTest(
      "chats pinned in a row, then unpinned in a row: each at once, and all of them stay so",
      async ({ realApp }) => {
        const link = new LateAnswers();
        const page = await realApp.open({ path: "/", beforeLoad: link.attach });
        const other = await realApp.open({ path: "/" });
        const names = ["Seeded chat 1", "Seeded chat 2", "Seeded chat 3"];
        const row = (name: string) => chats(page).getByRole("listitem").filter({ hasText: name });
        await expect(row("Seeded chat 3")).toBeVisible({ timeout: 60_000 });

        link.stall();
        for (const name of names) {
          await row(name).hover();
          await row(name).getByRole("button", { name: "Pin", exact: true }).click();
          await expect(pinned(page).getByRole("button", { name })).toBeVisible(AT_ONCE);
        }
        link.release();
        for (const name of names)
          await expect(pinned(other).getByRole("button", { name })).toBeVisible({
            timeout: 30_000,
          });
        await expect(pinned(page).getByRole("listitem")).toHaveCount(3);

        link.stall();
        for (const name of names) {
          await row(name).hover();
          await row(name).getByRole("button", { name: "Unpin", exact: true }).click();
          await expect(pinned(page).getByRole("button", { name })).toHaveCount(0, AT_ONCE);
        }
        link.release();
        await expect(pinned(other)).toHaveCount(0, { timeout: 30_000 });
        await expect(pinned(page)).toHaveCount(0);
        await expect(chats(page).getByText(/Could not change the pin/)).toHaveCount(0);
        expect(realApp.problems).toEqual([]);
      },
    );
  });

  realTest(
    "in Workbench: a thread pinned, renamed and closed in its row, and closed and reopened in its head",
    async ({ realApp }) => {
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: link.attach });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      const opened = transcript(page).getByText(/tool said: Opened thread [a-z0-9]+/);
      for (const [at, title] of ["First work", "Second work"].entries()) {
        await box(page).fill(
          `call_tool thread_open {"title":"${title}","kind":"task","text":"To do."}`,
        );
        await box(page).press("Enter");
        await expect(opened).toHaveCount(at + 1, { timeout: 90_000 });
      }
      await page
        .getByRole("navigation", { name: "Side panel" })
        .getByRole("button", { name: /^Workbench/ })
        .click();
      const panel = page
        .getByRole("complementary", { name: "Side panel" })
        .getByRole("tabpanel", { name: "Workbench" });
      const list = panel.getByRole("list", { name: "Thread list" });
      const rows = list.getByRole("button", { name: /, (Open|Closed)/ });
      await expect(rows.nth(0)).toHaveAccessibleName(/^Second work, Open/);

      link.stall();
      await rows.nth(1).hover();
      await list.getByRole("button", { name: "Pin First work" }).click();
      await expect(rows.nth(0)).toHaveAccessibleName(/^First work, Open, pinned/, AT_ONCE);
      await rows.nth(1).hover();
      await list.getByRole("button", { name: "Rename Second work" }).click();
      const field = list.getByRole("textbox", { name: "Thread name" });
      await field.fill("Second, renamed");
      await field.press("Enter");
      await expect(rows.nth(1)).toHaveAccessibleName(/^Second, renamed, Open/, AT_ONCE);
      await rows.nth(1).hover();
      await list.getByRole("button", { name: "Close Second, renamed" }).click();
      await expect(panel.getByRole("tab", { name: "Open 1" })).toBeVisible(AT_ONCE);
      link.release();
      // Once the server has answered, it is as it was pressed.
      await expect(panel.getByRole("tab", { name: "Closed 1" })).toBeVisible();

      await rows.nth(0).click();
      const thread = panel.getByRole("region", { name: "Thread: First work" });
      const timeline = thread.getByRole("list", { name: "Timeline" });
      await expect(timeline).toContainText("To do.");
      link.stall();
      await thread.getByRole("button", { name: "Close thread" }).click();
      await expect(thread.getByRole("button", { name: "Reopen" })).toBeVisible(AT_ONCE);
      link.release();
      await expect(timeline).toContainText("closed it", { timeout: 30_000 });
      await thread.getByRole("button", { name: "Reopen" }).click();
      await expect(timeline).toContainText("reopened it", { timeout: 30_000 });
      await expect(thread.getByRole("button", { name: "Close thread" })).toBeVisible();
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "on the dashboard and in Settings: to-dos moved, ticked and removed, and a switch turned off",
    async ({ realApp }) => {
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: link.attach });
      await page.getByRole("button", { name: /^Dashboard(,|$)/ }).click();
      const todos = page
        .locator('[data-tour="dashboard"]')
        .getByRole("region", { name: "To-do list" });
      const items = todos.getByRole("list", { name: "To do: its items" }).getByRole("listitem");
      for (const title of ["Water the plants", "Send the report", "Call the bank"]) {
        await todos.getByLabel("New to-do").fill(title);
        await todos.getByLabel("New to-do").press("Enter");
        await expect(todos.getByRole("listitem", { name: title })).toBeVisible();
      }
      link.stall();
      await todos.getByRole("button", { name: "Move up: Call the bank" }).click();
      await expect(items.nth(1)).toHaveAccessibleName("Call the bank", AT_ONCE);
      await todos.getByRole("button", { name: "Move up: Call the bank" }).click();
      await expect(items.nth(0)).toHaveAccessibleName("Call the bank", AT_ONCE);
      await todos.getByRole("checkbox", { name: "Done: Water the plants" }).click();
      await expect(items).toHaveCount(2, AT_ONCE);
      await todos.getByRole("button", { name: "Remove Send the report" }).click();
      await expect(items).toHaveCount(1, AT_ONCE);
      link.release();
      await expect(todos.getByRole("button", { name: "Undo" }).first()).toBeVisible({
        timeout: 30_000,
      });
      await expect(items).toHaveCount(1);
      await expect(items.nth(0)).toHaveAccessibleName("Call the bank");

      await page.getByRole("button", { name: "Settings", exact: true }).click();
      const settings = page.getByRole("dialog", { name: "Settings" });
      const share = settings.getByRole("switch", { name: "Share services that chats start" });
      await expect(share).toBeChecked({ timeout: 30_000 });
      link.stall();
      await share.click();
      await expect(share).not.toBeChecked(AT_ONCE);
      link.release();
      await page.waitForTimeout(1_000);
      await expect(share).not.toBeChecked();
      expect(realApp.problems).toEqual([]);
    },
  );
});
