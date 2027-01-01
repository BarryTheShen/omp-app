import type { Page } from "@playwright/test";
import { threadNamedIn, toolsIn, toolsOf } from "./chat-tools";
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
      // Texts, and the line each tool's card begins with.
      for (const text of document.querySelectorAll(".tr-md, .tv-head"))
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
    "is the thread's name for the reader, in a reply as it is written, on a tool's card, in a thread and on a page loaded again, and opens the thread",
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
      // Its reply says the id of the thread it posted to, and the call's card begins with it.
      const reply = transcript(page)
        .getByText(/^tool said: Posted/)
        .first();
      expect(await threadNamedIn(reply)).toBe(backups);
      const card = transcript(page)
        .getByRole("button", { name: /^thread_update/ })
        .first();
      await expect(card).toContainText("Backups · The steps are in The disk is almost full.");
      await call("thread_update", { id: disk, text: "Twice as big now." }, /to thread The disk is/);
      await call("thread_update", { id: disk, title: "The disk is full" }, /named/);
      // Under its new name also where it was named before.
      await expect(transcript(page).getByText(/to thread The disk is full/)).toBeVisible();
      await expect(card).toContainText("Backups · The steps are in The disk is full.");
      // A task of the chat's to-do list, over the message box and on its card.
      await call("todo", { op: "init", items: [`Clean up for ${disk}`] }, /Remaining items/);
      await expect(page.locator('[data-tour="todos"]')).toContainText(
        "Clean up for The disk is full",
      );

      await reply.getByRole("link", { name: "Backups" }).first().click();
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

  realTest(
    "is its name in a thread's steps and questions, in the answers to choose and in the line that tells the chat",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const { call, opened } = await toolsOf(page);
      const disk = await opened("The disk is almost full");
      const backups = await opened("Backups");
      await call(
        "thread_update",
        {
          id: backups,
          text: "Two steps.",
          progress: { done: 0, total: 2, steps: [`Wait for ${disk}`, "Say so"] },
        },
        /Posted/,
      );
      const question = {
        id: "when",
        type: "decide",
        question: `Does it wait for ${disk}?`,
        options: [
          { label: `After ${disk}`, description: `When ${disk} is done` },
          { label: "Now" },
        ],
      };
      await call("thread_ask", { id: backups, questions: [question] }, /Asked in thread/);

      await page.getByRole("button", { name: "1 question for you" }).click();
      const round = page.getByRole("dialog", { name: "Questions, one at a time" });
      await expect(round).toContainText("Does it wait for The disk is almost full?");
      const after = round.getByRole("button", {
        name: "After The disk is almost full",
        exact: true,
      });
      await expect(after).toContainText("When The disk is almost full is done");
      await page.keyboard.press("Escape");

      await transcript(page).getByRole("link", { name: "Backups" }).last().click();
      const thread = workbench(page).getByRole("region", { name: "Thread: Backups" });
      await expect(thread).toContainText("Step 1 of 2Wait for The disk is almost full");
      await thread.getByText("After The disk is almost full").click();
      await thread.getByRole("button", { name: "Send answer" }).click();
      await expect(thread.getByRole("region", { name: "Answered questions" })).toContainText(
        "Does it wait for The disk is almost full?After The disk is almost full",
      );
      await expect(transcript(page).getByRole("button", { name: /^From Workbench/ })).toContainText(
        "After The disk is almost full",
        { timeout: 60_000 },
      );
      await expect(workbench(page)).not.toContainText(disk);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "is its name in the small view too, where it opens the thread in the full app",
    async ({ realApp, browser }) => {
      const context = await browser.newContext();
      const app = await realApp.open({ path: "/", context });
      const page = await realApp.open({ path: "/lite", context });
      const { call, opened } = await toolsIn(page);
      const disk = await opened("The disk is almost full");
      await call("thread_update", { id: disk, text: "Twice as big now." }, /Posted e\d+ to thread/);
      const reply = transcript(page).getByText(/^tool said: Posted/);
      await expect(reply).toContainText("to thread The disk is almost full");
      await expect(transcript(page).getByRole("button", { name: /^thread_update/ })).toContainText(
        "The disk is almost full · Twice as big now.",
      );
      await page.screenshot({ path: "test-results/zz-thread-names-small.png" });

      const opens = context.waitForEvent("page");
      await reply.getByRole("link", { name: "The disk is almost full" }).first().click();
      // The harness pairs a page, not its browser: the address goes into the page that is paired.
      const address = new URL((await opens).url());
      address.search = "?linked=1";
      await app.goto(address.href);
      const thread = workbench(app).getByRole("region", {
        name: "Thread: The disk is almost full",
      });
      await expect(thread).toContainText("Twice as big now.", { timeout: 60_000 });
      // A reload of it shows what it shows by then.
      await expect.poll(() => new URL(app.url()).hash).toBe("");
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );
});
