import { mkdir } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * The new UI's folder (`apps/ui/src/folders`) on real omp: the menu at the top of the sidebar switches the folder whose
 * chats are listed and where New chat starts one, opens any folder by its path, and the choice stays across a reload;
 * a launch link's folder wins over the one chosen before.
 */
realTest.describe("new UI folder switch", () => {
  realTest.setTimeout(240_000);
  realTest.use({ seedSessions: 1 });
  const chats = (page: Page) => page.getByRole("navigation", { name: "Chats" });
  const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
  const folderButton = (page: Page) => chats(page).getByRole("button", { name: /^Folder: / });
  const seeded = (page: Page) => chats(page).getByRole("button", { name: /^Seeded chat 1/ });

  /** Opens a folder by its typed path through the menu's "Open a folder…". */
  async function openFolder(page: Page, typed: string): Promise<void> {
    await folderButton(page).click();
    await page.getByRole("menuitem", { name: "Open a folder…" }).click();
    const dialog = page.getByRole("dialog", { name: "Open a folder" });
    await dialog.getByRole("textbox", { name: "Folder path" }).fill(typed);
    await dialog.getByRole("button", { name: "Open" }).click();
  }

  realTest(
    "the menu switches the list and New chat to another folder, a reload keeps it, and the menu goes back",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const home = basename(realApp.folder);
      const other = basename(realApp.otherFolder);
      await expect(folderButton(page)).toHaveText(home);
      await expect(folderButton(page)).toHaveAccessibleName(`Folder: ${realApp.folder}`);
      await expect(seeded(page)).toBeVisible({ timeout: 60_000 });

      await openFolder(page, realApp.otherFolder);
      await expect(page.getByRole("dialog", { name: "Open a folder" })).toBeHidden();
      await expect(folderButton(page)).toHaveText(other);
      await expect(seeded(page)).toHaveCount(0);

      // New chat starts in the folder shown, and its first reply puts it in that folder's list.
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      // The new chat's first screen names where omp will work.
      await expect(page.getByRole("main").getByText(new RegExp(`/${other}$`))).toBeVisible();
      await box(page).fill("in the other folder");
      await box(page).press("Enter");
      const made = chats(page).getByRole("button", { name: /^in the other folder/ });
      await expect(made).toBeVisible({ timeout: 60_000 });

      await page.reload();
      await expect(folderButton(page)).toHaveText(other, { timeout: 30_000 });
      await expect(made).toBeVisible({ timeout: 60_000 });
      await expect(seeded(page)).toHaveCount(0);

      // Both folders now have chats, so the menu lists both, the one shown first and checked.
      await folderButton(page).click();
      const listed = page.getByRole("menu").getByRole("menuitem");
      await expect(listed.first()).toContainText(other);
      await listed.filter({ hasText: realApp.folder }).click();
      await expect(folderButton(page)).toHaveText(home);
      await expect(seeded(page)).toBeVisible({ timeout: 60_000 });
      // The other folder's chat is still the one the window shows: its row stands in this list, with its folder's name.
      await expect(made).toContainText(other);

      // Once this folder's chat is shown, a search still finds the other folder's, and a press opens it.
      await seeded(page).click();
      await expect(made).toHaveCount(0);
      const search = chats(page).getByRole("searchbox", { name: "Search chats" });
      await search.fill("other fol");
      const others = chats(page).getByRole("region", { name: "Other folders" });
      await expect(others.getByRole("listitem")).toHaveCount(1);
      await expect(others).toContainText(other);
      await expect(others.locator("mark").first()).toHaveText("other");
      await others.getByRole("button", { name: /^in the other folder/ }).click();
      await expect(
        page.getByRole("main").getByText("in the other folder", { exact: true }),
      ).toBeVisible({ timeout: 60_000 });
      await search.fill("no such chat anywhere");
      await expect(chats(page)).toContainText('No chat title contains "no such chat anywhere".');

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "Open a folder walks to it from the one shown, by clicks and by what is typed",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const other = basename(realApp.otherFolder);
      await mkdir(join(realApp.otherFolder, "deep", "deeper"), { recursive: true });
      await mkdir(join(realApp.otherFolder, "docs"));
      const dialog = page.getByRole("dialog", { name: "Open a folder" });
      const field = dialog.getByRole("textbox", { name: "Folder path" });
      const rows = dialog.getByRole("list", { name: "Subfolders" }).getByRole("button");
      await folderButton(page).click();
      await page.getByRole("menuitem", { name: "Open a folder…" }).click();

      // By clicks: up from the folder shown, and into the one beside it.
      await dialog.getByRole("button", { name: "Parent folder" }).click();
      await dialog.getByRole("button", { name: other, exact: true }).click();
      await expect(rows).toHaveText(["Parent folder", "deep", "docs"]);
      await expect(dialog.getByRole("button", { name: `Open ${other}` })).toBeVisible();

      // By keys: part of a name fits one folder, and Enter opens it.
      await expect(field).toBeFocused();
      await field.pressSequentially("OC");
      await expect(rows).toHaveText(["Parent folder", "docs"]);
      await field.press("Enter");
      await expect(dialog).toBeHidden();
      await expect(folderButton(page)).toHaveAccessibleName(`Folder: ${realApp.otherFolder}/docs`);

      // A path that is typed: the list follows it.
      await folderButton(page).click();
      await page.getByRole("menuitem", { name: "Open a folder…" }).click();
      await field.fill(`${realApp.otherFolder}/deep/de`);
      await expect(rows).toHaveText(["Parent folder", "deeper"]);
      await rows.last().click();
      await dialog.getByRole("button", { name: "Open deeper" }).click();
      await expect(folderButton(page)).toHaveAccessibleName(
        `Folder: ${realApp.otherFolder}/deep/deeper`,
      );
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a path that is not a folder is refused with a reason, and the folder stays",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const home = basename(realApp.folder);
      await expect(folderButton(page)).toHaveText(home);
      const dialog = page.getByRole("dialog", { name: "Open a folder" });

      await openFolder(page, "code/app");
      await expect(dialog.getByRole("alert")).toHaveText(
        "Enter the full path to the folder, for example /home/you/project.",
      );
      await dialog
        .getByRole("textbox", { name: "Folder path" })
        .fill(`${realApp.otherFolder}/missing`);
      await dialog.getByRole("button", { name: "Open" }).click();
      await expect(dialog.getByRole("alert")).toHaveText(
        "This folder does not exist. Check the path.",
      );
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
      await expect(folderButton(page)).toHaveText(home);

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest("a link's folder opens it, ahead of the folder chosen before", async ({ realApp }) => {
    const page = await realApp.open({ path: "/" });
    await expect(folderButton(page)).toHaveText(basename(realApp.folder));
    // The launch folder is chosen once through the menu, so the browser remembers it.
    await folderButton(page).click();
    await page.getByRole("menu").getByRole("menuitem").filter({ hasText: realApp.folder }).click();

    // The same tab keeps its token, so the address only needs the folder.
    const linked = new URL(page.url());
    linked.hash = `folder=${encodeURIComponent(realApp.otherFolder)}`;
    await page.goto(linked.toString());
    await page.reload();
    await expect(folderButton(page)).toHaveText(basename(realApp.otherFolder), { timeout: 30_000 });
    // The folder left the address, so a reload keeps the folder chosen since.
    expect(new URL(page.url()).hash).toBe("");

    expect(realApp.problems).toEqual([]);
  });

  realTest(
    "the Folders tour points at the folder and waits for its menu to open and close",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await page.keyboard.press("Control+k");
      const search = page
        .getByRole("dialog", { name: "Palette", exact: true })
        .getByRole("combobox", { name: "Search the palette" });
      await search.fill("Tour: Folders");
      await search.press("Enter");
      const popover = page.locator(".driver-popover");
      const title = popover.locator(".driver-popover-title");

      await expect(title).toHaveText("Your folder");
      await popover.getByRole("button", { name: "Next" }).click();
      await expect(title).toHaveText("Switch folders");
      await folderButton(page).click();
      await expect(title).toHaveText("Select a folder");
      await page.keyboard.press("Escape");
      await expect(popover).toHaveCount(0);

      expect(realApp.problems).toEqual([]);
    },
  );
});
