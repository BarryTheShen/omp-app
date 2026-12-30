import { basename } from "node:path";
import type { Page } from "@playwright/test";
import { welcome } from "./middle";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * D1, the chats that run in other folders (`apps/ui/src/sidebar`, the server's `A0.runningChats`), on real omp: a chat at
 * work in one folder stands among another folder's chats with its folder's name and its state, and opens from there. A
 * folder's own running chats are in its list already, so they are not listed twice; one that is done and that is not
 * shown leaves the other folder's list. Stop running ends one: a turn that runs first, after asking; another tab that
 * has it open refuses it. A menu that is open keeps what it offers as the chat starts to run.
 */
realTest.describe("new UI chats running in other folders", () => {
  realTest.setTimeout(240_000);
  realTest.use({ seedSessions: 1 });
  const chats = (page: Page) => page.getByRole("navigation", { name: "Chats" });
  const elsewhere = (page: Page) => chats(page).getByRole("region", { name: "Chats", exact: true });
  /** The rows of chats that are another folder's. */
  const ofOthers = (page: Page) => elsewhere(page).getByRole("button", { name: /, in / });
  const box = (page: Page) => page.getByRole("textbox", { name: "Message" });

  /** Opens a folder by its typed path through the folder menu's "Open a folder…". */
  async function openFolder(page: Page, typed: string): Promise<void> {
    await chats(page)
      .getByRole("button", { name: /^Folder: / })
      .click();
    await page.getByRole("menuitem", { name: "Open a folder…" }).click();
    const dialog = page.getByRole("dialog", { name: "Open a folder" });
    await dialog.getByRole("textbox", { name: "Folder path" }).fill(typed);
    await dialog.getByRole("button", { name: "Open" }).click();
    await expect(dialog).toBeHidden();
  }

  /** Chooses Stop running in the menu of a chat's row. */
  async function chooseStop(page: Page, title: string): Promise<void> {
    const item = elsewhere(page).getByRole("listitem").filter({ hasText: title });
    await item.hover();
    await item.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: "Stop running" }).click();
  }

  realTest(
    "a chat that runs on in one folder is listed in another with its folder and state, and a click opens it",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const home = basename(realApp.folder);
      await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      // A reply held for as long as the test needs.
      await box(page).fill("stream_held");
      await box(page).press("Enter");
      await expect(
        chats(page).getByRole("button", { name: /^Seeded chat 1, running/ }),
      ).toBeVisible({ timeout: 60_000 });
      // This folder's running chat is in its own list: no second row for it.
      await expect(ofOthers(page)).toHaveCount(0);

      // New chat takes its place and it runs on; another folder lists it, with this folder's name.
      await startNewChat(page);
      await expect(welcome(page)).toBeVisible();
      await openFolder(page, realApp.otherFolder);
      const row = elsewhere(page).getByRole("button", { name: /^Seeded chat 1/ });
      await expect(row).toHaveAccessibleName(`Seeded chat 1, in ${home}, running`, {
        timeout: 60_000,
      });
      await expect(row).toContainText(home);

      // A click opens it.
      await row.click();
      await expect(page.getByRole("main").getByText("stream_held", { exact: true })).toBeVisible({
        timeout: 60_000,
      });
      await expect(row).toHaveAttribute("aria-current", "true");
      // Its Stop button ends its turn (Esc no longer stops a reply), and its mark goes; shown, it keeps its row.
      await page.getByRole("main").getByRole("button", { name: "Stop" }).click();
      await expect(row).toHaveAccessibleName(`Seeded chat 1, in ${home}`, { timeout: 60_000 });

      // An idle chat stops at once, without asking: New chat takes its place, and it leaves the list.
      await chooseStop(page, "Seeded chat 1");
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await expect(row).toHaveCount(0, { timeout: 30_000 });
      await expect(welcome(page)).toBeVisible();

      // Back in its own folder, it is in that folder's list, not listed twice.
      await openFolder(page, realApp.folder);
      await expect(chats(page).getByRole("button", { name: /^Seeded chat 1/ })).toBeVisible();
      await expect(ofOthers(page)).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "Stop running asks before it ends a turn; another tab that has the chat open refuses it; once stopped, opening the chat starts it again",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const home = basename(realApp.folder);
      await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      // A reply held until the spec lets it go: the turn runs as long as the test needs.
      await box(page).fill("stream_held");
      await box(page).press("Enter");
      await expect(
        chats(page).getByRole("button", { name: /^Seeded chat 1, running/ }),
      ).toBeVisible({ timeout: 60_000 });
      await startNewChat(page);
      await openFolder(page, realApp.otherFolder);
      const row = elsewhere(page).getByRole("button", { name: /^Seeded chat 1/ });
      await expect(row).toHaveAccessibleName(`Seeded chat 1, in ${home}, running`, {
        timeout: 60_000,
      });

      // Another tab shows the chat: the stop asks, then is refused and says why; the turn goes on.
      const other = await realApp.open({ path: "/" });
      await chats(other)
        .getByRole("button", { name: /^Seeded chat 1/ })
        .click();
      await expect(box(other)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await chooseStop(page, "Seeded chat 1");
      const ask = page.getByRole("alertdialog", { name: "Stop this chat?" });
      await expect(ask).toContainText("“Seeded chat 1” is in the middle of a turn");
      await ask.getByRole("button", { name: "Stop running" }).click();
      await expect(chats(page).getByRole("alert")).toHaveText(
        "Could not stop it: Another tab or window has this chat open. Close it there, then stop it again.",
        { timeout: 30_000 },
      );
      await expect(row).toHaveAccessibleName(`Seeded chat 1, in ${home}, running`);

      // Left there for New chat, the stop ends the turn and then the chat: it leaves the running list.
      await startNewChat(other);
      await expect(welcome(other)).toBeVisible();
      await chooseStop(page, "Seeded chat 1");
      await ask.getByRole("button", { name: "Stop running" }).click();
      await expect(row).toHaveCount(0, { timeout: 30_000 });
      await expect(chats(page).getByRole("alert")).toHaveCount(0);

      // In its own folder it is listed with no mark, and opening it starts it again.
      await openFolder(page, realApp.folder);
      const listed = chats(page).getByRole("button", { name: /^Seeded chat 1/ });
      await expect(listed).toHaveAccessibleName("Seeded chat 1", { timeout: 30_000 });
      await listed.click();
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "an open menu keeps its entries where they are as the chat starts to run",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const item = chats(page).getByRole("listitem").filter({ hasText: "Seeded chat 1" });
      const openMenu = async () => {
        await item.hover();
        await item.getByRole("button", { name: "More" }).click();
        await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
      };
      await openMenu();
      const entries = page.getByRole("menuitem");
      const before = await entries.allInnerTexts();
      expect(before).not.toContain("Stop running");

      // It starts to run: another tab opens it.
      const other = await realApp.open({ path: "/" });
      await chats(other)
        .getByRole("button", { name: /^Seeded chat 1/ })
        .click();
      await expect(box(other)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await page.waitForTimeout(1_500);
      expect(await entries.allInnerTexts()).toEqual(before);

      // Opened again it offers what there is now.
      await page.keyboard.press("Escape");
      await expect(entries).toHaveCount(0);
      await openMenu();
      await expect(page.getByRole("menuitem", { name: "Stop running" })).toBeVisible();
      expect(realApp.problems).toEqual([]);
    },
  );
});
