import type { Page } from "@playwright/test";
import { threadNamedIn, toolsOf } from "./chat-tools";
import { transcript } from "./middle";
import { expect, realTest } from "./real-omp";

const workbench = (page: Page) =>
  page
    .getByRole("complementary", { name: "Side panel" })
    .getByRole("tabpanel", { name: "Workbench" });

/** Keeps every text of the page in which a part of the id stood, for however short. */
async function watchFor(page: Page, id: string): Promise<() => Promise<readonly string[]>> {
  const watch = (part: string): void => {
    const seen = new Set<string>();
    Object.assign(window, { withPartOfId: seen });
    const look = (): void => {
      for (const text of document.querySelectorAll(".tr-md"))
        if (text.textContent?.includes(part)) seen.add(text.textContent.slice(0, 200));
    };
    new MutationObserver(look).observe(document, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  };
  const part = id.slice(0, 5);
  await page.addInitScript(watch, part);
  await page.evaluate(watch, part);
  return () =>
    page.evaluate(() => [...(window as unknown as { withPartOfId: Set<string> }).withPartOfId]);
}

realTest.describe("new UI: a thread's id in a text", () => {
  realTest.setTimeout(240_000);

  realTest(
    "is the thread's name for the reader, in a reply as it is written, in a thread and on a page loaded again, and opens the thread",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const { call, opened } = await toolsOf(page);
      const disk = await opened("The disk is almost full");
      const backups = await opened("Backups");
      expect(disk).not.toBe("");
      const shown = await watchFor(page, disk);

      await call(
        "thread_update",
        {
          id: backups,
          text: `The steps are in \`${disk}\`.\n\n| Thread | Days |\n|---|---|\n| ${disk} | 3 |`,
        },
        /Posted e\d+ to thread Backups/,
      );
      // Its reply says the id of the thread it posted to.
      const reply = transcript(page).getByText(/^tool said: Posted/);
      expect(await threadNamedIn(reply)).toBe(backups);
      await call("thread_update", { id: disk, text: "Twice as big now." }, /to thread The disk is/);
      await call("thread_update", { id: disk, title: "The disk is full" }, /named/);
      // Under its new name also where it was named before.
      await expect(transcript(page).getByText(/to thread The disk is full/)).toBeVisible();

      await reply.getByRole("link", { name: "Backups" }).click();
      const thread = workbench(page).getByRole("region", { name: "Thread: Backups" });
      await expect(thread).toContainText("The steps are in The disk is full.", { timeout: 30_000 });
      await expect(thread.getByRole("cell", { name: "The disk is full" })).toBeVisible();
      await page.screenshot({ path: "test-results/zz-thread-names.png" });
      await thread.getByRole("link", { name: "The disk is full" }).first().click();
      await expect(
        workbench(page).getByRole("region", { name: "Thread: The disk is full" }),
      ).toContainText("Twice as big now.", { timeout: 30_000 });

      expect(await shown()).toEqual([]);
      await page.reload();
      await expect(transcript(page).getByText(/to thread The disk is full/)).toBeVisible({
        timeout: 60_000,
      });
      expect(await shown()).toEqual([]);
      expect(realApp.problems).toEqual([]);
    },
  );
});
