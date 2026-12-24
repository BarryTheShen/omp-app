import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";
import { LateAnswers } from "./slow-link";

/**
 * The message boxes over a slow link: once Send is pressed the box is yours again, and no answer that comes seconds later
 * touches what is typed since. The owner lost text to it (Dec 22): the panel opened the thread he had just sent, taking
 * the box away from under the next one.
 */
const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const transcript = (page: Page) => page.getByRole("region", { name: "Transcript" });
const workbench = (page: Page) =>
  page
    .getByRole("complementary", { name: "Side panel" })
    .getByRole("tabpanel", { name: "Workbench" });
const compose = (page: Page) =>
  workbench(page).getByRole("textbox", { name: "Message the Workbench" });
const row = (page: Page, title: string) =>
  workbench(page).getByRole("list", { name: "Thread list" }).getByText(title);

/** A new chat with its Workbench open. */
async function openWorkbench(page: Page): Promise<void> {
  await startNewChat(page);
  await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
  await box(page).fill("hello");
  await box(page).press("Enter");
  await expect(transcript(page).getByText("pong")).toBeVisible({ timeout: 90_000 });
  await page
    .getByRole("navigation", { name: "Side panel" })
    .getByRole("button", { name: "Workbench", exact: true })
    .click();
  await expect(compose(page)).toBeVisible();
}

