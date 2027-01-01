import { mkdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { toolsOf } from "./chat-tools";
import { expect, realTest, screenshots } from "./real-omp";

/**
 * Each question a chat asks says what it needs of the person, on real omp: something to decide, something only they know,
 * or something they have to do first. The dashboard sorts them so, a click opens the thread at the question, and what the
 * person has to do themselves is in no counter. They can say that a question needs something else, and it stays. A
 * choice its chat gave a time goes ahead by itself then, unless the person has it wait.
 */
const board = (page: Page, name: string) =>
  page.locator('[data-tour="dashboard"]').getByRole("region", { name, exact: true });
const dashboard = (page: Page) => page.getByRole("button", { name: /^Dashboard(,|$)/ });

realTest.describe("new UI: what each question needs of the person", () => {
  realTest.setTimeout(300_000);

  realTest(
    "sorted on the dashboard, opened at the question in its thread, and said to need something else",
    async ({ realApp, browser }) => {
      mkdirSync(screenshots, { recursive: true });
      const page = await realApp.open({ path: "/" });
      await page.setViewportSize({ width: 1600, height: 1000 });
      const { call, opened } = await toolsOf(page);
      const plan = await opened("Plan");
      const sides = [{ label: "Before" }, { label: "After" }];
      const choice = (at: number) => ({
        id: `choice-${at}`,
        type: "decide",
        question: `Choice ${at}: before the release or after it?`,
        options: sides,
      });
      // Without a type the chat is told to say one, and nothing is asked.
      const untyped = { id: plan, questions: [{ ...choice(0), type: undefined }] };
      await call("thread_ask", untyped, /Validation failed for tool "thread_ask"/);
      const seven = { id: plan, questions: [1, 2, 3, 4, 5, 6, 7].map(choice) };
      await call("thread_ask", seven, /Asked in thread/);
      const check = await opened("Phone check");
      const two = {
        id: check,
        questions: [
          { id: "name", type: "tell", header: "Name", question: "What is your phone called?" },
          {
            id: "ring",
            type: "do",
            header: "Ring",
            question: "Does it ring on your own phone?",
            context: "Open the app, lock the phone and wait for a minute.",
            options: [{ label: "It rings" }, { label: "It does not" }],
          },
        ],
      };
      await call("thread_ask", two, /Asked in thread/);
      // Words behind the questions, so that the thread's end is not where they are.
      const long = Array.from({ length: 40 }, (_, at) => `Step ${at + 1} of what was done.`);
      await call("thread_update", { id: check, text: long.join("\n\n") }, /Posted/);

      await expect(dashboard(page)).toHaveAccessibleName("Dashboard, 2 waiting for you", {
        timeout: 30_000,
      });
      await dashboard(page).click();
      const workbench = board(page, "Workbench");
      const row = (name: string) => workbench.getByRole("button", { name });
      await expect(
        row("Phone check, Open, waiting for you: 1 question, 1 for you to do"),
      ).toBeVisible({ timeout: 30_000 });

      const sorted = board(page, "Questions in threads");
      await sorted.scrollIntoViewIfNeeded();
      const group = (name: string) => sorted.getByRole("region", { name, exact: true });
      await expect(group("Decision").getByRole("listitem")).toHaveCount(5, { timeout: 30_000 });
      await expect(group("Information").getByRole("listitem")).toHaveCount(1);
      await expect(group("Action").getByRole("listitem")).toHaveCount(1);
      await page.screenshot({ path: join(screenshots, "question-types-dashboard.png") });
      await group("Decision").getByRole("button", { name: "Show 2 more" }).click();
      await expect(group("Decision").getByRole("listitem")).toHaveCount(7);

      // A click opens its thread at the question, though much was written after it.
      await group("Action")
        .getByRole("button", { name: /^Does it ring on your own phone\?/ })
        .click();
      const thread = workbench.getByRole("region", { name: "Thread: Phone check" });
      const question = (name: string) => thread.getByRole("region", { name: `Question: ${name}` });
      await expect(question("Name")).toBeInViewport({ timeout: 30_000 });
      const mark = (name: string) =>
        question(name).getByRole("button", { name: /^Required from you: / });
      await expect(mark("Ring")).toHaveAccessibleName("Required from you: Action");
      await mark("Name").click();
      const menu = page.getByRole("menu");
      await expect(menu).toContainText(
        "Something you have to do before you can answer. Not asked one by one.",
      );
      await page.screenshot({ path: join(screenshots, "question-types-card.png") });
      await menu.getByRole("menuitemradio", { name: /^Action/ }).click();

      // Nothing in it is left to answer here: the thread is out of the number, and its row says why it still waits.
      await expect(mark("Name")).toHaveAccessibleName("Required from you: Action");
      await expect(dashboard(page)).toHaveAccessibleName("Dashboard, 1 waiting for you");
      await expect(row("Phone check, Open, waiting for you: 2 for you to do")).toBeVisible();
      await expect(group("Action").getByRole("listitem")).toHaveCount(2);
      await expect(group("Information")).toHaveCount(0);

      // On the server too: another window has it, at a phone's width.
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      });
      const phone = await realApp.open({ path: "/", context });
      await phone.getByRole("button", { name: "Chats", exact: true }).tap();
      await expect(dashboard(phone)).toHaveAccessibleName("Dashboard, 1 waiting for you", {
        timeout: 60_000,
      });
      await dashboard(phone).tap();
      const small = board(phone, "Questions in threads");
      await small.scrollIntoViewIfNeeded();
      const doing = small.getByRole("region", { name: "Action", exact: true });
      await expect(doing.getByRole("listitem")).toHaveCount(2, { timeout: 30_000 });
      await phone.screenshot({ path: join(screenshots, "question-types-phone.png") });
      await doing.getByRole("button", { name: "Required from you: Action" }).first().tap();
      await phone.getByRole("menuitemradio", { name: /^Information/ }).tap();
      await expect(doing.getByRole("listitem")).toHaveCount(1);
      await expect(dashboard(page)).toHaveAccessibleName("Dashboard, 2 waiting for you");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a choice that can be taken back goes ahead by itself when nobody answers in time, unless it is to wait",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await page.setViewportSize({ width: 1600, height: 1000 });
      const { call, opened } = await toolsOf(page);
      const id = await opened("Tidy up");
      const choice = (header: string) => ({
        id: header.toLowerCase(),
        type: "decide",
        header,
        question: `The old ${header.toLowerCase()}: move them away?`,
        options: [{ label: "Move them" }, { label: "Leave them" }],
        recommended: 0,
        after: "24h",
        undo: "They go back from the folder archive.",
      });
      const two = { id, questions: [choice("Logs"), choice("Tapes")] };
      await call("thread_ask", two, /logs goes ahead with "Move them"/);

      const onDashboard = async (from: Page) => {
        const sorted = board(from, "Questions in threads");
        await sorted.scrollIntoViewIfNeeded();
        const rows = sorted.getByRole("listitem");
        const thread = board(from, "Workbench").getByRole("region", { name: "Thread: Tidy up" });
        const question = (name: string) =>
          thread.getByRole("region", { name: `Question: ${name}` });
        return { rows, thread, question };
      };
      await dashboard(page).click();
      const { rows, question } = await onDashboard(page);
      await expect(rows).toHaveCount(2, { timeout: 30_000 });
      await expect(rows.first()).toContainText("continues tomorrow");
      await rows.first().getByRole("button").first().click();
      await expect(question("Logs")).toContainText(
        /Continues with “Move them” tomorrow .+ unless you answer\. To undo: They go back from the folder archive\./,
        { timeout: 30_000 },
      );
      const wait = (name: string) =>
        question(name).getByRole("button", { name: "Wait for my answer", exact: true });
      await page.screenshot({ path: join(screenshots, "question-clock-card.png") });
      await wait("Tapes").click();
      await expect(wait("Tapes")).toHaveCount(0);
      await expect(wait("Logs")).toBeVisible();

      // A day later, over a restart of the server: the file says so, and the chat went on with the other.
      const file = join(realApp.appDataDir, "threads", "question-clocks.json");
      const clocks = async (): Promise<{ question: string }[]> =>
        JSON.parse(await readFile(file, "utf8"));
      // The button goes at the press, the file has it once the server does.
      await expect
        .poll(async () => (await clocks()).map((clock) => clock.question))
        .toEqual(["logs"]);
      const past = (await clocks()).map((clock) => ({ ...clock, at: Date.now() - 1_000 }));
      await writeFile(file, JSON.stringify(past));
      const context = page.context();
      await page.close();
      await realApp.restartServer();
      const later = await realApp.open({ path: "/", context });
      await later.setViewportSize({ width: 1600, height: 1000 });
      // It opens where the last page was: on the dashboard.
      const after = await onDashboard(later);
      await expect(after.rows).toHaveCount(1, { timeout: 60_000 });
      await expect(after.rows.first()).not.toContainText("Continues with");
      await after.rows.first().getByRole("button").first().click();
      const gone = after.thread.getByRole("region", { name: "Answered questions" });
      await expect(gone).toContainText("Continued without answer", { timeout: 30_000 });
      await expect(gone).toContainText("Move them");
      await expect(gone).toContainText(
        "Continued without an answer. To undo this: They go back from the folder archive.",
      );
      await expect(after.question("Tapes")).toBeVisible();
      await later.screenshot({ path: join(screenshots, "question-clock-went.png") });
      expect(realApp.problems).toEqual([]);
    },
  );
});
