import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * Links to files, on real omp, by the app's one link engine (`links/LinkEngine.tsx`): a link to a file of the chat's
 * folder opens it in the app's own viewer, read over the app's connection (no address on the network), beside the chat
 * on a computer and over the screen on a phone; a link out of the folder is refused and says where it pointed; a link
 * to a page stays a link that opens a tab. The same in a reply (#17), a Workbench thread, and a Markdown file shown in
 * the viewer (its links from its own folder).
 */
const transcript = (page: Page) => page.getByRole("region", { name: "Transcript" });

function seedFiles(folder: string): void {
  mkdirSync(join(folder, "reports"), { recursive: true });
  writeFileSync(
    join(folder, "reports", "report.md"),
    "# Team matrix\n\nBudget per team, also in [the CSV](summary.csv).\n",
  );
  writeFileSync(
    join(folder, "reports", "summary.csv"),
    "team,lead,budget\nNorthwind,Avery,119300\n",
  );
}

realTest.describe("new UI: a reply's links to files", () => {
  realTest.setTimeout(240_000);

  realTest(
    "a link to a file of the folder opens it beside the chat; one out of the folder is refused; a page stays a link",
    async ({ realApp }) => {
      seedFiles(realApp.folder);
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      const box = page.getByRole("textbox", { name: "Message" });
      await expect(box).toHaveAttribute("placeholder", "Message omp", { timeout: 120_000 });
      await box.fill("file_links");
      await box.press("Enter");
      const report = transcript(page).getByRole("link", { name: "Full report" });
      await expect(report).toBeVisible({ timeout: 90_000 });

      await report.click();
      const file = page.getByRole("region", { name: "File report.md" });
      await expect(file).toContainText("Team matrix", { timeout: 30_000 });
      // The same link again brings the open file forward instead of a second pane.
      await report.click();
      await expect(page.getByRole("region", { name: "File report.md" })).toHaveCount(1);
      // The pane's tab names the file and closes it: the viewer inside shows only its actions, so the name is not twice.
      await expect(file.getByRole("button", { name: "Close the file" })).toHaveCount(0);
      await expect(file.getByText("report.md", { exact: true })).toHaveCount(0);
      // Edits not saved: the tab says so, and its × asks before they are lost.
      await file.getByRole("button", { name: "Edit" }).click();
      await file.getByRole("textbox").click();
      await page.keyboard.type("More. ");
      const tabClose = page.getByRole("button", { name: /^Close.*report\.md · edited/ });
      await expect(tabClose).toBeVisible({ timeout: 10_000 });
      await tabClose.click();
      await expect(page.getByRole("dialog", { name: "Close without saving?" })).toBeVisible();
      await page.getByRole("button", { name: "Keep editing" }).click();
      await expect(file).toBeVisible();

      await transcript(page).getByRole("link", { name: "Compact CSV" }).click();
      await expect(page.getByRole("region", { name: "File summary.csv" })).toContainText(
        "Northwind",
        {
          timeout: 30_000,
        },
      );

      await transcript(page).getByRole("link", { name: "Elsewhere" }).click();
      await expect(page.getByText(/outside\.md is outside this chat's folder/)).toBeVisible({
        timeout: 30_000,
      });
      await expect(page.getByRole("region", { name: "File outside.md" })).toHaveCount(0);

      const site = transcript(page).getByRole("link", { name: "Example site" });
      await expect(site).toHaveAttribute("href", "https://example.com/");
      await expect(site).toHaveAttribute("target", "_blank");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a link in a Workbench thread opens the file as in the chat, and a Markdown file's own link opens from its folder",
    async ({ realApp }) => {
      seedFiles(realApp.folder);
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      const box = page.getByRole("textbox", { name: "Message", exact: true });
      await expect(box).toHaveAttribute("placeholder", "Message omp", { timeout: 120_000 });
      await box.fill(
        'call_tool thread_open {"title":"Report links","kind":"task","text":"See [Full report](reports/report.md), or [Elsewhere](../outside.md), or [The guide](docs/guide.md)."}',
      );
      await box.press("Enter");
      await expect(transcript(page).getByText(/tool said: Opened thread/)).toBeVisible({
        timeout: 90_000,
      });

      // In the side panel's Workbench: the thread's link opens the file in a tab, as a reply's does.
      await page
        .getByRole("navigation", { name: "Side panel" })
        .getByRole("button", { name: /^Workbench/ })
        .click();
      const panel = page
        .getByRole("complementary", { name: "Side panel" })
        .getByRole("tabpanel", { name: "Workbench" });
      await panel.getByRole("button", { name: /^Report links, Open/ }).click();
      const thread = panel.getByRole("region", { name: "Thread: Report links" });
      await thread.getByRole("link", { name: "Full report" }).click();
      const file = page.getByRole("region", { name: "File report.md" });
      await expect(file).toContainText("Team matrix", { timeout: 30_000 });

      // A link out of the folder says so, in Workbench as in the chat.
      await thread.getByRole("link", { name: "Elsewhere" }).click();
      await expect(page.getByText(/outside\.md is outside this chat's folder/)).toBeVisible({
        timeout: 30_000,
      });

      // The Markdown file's own link starts in its folder (reports/): the CSV beside it opens.
      await file.getByRole("link", { name: "the CSV" }).click();
      await expect(page.getByRole("region", { name: "File summary.csv" })).toContainText(
        "Northwind",
        { timeout: 30_000 },
      );

      // A link to a file the folder does not have (a path from the wrong folder) says which path and which folder.
      await thread.getByRole("link", { name: "The guide" }).click();
      await expect(page.getByRole("region", { name: "File guide.md" })).toContainText(
        `Could not open it: docs/guide.md is not in ${realApp.folder}.`,
        { timeout: 30_000 },
      );
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "on a phone, a link to a file opens it over the screen, and the back button returns to the chat",
    async ({ realApp, browser }) => {
      seedFiles(realApp.folder);
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
      });
      // A phone opens in a new chat.
      const page = await realApp.open({ path: "/", context });
      const box = page.getByRole("textbox", { name: "Message" });
      await expect(box).toHaveAttribute("placeholder", /^Fake Model/, { timeout: 120_000 });
      await box.fill("file_links");
      await page.getByRole("button", { name: "Send" }).tap();
      const csv = transcript(page).getByRole("link", { name: "Compact CSV" });
      await expect(csv).toBeVisible({ timeout: 90_000 });

      await csv.tap();
      const file = page.getByRole("region", { name: "File summary.csv" });
      await expect(file).toContainText("Northwind", { timeout: 30_000 });
      await page.getByRole("button", { name: "Chat", exact: true }).tap();
      await expect(file).toHaveCount(0);
      await expect(csv).toBeVisible();
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );

  realTest(
    "in the lite view, a link to a file opens it over the view, and the back button returns to the chat",
    async ({ realApp, browser }) => {
      seedFiles(realApp.folder);
      const context = await browser.newContext({ viewport: { width: 400, height: 800 } });
      const page = await realApp.open({ path: "/lite", context });
      const box = page.getByRole("textbox", { name: "Message" });
      await expect(box).toHaveAttribute("placeholder", /^(Fake Model|Message omp)/, {
        timeout: 120_000,
      });
      await box.fill("file_links");
      await box.press("Enter");
      const report = transcript(page).getByRole("link", { name: "Full report" });
      await expect(report).toBeVisible({ timeout: 90_000 });

      await report.click();
      const file = page.getByRole("region", { name: "File report.md" });
      await expect(file).toContainText("Team matrix", { timeout: 30_000 });
      await page.getByRole("button", { name: "Chat", exact: true }).click();
      await expect(file).toHaveCount(0);
      await transcript(page).getByRole("link", { name: "Elsewhere" }).click();
      await expect(page.getByText(/outside\.md is outside this chat's folder/)).toBeVisible({
        timeout: 30_000,
      });
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );
});
