import { readFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { WATCH_COMMAND_PATH } from "@omp-app/contracts";
import type { Page } from "@playwright/test";
import { expect, realTest, screenshots, startNewChat } from "./real-omp";

/**
 * Watches: programs a chat has the server run for hours or days (`omp-app watch add`, which posts what this test posts).
 * Settings lists each with what it does now, opens its thread, and stops it with a press.
 */
const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
const watches = (page: Page) =>
  page.getByRole("dialog", { name: "Settings" }).getByRole("region", { name: "Watches" });
const settings = (page: Page) =>
  page.getByRole("button", { name: "Settings", exact: true }).first();

realTest.describe("new UI watches", () => {
  realTest.setTimeout(300_000);

  realTest(
    "the settings list what runs and what ended, open a watch's thread with how it ended, and stop one at the press",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await settings(page).click();
      await expect(watches(page)).toContainText("Nothing is watched.");
      await page.keyboard.press("Escape");
      await box(page).fill(
        'call_tool thread_open {"title":"The certificate","kind":"task","text":"Wait for it."}',
      );
      await box(page).press("Enter");
      const threads = async () =>
        (await readdir(join(realApp.appDataDir, "threads")).catch(() => [])).filter((name) =>
          name.endsWith(".jsonl"),
        );
      await expect.poll(async () => (await threads()).length, { timeout: 90_000 }).toBe(1);
      const thread = (await threads())[0]?.replace(/\.jsonl$/, "");

      const add = async (name: string, about: string, argv: readonly string[]) => {
        const answer = await fetch(new URL(WATCH_COMMAND_PATH, page.url()), {
          method: "POST",
          headers: {
            authorization: `Bearer ${realApp.token}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            action: "add",
            name,
            about,
            argv,
            folder: realApp.otherFolder,
            path: process.env.PATH,
            thread,
            keep: false,
            replace: false,
          }),
        });
        expect(answer.status).toBe(200);
      };
      const beat = join(realApp.otherFolder, "beat");
      const loop = 'while :; do date +%s%N > "$0"; sleep 0.1; done';
      await add("beat", "The page stays up", ["sh", "-c", loop, beat]);
      await add("cert", "The new certificate", ["sh", "-c", "echo no answer from there; exit 3"]);

      await settings(page).click();
      const row = (about: string) => watches(page).getByRole("listitem").filter({ hasText: about });
      await expect(row("The page stays up")).toContainText("Runs since");
      // The server looks at its watches every 15 seconds.
      await expect(row("The new certificate")).toContainText("Ended with an error", {
        timeout: 40_000,
      });
      await watches(page).screenshot({ path: join(screenshots, "watches.png") });
      await row("The new certificate")
        .getByRole("button", { name: /^Open the thread/ })
        .click();
      await expect(page.getByRole("dialog", { name: "Settings" })).toBeHidden();
      const workbench = page.getByRole("tabpanel", { name: "Workbench" });
      await expect(workbench).toContainText("has ended with an error");
      await expect(workbench).toContainText("no answer from there");

      await settings(page).click();
      await row("The page stays up")
        .getByRole("button", { name: "Stop The page stays up" })
        .click();
      await expect(row("The page stays up")).toHaveCount(0, { timeout: 1_000 });
      const written = () => readFileSync(beat, "utf8");
      await expect
        .poll(
          async () => {
            const before = written();
            await page.waitForTimeout(500);
            return written() === before;
          },
          { timeout: 20_000 },
        )
        .toBe(true);
      await row("The new certificate")
        .getByRole("button", { name: /^Remove/ })
        .click();
      await expect(watches(page)).toContainText("Nothing is watched.");
    },
  );
});
