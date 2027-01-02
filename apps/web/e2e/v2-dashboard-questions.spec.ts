import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { threadNamedIn } from "./chat-tools";
import { expect, realTest, screenshots, startNewChat } from "./real-omp";
import { LateAnswers } from "./slow-link";

/**
 * What waits for you on the dashboard (D7) on real omp: a chat asks in a Workbench thread (`thread_ask`); the dashboard
 * counts the thread, and its Workbench lists every chat's threads under the chat's name, the thread picked shown beside
 * the list, its questions answered there; the answers reach the chat from the thread. omp's own question that stops a
 * chat waits first on the dashboard, under the chat's name.
 */
const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
const transcript = (page: Page) => page.getByRole("region", { name: "Transcript" });
const questions = (page: Page) =>
  page
    .locator('[data-tour="dashboard"]')
    .getByRole("region", { name: "Waiting for you", exact: true });
const workbench = (page: Page) =>
  page.locator('[data-tour="dashboard"]').getByRole("region", { name: "Workbench", exact: true });

realTest.describe("new UI: every chat's questions on the dashboard", () => {
  realTest.setTimeout(240_000);

  realTest(
    "a thread waits in the dashboard's Workbench under its chat; picked there, its questions are answered beside the list and reach the chat",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box(page).fill(
        'call_tool thread_open {"title":"Service setup","kind":"task","text":"Set up the service"}',
      );
      await box(page).press("Enter");
      const opened = transcript(page).getByText(/tool said: Opened thread/);
      await expect(opened).toBeVisible({ timeout: 90_000 });
      const id = await threadNamedIn(opened);
      const ask = {
        id,
        questions: [
          {
            id: "db",
            type: "decide",
            header: "Database",
            question: "Which database should the app use?",
            options: [{ label: "Postgres" }, { label: "SQLite" }],
          },
          {
            id: "name",
            type: "tell",
            header: "Name",
            question: "What should the service be called?",
          },
        ],
      };
      await box(page).fill(`call_tool thread_ask ${JSON.stringify(ask)}`);
      await box(page).press("Enter");
      await expect(transcript(page).getByText(/tool said: Asked in thread/)).toBeVisible({
        timeout: 90_000,
      });

      // The dashboard's button counts what waits there: the thread.
      const button = page.getByRole("button", { name: /^Dashboard(,|$)/ });
      await expect(button).toHaveAccessibleName("Dashboard, 1 waiting for you", {
        timeout: 30_000,
      });
      await button.click();
      const board = workbench(page);
      // Under its chat's name (the chat is named by its first message).
      const group = board.getByRole("region", { name: /^Threads of call_tool thread_open/ });
      await group
        .getByRole("button", { name: /^Service setup, Open, waiting for you: 2 questions/ })
        .click();
      const thread = board.getByRole("region", { name: "Thread: Service setup" });
      const card = thread.getByRole("region", { name: "Questions: Database, Name" });
      await expect(card).toContainText("Which database should the app use?", { timeout: 30_000 });
      await board.scrollIntoViewIfNeeded();
      mkdirSync(screenshots, { recursive: true });
      await page.screenshot({ path: join(screenshots, "dashboard-workbench.png") });
      await card.getByRole("radio", { name: "Postgres" }).click();
      await card.getByRole("textbox", { name: "Your answer" }).fill("atlas");
      await card.getByRole("button", { name: "Send answers" }).click();
      await expect(thread.getByRole("region", { name: "Answered questions" })).toContainText(
        "Database: Postgres",
        { timeout: 60_000 },
      );
      await expect(button).toHaveAccessibleName("Dashboard");

      // Its button again gives the chat back.
      await button.click();
      // A notice longer than a line starts folded to its heading and one line: opened, it reads whole.
      await transcript(page)
        .getByRole("button", { name: /^From Workbench/ })
        .last()
        .click();
      await expect(transcript(page)).toContainText(
        "Thread Service setup: the person's answers to your questions:",
        { timeout: 60_000 },
      );
      await expect(transcript(page)).toContainText("Postgres");
      await expect(transcript(page)).toContainText("atlas");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "the thread the dashboard shows by itself stays unread until it is touched, and stays put while other threads move",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      const ids: string[] = [];
      for (const title of ["Older one", "Newer one"]) {
        await box(page).fill(
          `call_tool thread_open ${JSON.stringify({ title, kind: "task", text: "To do" })}`,
        );
        await box(page).press("Enter");
        const opened = transcript(page).getByText(/tool said: Opened thread/);
        await expect(opened).toHaveCount(ids.length + 1, { timeout: 90_000 });
        ids.push(await threadNamedIn(opened.last()));
      }

      const other = await realApp.open({ path: "/" });
      await other.setViewportSize({ width: 1700, height: 1000 });
      await other.getByRole("button", { name: /^Dashboard(,|$)/ }).click();
      const board = workbench(other);
      await board.scrollIntoViewIfNeeded();
      const thread = board.getByRole("region", { name: "Thread: Newer one" });
      await expect(thread.getByRole("list", { name: "Timeline" })).toContainText("To do", {
        timeout: 30_000,
      });
      await other.waitForTimeout(2_000);
      const row = (name: RegExp) => board.getByRole("button", { name });
      await expect(row(/^Newer one, Open, updated since you read it/)).toBeVisible();

      // Written in, it is read, and the words stay where they are while another thread comes first.
      const reply = thread.getByRole("textbox", { name: "Write in the thread" });
      await reply.click();
      await other.keyboard.type("Half a ");
      await expect(row(/^Newer one, Open$/)).toBeVisible();
      await box(page).fill(
        `call_tool thread_update ${JSON.stringify({ id: ids[0], text: "Moved on" })}`,
      );
      await box(page).press("Enter");
      await expect(row(/^Older one/)).toContainText("Moved on", { timeout: 60_000 });
      await other.keyboard.type("reply");
      await expect(reply).toHaveValue("Half a reply");
    },
  );

  realTest(
    "while a chat is shown the dashboard reads nothing, and it comes back as it was left",
    async ({ realApp }) => {
      const reads: string[] = [];
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: (page) => link.attach(page) });
      link.hold(({ method }) => {
        if (method.startsWith("usage")) reads.push(method);
        return false;
      });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box(page).fill("hello");
      await box(page).press("Enter");
      await expect(transcript(page).getByText("pong")).toHaveCount(1, { timeout: 90_000 });

      const button = page.getByRole("button", { name: /^Dashboard(,|$)/ });
      await button.click();
      const board = page.locator('[data-tour="dashboard"]');
      const item = board.getByRole("textbox", { name: "New to-do" });
      await item.fill("Half a thought");
      const scroller = board.locator("> div");
      await scroller.evaluate((element) => element.scrollTo({ top: 300 }));
      await expect.poll(() => reads.length).toBeGreaterThan(0);

      await button.click();
      await expect(box(page)).toBeVisible();
      // What is under way when it goes behind may still be asked for.
      await page.waitForTimeout(1_000);
      reads.length = 0;
      await box(page).fill("hello again");
      await box(page).press("Enter");
      await expect(transcript(page).getByText("pong")).toHaveCount(2, { timeout: 90_000 });
      await page.waitForTimeout(1_000);
      expect(reads).toEqual([]);

      await button.click();
      await expect(item).toHaveValue("Half a thought");
      await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBe(300);
      await expect.poll(() => reads.length).toBeGreaterThan(0);
    },
  );

  realTest(
    "omp's question that stops a chat waits on the dashboard too, under the chat's name; answered there, the chat goes on",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box(page).fill("ask_user");
      await box(page).press("Enter");
      const inChat = page.getByRole("dialog", { name: "The chat's questions", exact: true });
      await expect(inChat).toBeVisible({ timeout: 60_000 });

      const button = page.getByRole("button", { name: /^Dashboard(,|$)/ });
      await expect(button).toHaveAccessibleName("Dashboard, 1 waiting for you", {
        timeout: 30_000,
      });
      await button.click();
      // The chat's section ("Questions from <its name>"), not the card in it.
      const chat = questions(page).getByRole("region", { name: /^Questions from / });
      await expect(chat).toHaveCount(1, { timeout: 30_000 });
      const card = chat.getByRole("region", { name: "The chat's questions", exact: true });
      await card.getByRole("radio", { name: "Postgres" }).click();
      await card.getByRole("button", { name: "Submit" }).click();
      await expect(chat).toHaveCount(0, { timeout: 30_000 });
      await expect(button).toHaveAccessibleName("Dashboard", { timeout: 30_000 });
      // The chat's own card closed with it, and omp took the answer.
      await expect(inChat).toHaveCount(0);
      await expect(page.getByText(/^tool said: /).last()).toContainText("Postgres", {
        timeout: 60_000,
      });
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a card of several questions stands on the dashboard as one row, which opens on the card and keeps what was filled in",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box(page).fill("ask_six");
      await box(page).press("Enter");
      await expect(page.getByRole("dialog", { name: "The chat's questions" })).toBeVisible({
        timeout: 60_000,
      });
      await page.getByRole("button", { name: /^Dashboard(,|$)/ }).click();
      const row = questions(page).getByRole("button", { name: /6 questions$/ });
      await expect(row).toHaveAttribute("aria-expanded", "false", { timeout: 30_000 });
      const card = questions(page).getByRole("region", { name: "The chat's questions" });
      await expect(card).toHaveCount(0);
      await row.click();
      await card.getByRole("radio", { name: "That way" }).first().click();
      await row.click();
      await expect(card).toBeHidden();
      await row.click();
      await expect(card.getByRole("radio", { name: "That way" }).first()).toBeChecked();
      expect(realApp.problems).toEqual([]);
    },
  );
});
