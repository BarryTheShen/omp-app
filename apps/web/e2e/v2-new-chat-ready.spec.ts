import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * A new chat always ready (#2760) in the new UI on real omp, as the installed app runs (`OMP_APP_NEW_CHATS_READY=1`):
 * new chat after new chat opens and answers, and the chats started ahead never show in the list of chats.
 */
realTest.use({ serverEnv: { OMP_APP_NEW_CHATS_READY: "1" } });

realTest.describe("a new chat always ready", () => {
  realTest.setTimeout(240_000);
  const chats = (page: Page) => page.getByRole("navigation", { name: "Chats" });
  const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
  const transcript = (page: Page) => page.getByRole("region", { name: "Transcript" });

  /** Opens a new chat and returns how long it took to take text, in ms. */
  async function newChat(page: Page): Promise<number> {
    const started = Date.now();
    await startNewChat(page);
    await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
    return Date.now() - started;
  }

  async function turn(page: Page, word: string): Promise<void> {
    await box(page).fill(`count_reply ${word}`);
    await box(page).press("Enter");
    await expect(transcript(page).getByText(new RegExp(`count-\\d+ ${word}`))).toBeVisible({
      timeout: 90_000,
    });
  }

  realTest(
    "new chat after new chat opens and answers; no chat started ahead shows in the list",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      // The page asks for a new chat ready in its folder as it shows; a person looks at the page before clicking.
      await page.waitForTimeout(8_000);
      const first = await newChat(page);
      await turn(page, "first");
      // The next one has been started ahead meanwhile.
      await page.waitForTimeout(5_000);
      const second = await newChat(page);
      await turn(page, "second");
      const third = await newChat(page);
      console.log(
        `new chat ready after: first ${first} ms, second ${second} ms, third ${third} ms`,
      );

      // The list holds the two chats with a reply; the one open now and the one started behind it have none yet.
      await expect(
        chats(page).getByRole("button", { name: /count_reply (first|second)/ }),
      ).toHaveCount(2, {
        timeout: 30_000,
      });
      // No row for either chat without a reply.
      await expect(chats(page).getByRole("listitem").filter({ hasText: "New chat" })).toHaveCount(
        0,
      );
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest.describe("on omp's own default model", () => {
    realTest.use({ defaultModel: false });

    realTest(
      "has the default model picked since, though the one kept ready began before",
      async ({ realApp }) => {
        const file = join(realApp.agentDir, "config.yml");
        const others = await readFile(file, "utf8");
        const pick = (model: string) =>
          writeFile(file, `${others}\nmodelRoles:\n  default: fake/${model}\n`);
        await pick("fake-model");
        const page = await realApp.open({ path: "/" });
        await newChat(page);
        await turn(page, "first");
        // The next one has been started ahead meanwhile.
        await page.waitForTimeout(5_000);
        await pick("claude-3-haiku-20240307");
        await newChat(page);
        await expect(page.getByRole("button", { name: /^Model: Claude Haiku 3/ })).toBeVisible();
        expect(realApp.problems).toEqual([]);
      },
    );
  });
});
