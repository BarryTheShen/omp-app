import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * A part of the app whose script does not load (a line that is dead when a PDF is opened) says so in its own place. It
 * used to take the whole app off the page, with the chat and what was typed in it.
 */
realTest(
  "a part whose script does not load leaves the chat beside it as it was",
  async ({ realApp, browser }, testInfo) => {
    testInfo.setTimeout(180_000);
    realApp.allowProblem(/dynamically imported module|Failed to load resource|PdfView/);
    await writeFile(join(realApp.folder, "report.pdf"), "%PDF-1.4\n");
    // The service worker would answer from what it kept.
    const context = await browser.newContext({ serviceWorkers: "block" });
    const page = await realApp.open({ path: "/", context });
    // The line fails a moment after the part was asked for, when what stands for it meanwhile is drawn.
    let asked = 0;
    await page.route(/\/assets\/PdfView-[^/]+\.js$/, async (route) => {
      asked += 1;
      await new Promise((resolve) => setTimeout(resolve, 400));
      await route.abort();
    });
    await startNewChat(page);
    const box = page.getByRole("textbox", { name: "Message" });
    await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
    await box.fill("half a thought");

    await page.getByRole("button", { name: "Files", exact: true }).click();
    await page
      .getByRole("tree", { name: "Files" })
      .getByRole("treeitem", { name: "report.pdf", exact: true })
      .click();
    const failed = page.getByRole("alert").filter({ hasText: "Could not display this section." });
    await expect(failed).toBeVisible({ timeout: 30_000 });
    // Asked for, and once more as it did not come; Chrome 155 answers that one itself, a later one asks. Each draw that
    // was to say so once asked again, without an end.
    expect(asked).toBeLessThanOrEqual(2);
    await expect(failed.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(failed.getByRole("button", { name: "Reload the app" })).toBeVisible();
    await expect(box).toHaveValue("half a thought");
    await expect(page.getByRole("navigation", { name: "Chats" })).toBeVisible();
  },
);
