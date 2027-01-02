import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { threadNamedIn } from "./chat-tools";
import { expect, realTest, screenshots, startNewChat } from "./real-omp";

/**
 * A thread is read from top to bottom, on real omp: an answer stands where it was given and not over what was written
 * before it, and updates that were read and replaced are one line when the thread is opened again.
 */
const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const transcript = (page: Page) => page.getByRole("region", { name: "Transcript" });
const panel = (page: Page) =>
  page
    .getByRole("complementary", { name: "Side panel" })
    .getByRole("tabpanel", { name: "Workbench" });
/** The timeline's rows from top to bottom, each by its entry's id. */
const rows = (thread: Locator): Promise<(string | null)[]> =>
  thread
    .getByRole("list", { name: "Timeline" })
    .locator("> li")
    .evaluateAll((all) => all.map((row) => row.getAttribute("data-entry")));

realTest.describe("a thread from top to bottom", () => {
  realTest.setTimeout(300_000);

  realTest("answers stand where they were given, and read updates fold", async ({ realApp }) => {
    mkdirSync(screenshots, { recursive: true });
    const page = await realApp.open({ path: "/" });
    await page.setViewportSize({ width: 1500, height: 950 });
    await startNewChat(page);
    await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
    const call = async (tool: string, args: unknown, answer: RegExp): Promise<Locator> => {
      await box(page).fill(`call_tool ${tool} ${JSON.stringify(args)}`);
      await box(page).press("Enter");
      const said = transcript(page).getByText(answer).last();
      await expect(said).toBeVisible({ timeout: 90_000 });
      return said;
    };
    const opened = /tool said: Opened thread The move/;
    const id = await threadNamedIn(
      await call(
        "thread_open",
        { title: "The move", kind: "task", text: "Plan the move." },
        opened,
      ),
    );
    const update = (text: string, entry: number, more = {}) =>
      call(
        "thread_update",
        { id, text, ...more },
        new RegExp(`tool said: Posted e${entry} to thread`),
      );
    const question = { id: "day", type: "decide", question: "Which day?" };
    const options = [{ label: "Friday" }, { label: "Monday" }];
    await call(
      "thread_ask",
      { id, questions: [{ ...question, options }] },
      /tool said: Asked in thread/,
    );
    // (One that comes within five seconds of its question was written with it, and stands before it.)
    await page.waitForTimeout(5_500);
    await update("The van is booked for both days.", 3);

    await page
      .getByRole("navigation", { name: "Side panel" })
      .getByRole("button", { name: /^Workbench/ })
      .click();
    const row = panel(page).getByRole("button", { name: /^The move, Open/ });
    await row.click();
    const thread = panel(page).getByRole("region", { name: "Thread: The move" });
    await expect(thread.getByText("The van is booked for both days.")).toBeVisible();
    expect(await rows(thread)).toEqual(["e1", "e2", "e3"]);

    // The answer comes after what was written before it; the question leads there.
    await thread.getByRole("radio", { name: "Friday" }).click();
    await thread.getByRole("button", { name: "Send answer" }).click();
    const given = thread.getByRole("region", { name: "Answered questions" });
    await expect(given).toContainText("Friday", { timeout: 30_000 });
    expect(await rows(thread)).toEqual(["e1", "e2", "e3", "e5"]);
    await expect(thread.locator('[data-entry="e2"]')).toContainText(
      "asked “Which day?”. Answered below",
    );
    await expect(thread.locator('[data-entry="e5"]')).toContainText("You");

    for (const [at, text] of [
      "The boxes are here.",
      "The keys are here.",
      "The lift is booked.",
    ].entries())
      await update(`${text}\n\n${"More of it.\n\n".repeat(12)}`, 6 + at);
    await update("All is ready.", 9, { quotes: [{ thread: id, entry: "e4" }] });
    await expect(thread.getByText("All is ready.")).toBeVisible();
    // Nothing folds while one looks.
    expect(await rows(thread)).toEqual(["e1", "e2", "e3", "e5", "e6", "e7", "e8", "e9"]);
    await page.screenshot({ path: join(screenshots, "thread-order.png") });

    await thread.getByRole("button", { name: "Threads" }).click();
    await row.click();
    await expect(thread.getByText("All is ready.")).toBeVisible();
    await expect
      .poll(() => rows(thread))
      .toEqual(["e1", "e2", "e3", "e5", "e6", "earlier-e7", "e9"]);
    await page.screenshot({ path: join(screenshots, "thread-order-folded.png") });
    const fold = thread.getByRole("button", { name: "2 earlier updates" });
    await fold.click();
    await expect(thread.getByText("The keys are here.")).toBeVisible();
    await expect(fold).toHaveAttribute("aria-expanded", "true");
    await fold.click();
    await expect(thread.getByText("The keys are here.")).toHaveCount(0);
    // What comes while it is open takes nothing away, also where all of it was read.
    await update("The van is on its way.", 10);
    await expect(thread.getByText("The van is on its way.")).toBeVisible();
    expect(await rows(thread)).toEqual(["e1", "e2", "e3", "e5", "e6", "earlier-e7", "e9", "e10"]);

    // The reference to the answer shows the words, and they lead to it.
    const last = thread.locator('[data-entry="e9"]');
    await last.getByRole("button", { name: /^You, / }).click();
    await expect(last).toContainText("You answered “Which day?”");
    await page.screenshot({ path: join(screenshots, "thread-order-reference.png") });
    await last.getByRole("button", { name: /You answered/ }).click();
    await expect(given).toBeInViewport({ timeout: 30_000 });
    await thread.getByRole("button", { name: "Answered below" }).click();
    await expect(given).toBeInViewport();
    await expect(thread.locator('[data-entry="e5"]')).toBeFocused();
    expect(realApp.problems).toEqual([]);
  });
});