realTest.describe("message boxes on a slow link", () => {
  realTest.setTimeout(240_000);

  realTest(
    "Workbench: the next message is typed and sent while the first is on its way, and nothing takes the box away",
    async ({ realApp }) => {
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: link.attach });
      await openWorkbench(page);
      const field = compose(page);

      link.hold((call) => call.port === "A0.threads" && call.method === "open");
      await field.fill("First thing to fix");
      await field.press("Enter");
      await expect(field).toHaveValue("");
      // Sent as well, while the first one's answer still waits.
      await field.fill("Second thing to fix");
      await field.press("Enter");
      await expect(field).toHaveValue("");
      await field.pressSequentially("Third, still being ty");
      await expect.poll(() => link.waiting, { timeout: 30_000 }).toBe(2);

      link.release();
      await expect(row(page, "First thing to fix")).toBeVisible({ timeout: 30_000 });
      await expect(row(page, "Second thing to fix")).toBeVisible({ timeout: 30_000 });
      // The answers came: the list stays, and the typing goes on where it was.
      await page.waitForTimeout(1_000);
      await expect(field).toBeFocused();
      await field.pressSequentially("ped");
      await expect(field).toHaveValue("Third, still being typed");

      // With nothing typed since, the new thread opens as before, when its answer is quick (`OPENS_WITHIN_MS`): sent
      // again when a busy machine's was not.
      await expect(async () => {
        await field.fill("Fourth thing");
        await field.press("Enter");
        await expect(
          workbench(page).getByRole("region", { name: "Thread: Fourth thing" }),
        ).toBeVisible({ timeout: 10_000 });
      }).toPass({ timeout: 90_000 });
    },
  );

  realTest(
    "Workbench: the kept text is in the box at once when it opens again, not once the server has answered",
    async ({ realApp }) => {
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: link.attach });
      await openWorkbench(page);
      await compose(page).fill("A thread to read");
      await compose(page).press("Enter");
      const thread = workbench(page).getByRole("region", { name: "Thread: A thread to read" });
      // It opens by itself when its answer is quick, which a busy machine's may not be.
      await expect(async () => {
        if (!(await thread.isVisible()))
          await row(page, "A thread to read").click({ timeout: 5_000 });
        await expect(thread).toBeVisible({ timeout: 5_000 });
      }).toPass({ timeout: 60_000 });
      await thread.getByRole("button", { name: "Threads", exact: true }).click();
      await compose(page).fill("Not finished yet");

      link.hold((call) => call.port === "A1.draftStore" && call.method === "get");
      await row(page, "A thread to read").click();
      await expect(thread).toBeVisible();
      await thread.getByRole("button", { name: "Threads", exact: true }).click();
      await expect(compose(page)).toHaveValue("Not finished yet", { timeout: 2_000 });
      await compose(page).press("End");
      await compose(page).pressSequentially(", now it is");
      link.release();
      await page.waitForTimeout(1_000);
      await expect(compose(page)).toHaveValue("Not finished yet, now it is");
    },
  );

  realTest(
    "a new thread shows from Send on, marked as on its way, also opened, and becomes the server's once that answers",
    async ({ realApp }) => {
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: link.attach });
      await openWorkbench(page);
      link.stall();
      await compose(page).fill("Threads are slow\nThey take a minute.");
      await compose(page).press("Enter");
      await expect(compose(page)).toHaveValue("");
      const going = workbench(page)
        .getByRole("list", { name: "Thread list" })
        .getByRole("listitem")
        .filter({ hasText: "Threads are slow" });
      await expect(going).toContainText("Sending…", { timeout: 2_000 });
      await going.getByRole("button", { name: /^Threads are slow, / }).click();
      const thread = workbench(page).getByRole("region", { name: "Thread: Threads are slow" });
      const timeline = thread.getByRole("list", { name: "Timeline" });
      await expect(timeline).toContainText("They take a minute.");
      await expect(timeline).toContainText("Sending…");
      // What is written in it meanwhile is on its way too, and none of it is lost or moved when the answers come.
      const reply = thread.getByRole("textbox", { name: "Write in the thread" });
      await reply.fill("On every page.");
      await reply.press("Enter");
      await expect(timeline.getByText("On every page.")).toBeVisible();
      await reply.fill("still typing");
      link.release();
      await expect(timeline).not.toContainText("Sending…", { timeout: 30_000 });
      await expect(timeline.getByText("On every page.")).toHaveCount(1);
      await expect(reply).toHaveValue("still typing");
      await thread.getByRole("button", { name: "Threads", exact: true }).click();
      await expect(going).toHaveCount(1);
      await expect(going).not.toContainText("Sending…");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a thread's reply box: a second reply goes while the first is on its way, and what is typed since stays",
    async ({ realApp }) => {
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: link.attach });
      await openWorkbench(page);
      await compose(page).fill("A thread to answer");
      await compose(page).press("Enter");
      const thread = workbench(page).getByRole("region", { name: "Thread: A thread to answer" });
      const reply = thread.getByRole("textbox", { name: "Write in the thread" });
      await expect(reply).toBeVisible({ timeout: 30_000 });

      link.hold((call) => call.port === "A0.threads" && call.method === "message");
      for (const words of ["one more thing", "and another"]) {
        await reply.fill(words);
        await reply.press("Enter");
        await expect(reply).toHaveValue("");
      }
      await reply.pressSequentially("a third");
      await expect.poll(() => link.waiting, { timeout: 30_000 }).toBe(2);
      link.release();
      const timeline = thread.getByRole("list", { name: "Timeline" });
      await expect(timeline.getByText("one more thing")).toBeVisible({ timeout: 30_000 });
      await expect(timeline.getByText("and another")).toBeVisible();
      await expect(reply).toHaveValue("a third");
    },
  );

  realTest(
    "the chat's box: a second message goes while the first is on its way, and what is typed since stays",
    async ({ realApp }) => {
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: link.attach });
      await openWorkbench(page);

      link.hold(
        (call) =>
          call.port === "A0.chatSession" &&
          call.method === "request" &&
          call.args.method === "prompt",
      );
      for (const words of ["message number one", "message number two"]) {
        await box(page).fill(words);
        await box(page).press("Enter");
        await expect(box(page)).toHaveValue("");
      }
      await box(page).pressSequentially("number three, not s");
      await expect.poll(() => link.waiting, { timeout: 30_000 }).toBe(2);
      link.release();
      for (const words of ["message number one", "message number two"])
        await expect(transcript(page).getByText(words)).toBeVisible({ timeout: 90_000 });
      await box(page).pressSequentially("ent");
      await expect(box(page)).toHaveValue("number three, not sent");
    },
  );
});
