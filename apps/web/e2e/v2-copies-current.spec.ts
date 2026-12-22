import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * The chats that are not on screen are kept current in the browser (`keepCurrent.ts`), so one opened next shows where it
 * is now without waiting for the link: one that goes on elsewhere, and one this browser never opened.
 */

/** The text of every chat window this browser keeps. */
function keptText(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      new Promise<string>((done, failed) => {
        const opening = indexedDB.open("omp-app-ui-windows");
        opening.onerror = () => failed(opening.error);
        opening.onsuccess = () => {
          const all = opening.result.transaction("windows").objectStore("windows").getAll();
          all.onerror = () => failed(all.error);
          all.onsuccess = () => {
            opening.result.close();
            done(JSON.stringify(all.result));
          };
        };
      }),
  );
}

realTest.describe("new UI: chats that are not on screen", () => {
  realTest.setTimeout(240_000);

  realTest(
    "a chat that goes on elsewhere, and one never opened here, are there when they are opened",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const box = (shown: Page) => shown.getByRole("textbox", { name: "Message" }).first();
      const say = async (shown: Page, text: string): Promise<void> => {
        await box(shown).fill(text);
        await box(shown).press("Enter");
        await expect(
          shown
            .getByRole("region", { name: "Transcript" })
            .getByText("pong", { exact: true })
            .last(),
        ).toBeVisible({ timeout: 90_000 });
        await expect(shown.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, {
          timeout: 60_000,
        });
      };
      await startNewChat(page);
      await say(page, "the first chat");
      await startNewChat(page);
      await expect(box(page)).toHaveValue("");

      // Another device goes on in the first chat, and starts one this page has never shown.
      const other = await realApp.open({ path: "/" });
      await other
        .getByRole("navigation", { name: "Chats" })
        .getByRole("button", { name: "the first chat" })
        .click();
      await say(other, "goes on from the other device");
      await startNewChat(other);
      await say(other, "a chat this page never opened");

      await expect
        .poll(() => keptText(page), { timeout: 60_000, intervals: [1_000] })
        .toContain("goes on from the other device");
      await expect
        .poll(() => keptText(page), { timeout: 60_000, intervals: [1_000] })
        .toContain("a chat this page never opened");
      expect(realApp.problems).toEqual([]);
    },
  );
});
