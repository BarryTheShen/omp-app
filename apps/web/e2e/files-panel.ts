import type { Page } from "@playwright/test";
import { expect, startNewChat } from "./real-omp";

/** The Files panel (#2782), as the specs about it find it. */
export const panel = (page: Page) => page.locator("[data-tour='files-panel']");
export const tree = (page: Page) => page.getByRole("tree", { name: "Files" });
export const row = (page: Page, name: string) =>
  tree(page).getByRole("treeitem", { name, exact: true });

/** A new chat open (the panel follows the focused chat), then the Files panel from the rail. */
export async function openFiles(page: Page): Promise<void> {
  await startNewChat(page);
  await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute(
    "data-live",
    "true",
    {
      timeout: 120_000,
    },
  );
  await page.getByRole("button", { name: "Files", exact: true }).click();
  await expect(panel(page)).toBeVisible();
}
