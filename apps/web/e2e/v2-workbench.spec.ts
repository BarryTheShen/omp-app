import { mkdirSync } from "node:fs";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Page } from "@playwright/test";
import { expectInNotices } from "./notices";
import { expect, realTest, screenshots, startNewChat } from "./real-omp";
import { LateAnswers } from "./slow-link";

/**
 * Workbench (threads, one per piece of work) in the new UI on real omp: the agent opens a thread and asks in it with
 * its `thread_*` tools; the rail counts what waits on you; the panel lists the thread under Open; you answer in the
 * thread and the chat gets the answers as a notice from Workbench. A thread you open goes to the chat you pick, as a
 * notice, and what you write in it too; another page follows it live.
 */

// The chat's own box: "Message the Workbench" is another box once the panel is open.
const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const transcript = (page: Page) => page.getByRole("region", { name: "Transcript" });
const rail = (page: Page) => page.getByRole("navigation", { name: "Side panel" });
const workbench = (page: Page) =>
  page
    .getByRole("complementary", { name: "Side panel" })
    .getByRole("tabpanel", { name: "Workbench" });

async function send(page: Page, text: string): Promise<void> {
  await box(page).fill(text);
  await box(page).press("Enter");
}

realTest.describe("Workbench", () => {
  realTest.setTimeout(240_000);

  realTest(
    "the agent opens a thread and asks in it; you answer in Workbench, and the chat gets the answers from the thread",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(
        page,
        'call_tool thread_open {"title":"Slow new chat","kind":"bug","text":"It takes **30 s** to list"}',
      );
      const opened = transcript(page).getByText(/tool said: Opened thread [a-z0-9]+/);
      await expect(opened).toBeVisible({ timeout: 90_000 });
      const id = /Opened thread ([a-z0-9]+)/.exec((await opened.textContent()) ?? "")?.[1] ?? "";
      expect(id).not.toBe("");
      await send(
        page,
        `call_tool thread_ask ${JSON.stringify({
          id,
          questions: [
            {
              id: "order",
              type: "decide",
              header: "Order",
              question: "Build it before or after?",
              options: [{ label: "Before" }, { label: "After" }],
              recommended: 1,
            },
            { id: "change", type: "tell", question: "Anything to change?" },
          ],
        })}`,
      );
      await expect(transcript(page).getByText(/tool said: Asked in thread/)).toBeVisible({
        timeout: 90_000,
      });

      // The rail counts the thread that waits on you; the panel opens on Open, which counts it.
      await rail(page).getByRole("button", { name: "Workbench, 1 waiting for you" }).click();
      const panel = workbench(page);
      await expect(panel.getByRole("tab", { name: "Open 1" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await panel
        .getByRole("button", { name: "Slow new chat, Open, waiting on you: 2 questions" })
        .click();
      const thread = panel.getByRole("region", { name: "Thread: Slow new chat" });
      await expect(thread.getByRole("list", { name: "Timeline" })).toContainText(
        "It takes 30 s to list",
      );

      const card = thread.getByRole("region", { name: "Questions: Order, Anything to change?" });
      await expect(card.getByRole("radio", { name: "After" })).toBeChecked();
      const sendAnswers = card.getByRole("button", { name: "Send 1 answer now" });
      await expect(sendAnswers).toBeEnabled();
      const ownAnswer = card.getByRole("textbox", { name: "Your answer", exact: true });
      await ownAnswer.fill("Keep it small");
      await card.getByRole("button", { name: "Add a note" }).first().click();
      await card
        .getByRole("textbox", { name: "Note on your answer" })
        .fill("Only if it stays quick");
      // Half an answer is kept: going back to the list and opening the thread again finds it.
      await thread.getByRole("button", { name: "Threads" }).click();
      // In the list, a thread that waits on you has its mark lit amber, and so does Workbench's button.
      await expect(
        panel.getByRole("button", { name: /^Slow new chat, Open/ }).locator('[data-lit="waits"]'),
      ).toBeVisible();
      mkdirSync(screenshots, { recursive: true });
      await page.screenshot({ path: join(screenshots, "workbench-waits-dark.png") });
      await panel.getByRole("button", { name: /^Slow new chat, Open/ }).click();
      await expect(ownAnswer).toHaveValue("Keep it small");
      await expect(card.getByRole("textbox", { name: "Note on your answer" })).toHaveValue(
        "Only if it stays quick",
      );
      mkdirSync(screenshots, { recursive: true });
      await page.screenshot({ path: join(screenshots, "workbench-ask-dark.png") });
      await card.getByRole("button", { name: "Send answers" }).click();

      // The chat gets both answers together, as a notice from Workbench, never as the person's message.
      await expect(transcript(page).getByText("From Workbench")).toBeVisible({ timeout: 60_000 });
      // A notice starts folded to its heading and one line: the thread's title and the start of what was written.
      await expect(
        transcript(page)
          .getByRole("button", { name: /^From Workbench.*Slow new chat/ })
          .last(),
      ).toHaveAttribute("aria-expanded", "false");
      await expectInNotices(
        transcript(page),
        `Thread ${id} "Slow new chat": the person's answers to your questions:`,
      );
      await expectInNotices(transcript(page), "Keep it small");
      const answered = thread.getByRole("region", { name: "Answered questions" });
      await expect(answered).toContainText("Answered");
      await expect(answered).toContainText("Order: After");
      // The note sent with an answer is on the receipt too.
      await expect(answered).toContainText("Note: Only if it stays quick");
      // Answered: the thread waits on nobody, so it has no "Waiting on you" label.
      await thread.getByRole("button", { name: "Threads" }).click();
      await expect(panel.getByRole("button", { name: "Slow new chat, Open" })).toBeVisible();
      await panel.getByRole("button", { name: "Slow new chat, Open" }).click();
      // The answers show in their card; the timeline holds the thread's opening and its ask, no empty rows.
      await expect(
        thread.getByRole("list", { name: "Timeline" }).getByRole("listitem"),
      ).toHaveCount(2);
      await expect(
        rail(page).getByRole("button", { name: "Workbench", exact: true }),
      ).toBeVisible();

      await page
        .getByRole("group", { name: "Theme" })
        .getByRole("button", { name: "Light" })
        .click();
      await page.screenshot({ path: join(screenshots, "workbench-answered-light.png") });
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "sending the answers that are ready leaves what is written for the other questions",
    async ({ realApp }) => {
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: link.attach });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(page, 'call_tool thread_open {"title":"Two questions","kind":"task","text":"-"}');
      const opened = transcript(page).getByText(/tool said: Opened thread [a-z0-9]+/);
      await expect(opened).toBeVisible({ timeout: 90_000 });
      const id = /Opened thread ([a-z0-9]+)/.exec((await opened.textContent()) ?? "")?.[1] ?? "";
      await send(
        page,
        `call_tool thread_ask ${JSON.stringify({
          id,
          questions: [
            {
              id: "order",
              type: "decide",
              header: "Order",
              question: "Before or after?",
              options: [{ label: "Before" }, { label: "After" }],
              recommended: 1,
            },
            { id: "change", type: "tell", header: "Change", question: "Anything to change?" },
          ],
        })}`,
      );
      await rail(page).getByRole("button", { name: "Workbench, 1 waiting for you" }).click();
      const panel = workbench(page);
      await panel.getByRole("button", { name: /^Two questions, Open/ }).click();
      const thread = panel.getByRole("region", { name: "Thread: Two questions" });
      const card = thread.getByRole("region", { name: /^Questions: / });
      const written = card.getByRole("textbox", { name: "Your answer", exact: true });
      // On a slow line the answer is on its way for seconds, in which the next one is written.
      link.hold((call) => call.port === "A0.threads" && call.method === "sendAnswers");
      await card.getByRole("button", { name: "Send 1 answer now" }).click();
      await expect.poll(() => link.waiting).toBe(1);
      await written.fill("Keep it small");
      link.release();
      await expect(thread.getByRole("region", { name: "Questions: Change" })).toBeVisible();
      await expect(card.getByRole("button", { name: "Send answers" })).toBeEnabled();
      await expect(written).toHaveValue("Keep it small");
      await thread.getByRole("button", { name: "Threads" }).click();
      await panel.getByRole("button", { name: /^Two questions, Open/ }).click();
      await expect(written).toHaveValue("Keep it small");
    },
  );

  realTest(
    "New thread sends at the press: the thread is in the list on its way, the form is empty again, and nothing jumps",
    async ({ realApp }) => {
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: (page) => link.attach(page) });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(page, "hello");
      await expect(transcript(page).getByText("pong")).toBeVisible({ timeout: 90_000 });
      await rail(page).getByRole("button", { name: "Workbench", exact: true }).click();
      const panel = workbench(page);
      await panel.getByRole("button", { name: "New thread" }).click();
      const form = panel.getByRole("region", { name: "New thread" });
      await form.getByRole("textbox", { name: "Title" }).fill("Late one");
      link.hold((call) => call.port === "A0.threads" && call.method === "open");
      await form.getByRole("button", { name: "Open the thread" }).click();
      const row = panel.getByRole("button", { name: /^Late one, Open/ });
      await expect(row).toBeVisible();
      await expect.poll(() => link.waiting).toBeGreaterThan(0);
      await panel.getByRole("button", { name: "New thread" }).click();
      await expect(form.getByRole("textbox", { name: "Title" })).toHaveValue("");
      await form.getByRole("textbox", { name: "Title" }).fill("The next one");
      link.release();
      // The answer is in once the row says when it moved, and the form being written stays.
      await expect(form.getByRole("textbox", { name: "Title" })).toHaveValue("The next one");
      await panel.getByRole("button", { name: "Threads" }).click();
      await expect(panel.getByText("Sending…")).toHaveCount(0);
      await expect(row).toHaveCount(1);
    },
  );

  realTest(
    "a glance at another panel loses neither the place in a thread nor the list's search",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      const long = Array.from({ length: 30 }, (_, line) => `Line ${line}`).join("\n\n");
      await send(
        page,
        `call_tool thread_open ${JSON.stringify({ title: "Long one", kind: "task", text: long })}`,
      );
      const opened = transcript(page).getByText(/tool said: Opened thread [a-z0-9]+/);
      await expect(opened).toBeVisible({ timeout: 90_000 });
      const id = /Opened thread ([a-z0-9]+)/.exec((await opened.textContent()) ?? "")?.[1];
      await send(page, `call_tool thread_update ${JSON.stringify({ id, text: long })}`);
      const button = (name: string) => rail(page).getByRole("button", { name });
      await button("Workbench").click();
      const panel = workbench(page);
      const search = panel.getByLabel("Search threads");
      await search.fill("long");
      await panel.getByRole("button", { name: /^Long one, Open/ }).click();
      const timeline = panel.getByRole("list", { name: "Timeline" });
      await expect(timeline.getByText("Line 29")).toHaveCount(2, { timeout: 60_000 });
      const top = () =>
        timeline.evaluate((list) => {
          let at: HTMLElement | null = list as HTMLElement;
          while (at !== null && at.scrollHeight <= at.clientHeight + 1) at = at.parentElement;
          return at?.scrollTop ?? -1;
        });
      await timeline.hover();
      await page.mouse.wheel(0, -500);
      await page.waitForTimeout(500);
      const left = await top();
      expect(left).toBeGreaterThan(100);

      await button("Usage").click();
      await expect(timeline).toHaveCount(0);
      await button("Workbench").click();
      await expect(timeline).toBeVisible();
      await expect.poll(async () => Math.abs((await top()) - left)).toBeLessThan(3);
      await panel.getByRole("button", { name: "Threads" }).click();
      await expect(search).toHaveValue("long");
    },
  );

  realTest(
    "a thread you open is this chat's: the chat gets it as a notice, another page in the chat follows it live, and another chat's Workbench has its own list",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(page, "hello");
      await expect(transcript(page).getByText("pong")).toBeVisible({ timeout: 90_000 });

      await rail(page).getByRole("button", { name: "Workbench", exact: true }).click();
      const panel = workbench(page);
      await expect(panel).toContainText("No open threads.");
      await panel.getByRole("button", { name: "New thread" }).click();
      const form = panel.getByRole("region", { name: "New thread" });
      await form.getByRole("textbox", { name: "Title" }).fill("Relay test");
      await form.getByRole("radio", { name: "Feature" }).click();
      await form
        .getByRole("textbox", { name: "Details (optional)" })
        .fill("Drive the laptop's browser");
      await expect(form.getByRole("radiogroup", { name: "It goes to" })).toHaveCount(0);
      await form.getByRole("button", { name: "Open the thread" }).click();
      const thread = panel.getByRole("region", { name: "Thread: Relay test" });
      await expect(thread).toBeVisible();
      await expect(transcript(page).getByText("From Workbench")).toBeVisible({ timeout: 60_000 });
      await expectInNotices(
        transcript(page),
        '"Relay test" (feature), opened by the person for this chat:',
      );

      // Another page, in the same chat: its Workbench shows the thread.
      const other = await realApp.open({ path: "/" });
      await other
        .getByRole("navigation", { name: "Chats" })
        .getByRole("button", { name: /^hello/ })
        .click();
      // The chat answered twice by now (hello, then the thread's notice): its transcript has a pong.
      await expect(transcript(other).getByText("pong").first()).toBeVisible({ timeout: 60_000 });
      await rail(other).getByRole("button", { name: "Workbench", exact: true }).click();
      const otherPanel = workbench(other);
      await otherPanel.getByRole("button", { name: "Relay test, Open" }).click();
      const otherThread = otherPanel.getByRole("region", { name: "Thread: Relay test" });
      await expect(otherThread.getByRole("list", { name: "Timeline" })).toContainText(
        "Drive the laptop's browser",
      );

      await thread.getByRole("textbox", { name: "Write in the thread" }).fill("Any news?");
      await thread.getByRole("button", { name: "Send" }).click();
      await expect(otherThread.getByRole("list", { name: "Timeline" })).toContainText("Any news?", {
        timeout: 10_000,
      });
      await expectInNotices(transcript(page), '"Relay test": the person wrote:');
      // Closing it on one page closes it on the other.
      await otherThread.getByRole("button", { name: "Close thread" }).click();
      await expect(thread.getByRole("button", { name: "Reopen" })).toBeVisible({
        timeout: 10_000,
      });

      // In a menu over the thread a letter is the menu's: R goes to the reply box only outside one.
      await thread.getByRole("button", { name: /^Kind: / }).click();
      const kinds = page.getByRole("menu");
      await expect(kinds).toBeVisible();
      await page.keyboard.press("r");
      await expect(thread.getByRole("textbox", { name: "Write in the thread" })).not.toBeFocused();
      await expect(kinds).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(kinds).toHaveCount(0);

      // Another chat has a Workbench of its own: this chat's thread is not in it.
      await startNewChat(page);
      // New chat puts the caret in the new chat's message box (the first chat's may sit beside it).
      const secondBox = page.getByRole("textbox", { name: "Message" }).and(page.locator(":focus"));
      await expect(secondBox).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await secondBox.fill("second chat");
      await secondBox.press("Enter");
      // The panel is still open and follows the chat you are in: once the new chat has its id, its own list shows.
      const secondPanel = workbench(page);
      await expect(secondPanel.getByRole("tab", { name: "Open 0" })).toBeVisible({
        timeout: 90_000,
      });
      await expect(secondPanel).toContainText("No open threads.");
      await secondPanel.getByRole("tab", { name: "Closed 0" }).click();
      await expect(secondPanel).toContainText("No closed threads.");
      await expect(secondPanel.getByRole("button", { name: /^Relay test/ })).toHaveCount(0);

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "two chats share a thread: it stands in both Workbenches, both post in it, and what you write there reaches both; so does one a chat opened for the other",
    async ({ realApp }) => {
      const begin = async (words: string): Promise<Page> => {
        const page = await realApp.open({ path: "/" });
        await startNewChat(page);
        await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await send(page, words);
        await expect(transcript(page).getByText("pong")).toBeVisible({ timeout: 90_000 });
        return page;
      };
      const first = await begin("Ship the release");
      await send(
        first,
        'call_tool thread_open {"title":"Release day","kind":"task","text":"Numbers and notes"}',
      );
      const opened = transcript(first).getByText(/tool said: Opened thread [a-z0-9]+/);
      await expect(opened).toBeVisible({ timeout: 90_000 });
      const id = /Opened thread ([a-z0-9]+)/.exec((await opened.textContent()) ?? "")?.[1];
      const second = await begin("Measure the speed");
      await rail(second)
        .getByRole("button", { name: /^Workbench/ })
        .click();
      await expect(workbench(second)).toContainText("No open threads.");

      // Shared from the thread's head, with a chat picked by name.
      await rail(first)
        .getByRole("button", { name: /^Workbench/ })
        .click();
      await workbench(first)
        .getByRole("button", { name: /^Release day, Open/ })
        .click();
      const thread = workbench(first).getByRole("region", { name: "Thread: Release day" });
      await thread.getByRole("button", { name: "Share with a chat" }).click();
      await first.getByRole("option", { name: "Measure the speed" }).click();
      const timeline = thread.getByRole("list", { name: "Timeline" });
      await expect(timeline).toContainText("Shared with the chat “Measure the speed”.");
      await expect(
        thread.getByRole("button", { name: "Stop sharing with Measure the speed" }),
      ).toBeVisible();

      // The other chat has it now, knows how the two work in it, and may post there.
      const row = workbench(second).getByRole("button", {
        name: /^Release day, Open.*shared with Ship the release/,
      });
      await expect(row).toBeVisible({ timeout: 10_000 });
      mkdirSync(screenshots, { recursive: true });
      await second.screenshot({ path: join(screenshots, "workbench-shared-list-dark.png") });
      await row.click();
      const there = workbench(second).getByRole("region", { name: "Thread: Release day" });
      await expect(there.getByRole("list", { name: "Shared with" })).toContainText(
        /Ship the release.*This chat/,
      );
      await expectInNotices(transcript(second), "Release day");
      await send(
        second,
        `call_tool thread_update ${JSON.stringify({ id, text: "It opens in 0.8 s now" })}`,
      );
      await expect(timeline).toContainText("Measure the speed", { timeout: 90_000 });
      await expect(timeline).toContainText("It opens in 0.8 s now");
      await expect(there.getByRole("list", { name: "Timeline" })).toContainText("This chat");
      await second.screenshot({ path: join(screenshots, "workbench-shared-dark.png") });

      await thread
        .getByRole("textbox", { name: "Write in the thread" })
        .fill("Put it in the notes");
      await thread.getByRole("button", { name: "Send" }).click();
      for (const page of [first, second])
        await expectInNotices(transcript(page), "Put it in the notes");

      // Taken off again, the thread is the first chat's alone.
      await thread.getByRole("button", { name: "Stop sharing with Measure the speed" }).click();
      await expect(timeline).toContainText("No longer shared with the chat “Measure the speed”.");
      await there.getByRole("button", { name: "Threads" }).click();
      await expect(workbench(second).getByRole("tab", { name: "Open 0" })).toBeVisible();

      // One that a chat opens for another stands in both from the start, each row naming the other chat.
      const files = await readdir(join(realApp.agentDir, "sessions"), { recursive: true });
      const newest = files
        .map((file) => basename(file))
        .filter((file) => file.endsWith(".jsonl"))
        .sort()
        .at(-1);
      const chat = /_([0-9a-f-]{36})\.jsonl$/.exec(newest ?? "")?.[1];
      await send(
        first,
        `call_tool thread_open ${JSON.stringify({ title: "How fast", kind: "task", text: "Seconds to open", chat })}`,
      );
      const inSecond = workbench(second).getByRole("button", {
        name: /^How fast, Open.*shared with Ship the release/,
      });
      await expect(inSecond).toBeVisible({ timeout: 90_000 });
      await thread.getByRole("button", { name: "Threads" }).click();
      const inFirst = workbench(first).getByRole("button", {
        name: /^How fast, Open.*shared with Measure the speed/,
      });
      await expect(inFirst).toBeVisible();
      await first.screenshot({ path: join(screenshots, "workbench-opened-for-another-dark.png") });
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "the Workbench's message box opens a thread with no kind yet, which its chat sorts, and keeps what you typed until it is sent",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(page, "hello");
      await expect(transcript(page).getByText("pong")).toBeVisible({ timeout: 90_000 });

      await rail(page).getByRole("button", { name: "Workbench", exact: true }).click();
      const panel = workbench(page);
      const message = panel.getByRole("textbox", { name: "Message the Workbench" });
      await message.fill("When is the job app done?");
      // Kept: the box leaves (New thread, then Cancel) and comes back holding it.
      await panel.getByRole("button", { name: "New thread" }).click();
      await panel.getByRole("button", { name: "Cancel" }).click();
      await expect(message).toHaveValue("When is the job app done?");

      await message.press("Enter");
      const thread = panel.getByRole("region", { name: "Thread: When is the job app done?" });
      await expect(thread).toBeVisible();
      // Not necessarily a question: it opens unsorted, titled with the message, and the chat is asked to give it its
      // kind and a name first.
      await expectInNotices(
        transcript(page),
        '"When is the job app done?" (no kind yet), opened by the person for this chat; the title is the whole message',
      );
      await expectInNotices(
        transcript(page),
        "still has no kind, and its title is the start of the user's message",
      );
      const id = /Thread (\w+) "When is the job app done\?"/.exec(
        await transcript(page).innerText(),
      )?.[1];
      expect(id).toBeDefined();
      await send(
        page,
        `call_tool thread_update {"id":"${id}","kind":"feature","title":"Job app ETA"}`,
      );
      const named = panel.getByRole("region", { name: "Thread: Job app ETA" });
      await expect(named).toContainText("made it a Feature", { timeout: 60_000 });
      await expect(named).toContainText("named it “Job app ETA”");

      // The person renames it by its title; the chat is told, and its own rename no longer takes.
      await named.getByRole("button", { name: "Job app ETA. Rename" }).click();
      const field = named.getByRole("textbox", { name: "Thread name" });
      await field.fill("When the job app ships");
      await field.press("Enter");
      const renamed = panel.getByRole("region", { name: "Thread: When the job app ships" });
      await expect(renamed).toBeVisible();
      await expectInNotices(
        transcript(page),
        'the person renamed it "When the job app ships". Keep that name',
      );
      await send(page, `call_tool thread_update {"id":"${id}","title":"Something else"}`);
      await expect(transcript(page)).toContainText(
        'keeps the name the user gave it, "When the job app ships"',
        { timeout: 60_000 },
      );
      await renamed.getByRole("button", { name: "Threads" }).click();
      await expect(message).toHaveValue("");
      await expect(
        panel.getByRole("button", { name: /^When the job app ships, Open/ }),
      ).toBeVisible();
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a reply leaves the thread's box as it is sent, while the server's answer is on its way, and comes back if the send fails",
    async ({ realApp }) => {
      realApp.allowProblem(/could not be kept/i);
      // The page's link holds the server's answer to a reply in a thread until `release`, or answers the next reply
      // itself with a failure (a slow cross-border link kept the sent reply in the box for as long as the answer took).
      let release: (() => void) | null = null;
      let failNext = false;
      const page = await realApp.open({
        path: "/",
        beforeLoad: (opened) =>
          opened.routeWebSocket(/\/ws/, (ws) => {
            const server = ws.connectToServer();
            const replies = new Set<string>();
            ws.onMessage((message) => {
              const frame = JSON.parse(String(message));
              if (
                frame.type === "call" &&
                frame.port === "A0.threads" &&
                frame.method === "message"
              ) {
                if (failNext) {
                  failNext = false;
                  // Not a link lost before its answer: such a reply is sent again by itself (`postOnce`).
                  const error = {
                    code: "internal",
                    message: "The reply could not be kept.",
                    retryable: false,
                  };
                  ws.send(JSON.stringify({ type: "result", id: frame.id, ok: false, error }));
                  return;
                }
                replies.add(frame.id);
              }
              server.send(message);
            });
            server.onMessage((message) => {
              const frame = JSON.parse(String(message));
              if (frame.type === "result" && replies.delete(frame.id)) {
                release = () => ws.send(message);
                return;
              }
              ws.send(message);
            });
          }),
      });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(page, 'call_tool thread_open {"title":"Box check","kind":"task","text":"x"}');
      await rail(page).getByRole("button", { name: "Workbench", exact: true }).click();
      const panel = workbench(page);
      await panel.getByRole("button", { name: /^Box check, Open/ }).click({ timeout: 90_000 });
      const thread = panel.getByRole("region", { name: "Thread: Box check" });
      const reply = thread.getByRole("textbox", { name: "Write in the thread" });

      await reply.fill("first reply");
      await reply.press("Enter");
      await expect.poll(() => release !== null, { timeout: 60_000 }).toBe(true);
      // Sent, the answer not back yet: the box is empty already.
      await expect(reply).toHaveValue("");
      (release as (() => void) | null)?.();
      await expect(thread).toContainText("first reply");
      await expect(reply).toHaveValue("");

      // A send that fails comes back to the box.
      failNext = true;
      await reply.fill("second reply");
      await reply.press("Enter");
      await expect(reply).toHaveValue("second reply");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a thread reads in the order it was written: what you write after a question that waits is the last, and a line leads back to the question",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(
        page,
        'call_tool thread_open {"title":"New config","kind":"task","text":"Load it"}',
      );
      const opened = transcript(page).getByText(/tool said: Opened thread [a-z0-9]+/);
      await expect(opened).toBeVisible({ timeout: 90_000 });
      const id = /Opened thread ([a-z0-9]+)/.exec((await opened.textContent()) ?? "")?.[1] ?? "";
      const posted = transcript(page).getByText(/tool said: Posted e\d+ to thread/);
      const post = async (first: string, times: number) => {
        const long = Array.from({ length: 40 }, (_, at) => `Step ${at + 1} of what to know.`);
        const text = `${first}\n\n${long.join("\n\n")}`;
        await send(page, `call_tool thread_update ${JSON.stringify({ id, text })}`);
        await expect(posted).toHaveCount(times, { timeout: 90_000 });
      };
      await post("First words.", 1);
      const ask = {
        id,
        questions: [
          {
            id: "opens",
            type: "tell",
            question: "Does it open now?",
            context: "Leave the rest on.",
          },
        ],
      };
      await send(page, `call_tool thread_ask ${JSON.stringify(ask)}`);
      await expect(transcript(page).getByText(/tool said: Asked in thread/)).toBeVisible({
        timeout: 90_000,
      });

      await rail(page).getByRole("button", { name: "Workbench, 1 waiting for you" }).click();
      const panel = workbench(page);
      await panel.getByRole("button", { name: /^New config, Open, waiting on you/ }).click();
      const thread = panel.getByRole("region", { name: "Thread: New config" });
      const timeline = thread.getByRole("list", { name: "Timeline" });
      const question = thread.getByRole("region", { name: "Question: Does it open now?" });
      const waits = thread.getByRole("button", { name: "1 question waits for you" });
      // The thread's own opening is the first the person has not read: it opens at its top, the question far below, and
      // the line over the box leads there.
      await expect(timeline.getByText("First words.")).toBeInViewport();
      await expect(question).not.toBeInViewport();
      await waits.click();
      await expect(question).toBeInViewport();
      await expect(waits).toBeHidden();
      const top = async (words: string) =>
        (await question.getByText(words).boundingBox())?.y ?? Number.NaN;
      expect(await top("Leave the rest on.")).toBeLessThan(await top("Does it open now?"));

      // What you write goes under the question that still waits, and what the chat posts next under that.
      const last = timeline.locator("> li").last();
      await thread.getByRole("textbox", { name: "Write in the thread" }).fill("Trying it now");
      await thread.getByRole("button", { name: "Send", exact: true }).click();
      await expect(last).toContainText("Trying it now");
      await expect(last).toBeInViewport();
      await post("Then these.", 2);
      await expect(last).toContainText("Then these.");
      await expect(question).not.toBeInViewport();
      await waits.click();
      await expect(question).toBeInViewport();
      await expect(waits).toBeHidden();

      // Answered, it stays where it was asked, and nothing waits any more.
      await question.getByRole("textbox", { name: "Your answer", exact: true }).fill("Yes");
      await thread.getByRole("button", { name: "Send answers" }).click();
      await expect(thread.getByRole("region", { name: "Answered questions" })).toContainText("Yes");
      await expect(last).toContainText("Then these.");
      await timeline.getByText("First words.").scrollIntoViewIfNeeded();
      await expect(thread.getByRole("button", { name: /waits? for you/ })).toBeHidden();
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a long thread opens at its end, or at what waits on you, and the rest of it comes in around it without moving it",
    async ({ realApp }) => {
      const COUNT = 120;
      const chat = {
        kind: "chat",
        threadId: "01a00000-0000-7000-8000-000000000001",
        title: null,
      };
      const entry = (title: string, asks: number, at: number) => {
        if (at === 1)
          return { type: "created", title, kind: "task", text: "It began.", owner: null, by: chat };
        if (at === asks)
          return {
            type: "question",
            questions: [{ id: "on", question: "Go on?", options: [], multi: false }],
            by: chat,
          };
        return { type: "update", text: `Step ${at}.\n\n- one\n- two`, by: chat };
      };
      const threads = join(realApp.appDataDir, "threads");
      await mkdir(threads, { recursive: true });
      const began = Date.now() - COUNT * 60_000;
      const written = (at: number) => began + at * 60_000;
      for (const [id, title, asks] of [
        ["longwork1", "Long work", 0],
        ["longwork2", "Long work that asks", 70],
        ["longwork3", "Long work never read", 70],
      ] as const) {
        const lines = Array.from({ length: COUNT }, (_, before) =>
          JSON.stringify({
            id: `e${before + 1}`,
            at: written(before + 1),
            ...entry(title, asks, before + 1),
          }),
        );
        await writeFile(join(threads, `${id}.jsonl`), `${lines.join("\n")}\n`);
      }
      // Read up to the question: it is the first the person has not seen, where a thread that waits on them opens.
      await writeFile(join(threads, "seen.json"), JSON.stringify({ longwork2: written(69) }));
      await realApp.restartServer();
      const page = await realApp.open({ path: "/" });
      await page.getByRole("button", { name: /^Dashboard(,|$)/ }).click();
      const list = page.getByRole("region", { name: "Every chat's threads" });

      for (const [title, at] of [
        ["Long work", COUNT],
        ["Long work that asks", 70],
        ["Long work never read", 1],
      ] as const) {
        /** Where the entry it opens at stands in the thread's view, in each frame from the first that shows it. */
        await page.evaluate((entry) => {
          const seen: { top: number; inView: boolean }[] = [];
          (window as unknown as { seen: typeof seen }).seen = seen;
          const look = (): void => {
            if ((window as unknown as { seen: typeof seen }).seen !== seen) return;
            const shown = document.querySelector(entry);
            const place = shown?.getBoundingClientRect();
            const view = shown?.closest("ol")?.parentElement?.getBoundingClientRect();
            if (place !== undefined && view !== undefined)
              seen.push({
                top: place.top - view.top,
                inView: place.top >= view.top && place.bottom <= view.bottom + 1,
              });
            requestAnimationFrame(look);
          };
          requestAnimationFrame(look);
        }, `[aria-label="Thread: ${title}"] [data-entry="e${at}"]`);
        await list.getByRole("button", { name: new RegExp(`^${title}, Open`) }).click();
        const timeline = page
          .getByRole("region", { name: `Thread: ${title}` })
          .getByRole("list", { name: "Timeline" });
        await expect(timeline.locator("> li")).toHaveCount(COUNT);
        await page.waitForTimeout(300);
        const seen = await page.evaluate(
          () => (window as unknown as { seen: { top: number; inView: boolean }[] }).seen,
        );
        expect(seen.length).toBeGreaterThan(5);
        expect(seen.filter(({ inView }) => !inView)).toEqual([]);
        const tops = seen.map(({ top }) => top);
        expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(2);
        await timeline.locator("> li").first().scrollIntoViewIfNeeded();
        await expect(timeline.getByText("It began.")).toBeInViewport();
      }
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a question answered in the chat is resolved in its thread: it shows answered there and waits on nobody",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(
        page,
        'call_tool thread_open {"title":"Recall limit","kind":"question","text":"Which limit?"}',
      );
      const opened = transcript(page).getByText(/tool said: Opened thread [a-z0-9]+/);
      await expect(opened).toBeVisible({ timeout: 90_000 });
      const id = /Opened thread ([a-z0-9]+)/.exec((await opened.textContent()) ?? "")?.[1] ?? "";
      await send(
        page,
        `call_tool thread_ask ${JSON.stringify({ id, questions: [{ id: "limit", type: "decide", header: "Limit", question: "30 s or 10 s?" }] })}`,
      );
      await expect(transcript(page).getByText(/tool said: Asked in thread/)).toBeVisible({
        timeout: 90_000,
      });
      await rail(page).getByRole("button", { name: "Workbench, 1 waiting for you" }).click();
      const panel = workbench(page);
      await expect(
        panel.getByRole("button", { name: "Recall limit, Open, waiting on you: 1 question" }),
      ).toBeVisible();

      // The person answers in the chat; the chat records it in the thread.
      await send(page, `call_tool thread_resolve ${JSON.stringify({ id, text: "30 s" })}`);
      await expect(transcript(page).getByText(/tool said: Resolved in thread/)).toBeVisible({
        timeout: 90_000,
      });
      await expect(panel.getByRole("button", { name: "Recall limit, Open" })).toBeVisible({
        timeout: 10_000,
      });
      // Nothing waits on you; the thread the chat opened is news until you read it.
      await expect(
        rail(page).getByRole("button", { name: "Workbench, 1 with news", exact: true }),
      ).toBeVisible();
      await panel.getByRole("button", { name: "Recall limit, Open" }).click();
      const answered = workbench(page).getByRole("region", { name: "Answered questions" });
      await expect(answered).toContainText("Answered (in the chat)");
      await expect(answered).toContainText("Limit: 30 s");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a thread with news from its chat lights up in the list and on Workbench's button until you read it, on every page",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(page, "hello");
      await expect(transcript(page).getByText("pong")).toBeVisible({ timeout: 90_000 });

      // Your own thread and words are no news to you.
      await rail(page).getByRole("button", { name: "Workbench", exact: true }).click();
      const panel = workbench(page);
      await panel.getByRole("textbox", { name: "Message the Workbench" }).fill("Release status?");
      await panel.getByRole("textbox", { name: "Message the Workbench" }).press("Enter");
      await expectInNotices(transcript(page), '"Release status?"');
      const id = /Thread ([a-z0-9]+) "Release status\?"/.exec(
        (await transcript(page).textContent()) ?? "",
      )?.[1];
      expect(id).toBeTruthy();
      await panel
        .getByRole("region", { name: "Thread: Release status?" })
        .getByRole("button", { name: "Threads" })
        .click();
      await expect(panel.getByRole("button", { name: /^Release status\?, Open$/ })).toBeVisible();

      // The chat writes in it: the row and the button light up, here and on another page.
      await send(page, `call_tool thread_update ${JSON.stringify({ id, text: "Building now." })}`);
      await expect(transcript(page).getByText(/tool said: Posted/)).toBeVisible({
        timeout: 90_000,
      });
      const row = panel.getByRole("button", {
        name: "Release status?, Open, new since you read it",
        exact: true,
      });
      await expect(row).toBeVisible({ timeout: 10_000 });
      // Its kind's mark lights up in the accent (no dot), and so does Workbench's button.
      await expect(row.locator('[data-lit="news"]')).toBeVisible();
      const button = rail(page).getByRole("button", {
        name: "Workbench, 1 with news",
        exact: true,
      });
      await expect(button).toHaveAttribute("data-lit", "news");
      mkdirSync(screenshots, { recursive: true });
      await page.screenshot({ path: join(screenshots, "workbench-news-dark.png") });
      await page
        .getByRole("group", { name: "Theme" })
        .getByRole("button", { name: "Light" })
        .click();
      await page.screenshot({ path: join(screenshots, "workbench-news-light.png") });
      const other = await realApp.open({ path: "/" });
      await other
        .getByRole("navigation", { name: "Chats" })
        .getByRole("button", { name: /^hello/ })
        .click();
      await expect(
        rail(other).getByRole("button", { name: "Workbench, 1 with news", exact: true }),
      ).toBeVisible({ timeout: 60_000 });

      // Read on one page: it is no news on either.
      await row.click();
      await expect(
        panel.getByRole("region", { name: "Thread: Release status?" }).getByRole("list", {
          name: "Timeline",
        }),
      ).toContainText("Building now.");
      await expect(rail(other).getByRole("button", { name: "Workbench", exact: true })).toBeVisible(
        { timeout: 10_000 },
      );
      await expect(
        rail(page).getByRole("button", { name: "Workbench", exact: true }),
      ).toBeVisible();
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "images go with a Workbench message: the chat gets them with the notice, and the thread shows them",
    async ({ realApp }) => {
      // A one-pixel PNG, as a picked file.
      const pixel = {
        name: "pixel.png",
        mimeType: "image/png",
        buffer: Buffer.from(
          "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
          "base64",
        ),
      };
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      // A model that reads images (omp drops them for one that does not): the fake provider's Fake Vision.
      await page.getByRole("button", { name: /^Model: / }).click();
      await page.getByPlaceholder("Find a model").fill("fake vision");
      await page
        .getByRole("group", { name: "fake", exact: true })
        .getByRole("option", { name: /^Fake Vision/ })
        .click();
      await expect(page.getByRole("button", { name: /^Model: / })).toHaveAccessibleName(
        "Model: Fake Vision",
      );
      await send(page, "hello");
      await expect(transcript(page).getByText("pong")).toBeVisible({ timeout: 90_000 });

      // The message box with words and an image: a thread opens, and its chat counts the image it was sent.
      await rail(page).getByRole("button", { name: "Workbench", exact: true }).click();
      const panel = workbench(page);
      await panel.locator('input[type="file"]').setInputFiles(pixel);
      await expect(
        panel.getByRole("list", { name: "Attachments" }).getByRole("listitem"),
      ).toHaveCount(1);
      // Named in the text at the caret, as the chat's message box names it, and drawn as a chip behind the text.
      const listBox = panel.getByRole("textbox", { name: "Message the Workbench" });
      await expect(listBox).toHaveValue("[Image #1, 1x1] ");
      await expect(panel.locator("[data-box-marks] mark")).toHaveText("[Image #1, 1x1]");
      await listBox.focus();
      await listBox.press("End");
      await listBox.pressSequentially("count_images here");
      await panel.getByRole("button", { name: "Open a thread for it" }).click();
      // The title leaves the marker out; the chat gets it in the text.
      const thread = panel.getByRole("region", { name: "Thread: count_images here" });
      // On a busy machine the server may take longer than a thread waits to open by itself.
      const listed = panel.getByRole("button", { name: /^count_images here, / });
      await expect(async () => {
        if (await listed.isVisible()) await listed.click({ timeout: 1_000 });
        await expect(thread).toBeVisible({ timeout: 1_000 });
      }).toPass({ timeout: 30_000 });
      await expect(transcript(page).getByText("images: 1")).toBeVisible({ timeout: 90_000 });
      await expectInNotices(transcript(page), "The person sent an image with it");
      const timeline = thread.getByRole("list", { name: "Timeline" });
      // Each image is a button that opens it full size (the picture inside is the button's content, not a role of its own).
      const shown = timeline.getByRole("button", { name: "Open image 1 of 1 full size" });
      await expect(shown).toBeVisible({ timeout: 10_000 });
      // Drawn from the server's copy: the one-pixel PNG decodes.
      await expect(shown.locator("img")).toHaveJSProperty("naturalWidth", 1);

      // A reply of an image alone, after a second one was taken out again: its marker goes, the other's is #1, and the
      // one left is sent; the box is empty again.
      const replyBox = thread.getByRole("textbox", { name: "Write in the thread" });
      await thread.locator('input[type="file"]').setInputFiles(pixel);
      await thread.locator('input[type="file"]').setInputFiles({ ...pixel, name: "second.png" });
      await expect(replyBox).toHaveValue("[Image #1, 1x1] [Image #2, 1x1] ");
      await thread.getByRole("button", { name: "Remove Image 1" }).click();
      // The second is #1 now (the space that stood between them stays, as in the chat's message box).
      await expect(replyBox).toHaveValue(/^ ?\[Image #1, 1x1\] $/);
      const reply = thread.getByRole("button", { name: "Send" });
      await expect(reply).toBeEnabled();
      await reply.click();
      await expect(shown).toHaveCount(2, { timeout: 10_000 });
      await expect(thread.getByRole("list", { name: "Attachments" })).toHaveCount(0);
      await expectInNotices(transcript(page), ": the person wrote:");
      mkdirSync(screenshots, { recursive: true });
      await page.screenshot({ path: join(screenshots, "workbench-images-dark.png") });
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a file goes with a thread's message into the folder of its chat, and stays with the box through a reload until then",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(
        page,
        'call_tool thread_open {"title":"Read my notes","kind":"task","text":"It waits for a file."}',
      );
      await expect(transcript(page).getByText(/tool said: Opened thread/)).toBeVisible({
        timeout: 90_000,
      });
      const panel = workbench(page);
      const thread = panel.getByRole("region", { name: "Thread: Read my notes" });
      await rail(page)
        .getByRole("button", { name: /^Workbench/ })
        .click();
      await panel.getByRole("button", { name: /^Read my notes/ }).click();
      await thread.getByLabel("Files to attach").setInputFiles({
        name: "notes 1.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("milk and bread"),
      });
      const held = thread.getByRole("list", { name: "Attachments" }).getByRole("listitem");
      // Uploaded: its chip shows its size.
      await expect(held.filter({ hasText: "notes 1.txt" })).toContainText("14 B", {
        timeout: 30_000,
      });
      const reply = thread.getByRole("textbox", { name: "Write in the thread" });
      await reply.fill("What is in it?");

      await page.reload();
      await expect(async () => {
        const row = panel.getByRole("button", { name: /^Read my notes/ });
        if (await row.isVisible()) await row.click({ timeout: 1_000 });
        else if (!(await thread.isVisible()))
          await rail(page)
            .getByRole("button", { name: /^Workbench/ })
            .click({ timeout: 1_000 });
        await expect(thread).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 60_000 });
      await expect(reply).toHaveValue("What is in it?");
      await expect(held).toContainText("notes 1.txt");

      await thread.getByRole("button", { name: "Send", exact: true }).click();
      await expect(held).toHaveCount(0);
      await expect(reply).toHaveValue("");
      const timeline = thread.getByRole("list", { name: "Timeline" });
      await expect(timeline).toContainText("What is in it?");
      // The thread shows the file by its name; the chat is told where it is, and omp reads it there.
      await expect(timeline).not.toContainText("Attached files (in this chat");
      await expectInNotices(transcript(page), "local://notes 1.txt");
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 60_000 });
      await send(page, 'call_tool read {"path":"local://notes 1.txt"}');
      await expect(transcript(page)).toContainText("milk and bread", { timeout: 60_000 });
      await timeline.getByRole("button", { name: "Open notes 1.txt" }).click();
      await expect(page.getByRole("region", { name: "File notes 1.txt" })).toContainText(
        "milk and bread",
      );
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a bundled thread splits into sub-threads: they sit under it in the list, and each page leads to the other",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(
        page,
        'call_tool thread_open {"title":"Bundle","kind":"task","text":"Two things in one."}',
      );
      await expect(transcript(page).getByText(/tool said: Opened thread/)).toBeVisible({
        timeout: 90_000,
      });
      const id = /Opened thread (\w+)/.exec(await transcript(page).innerText())?.[1];
      expect(id).toBeDefined();
      await send(
        page,
        `call_tool thread_split ${JSON.stringify({
          id,
          pieces: [
            { title: "Piece one", kind: "bug", text: "The first." },
            { title: "Piece two", kind: "feature", text: "The second." },
          ],
        })}`,
      );
      await expect(transcript(page).getByText(/tool said: Split thread/)).toBeVisible({
        timeout: 90_000,
      });

      await rail(page)
        .getByRole("button", { name: /^Workbench/ })
        .click();
      const panel = workbench(page);
      const rows = panel
        .getByRole("list", { name: "Thread list" })
        .getByRole("button", { name: /, (Open|Closed)/ });
      // The parent, then its sub-threads right under it, each naming it.
      await expect(rows.nth(0)).toHaveAccessibleName(/^Bundle, Open/);
      await expect(rows.nth(0)).toContainText("0/2 sub-threads closed");
      await expect(rows.nth(1)).toHaveAccessibleName(
        /^Piece (one|two), Open.*, sub-thread of Bundle$/,
      );
      await expect(rows.nth(2)).toHaveAccessibleName(
        /^Piece (one|two), Open.*, sub-thread of Bundle$/,
      );
      mkdirSync(screenshots, { recursive: true });
      await page.screenshot({ path: join(screenshots, "workbench-sub-threads-dark.png") });

      // The parent's page lists them; a sub-thread's page leads back to it.
      await rows.nth(0).click();
      const parent = panel.getByRole("region", { name: "Thread: Bundle" });
      const subs = parent.getByRole("region", { name: "Sub-threads" });
      await expect(subs).toContainText("0/2 closed");
      await subs.getByRole("button", { name: /^Piece one/ }).click();
      const piece = panel.getByRole("region", { name: "Thread: Piece one" });
      await piece.getByRole("button", { name: "Part of Bundle" }).click();
      await expect(panel.getByRole("region", { name: "Thread: Bundle" })).toBeVisible();
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "the person gives a thread its kind from the menu under its title, and the thread says so",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(
        page,
        'call_tool thread_open {"title":"Theme follows the app","kind":"task","text":"x"}',
      );
      await expect(transcript(page).getByText(/tool said: Opened thread/)).toBeVisible({
        timeout: 90_000,
      });
      await rail(page)
        .getByRole("button", { name: /^Workbench/ })
        .click();
      const panel = workbench(page);
      await panel.getByRole("button", { name: /^Theme follows the app, Open/ }).click();
      const thread = panel.getByRole("region", { name: "Thread: Theme follows the app" });
      await thread.getByRole("button", { name: "Kind: Task" }).click();
      await page.getByRole("menuitemradio", { name: "Feature" }).click();
      await expect(thread.getByRole("button", { name: "Kind: Feature" })).toBeVisible();
      await expect(thread.getByRole("list", { name: "Timeline" })).toContainText(
        "made it a Feature",
      );
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "search finds threads by any entry's words and by typed filters; tags come from the chat and the thread's Tag button (#146)",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(
        page,
        'call_tool thread_open {"title":"Scroll jumps","kind":"bug","text":"x","tags":["iOS"]}',
      );
      await expect(transcript(page).getByText(/tool said: Opened thread/)).toBeVisible({
        timeout: 90_000,
      });
      await send(page, 'call_tool thread_open {"title":"Release notes","kind":"task","text":"y"}');
      const second = transcript(page).getByText(/tool said: Opened thread [a-z0-9]+ "Release/);
      await expect(second).toBeVisible({ timeout: 90_000 });
      const id = /Opened thread ([a-z0-9]+)/.exec((await second.textContent()) ?? "")?.[1] ?? "";
      await send(page, `call_tool thread_update {"id":"${id}","text":"The zebra build passed"}`);
      // One at a time: sent together, both go into one turn, of which the fake model answers the last message only.
      await expect(transcript(page).getByText(/tool said: Posted e2/)).toBeVisible({
        timeout: 90_000,
      });
      await send(page, `call_tool thread_update {"id":"${id}","text":"Later words"}`);
      await expect(transcript(page).getByText(/tool said: Posted e3/)).toBeVisible({
        timeout: 90_000,
      });

      await rail(page)
        .getByRole("button", { name: /^Workbench/ })
        .click();
      const panel = workbench(page);
      const search = panel.getByRole("searchbox", { name: "Search threads" });
      const rows = panel
        .getByRole("list", { name: "Thread list" })
        .getByRole("button", { name: /, (Open|Closed)/ });
      await expect(rows).toHaveCount(2);
      // A word only an earlier update holds (the row shows the latest): the server finds it.
      await search.fill("zebra");
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toHaveAccessibleName(/^Release notes/);
      // The chat's tag, typed as a filter.
      await search.fill("tag:ios");
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toHaveAccessibleName(/^Scroll jumps/);
      await expect(panel.getByRole("tab", { name: "Open 1" })).toBeVisible();

      // A tag from the thread's own button: a chip, and a line in its timeline.
      await search.fill("");
      await rows.filter({ hasText: "Release notes" }).click();
      const thread = panel.getByRole("region", { name: "Thread: Release notes" });
      await thread.getByRole("button", { name: "Tag", exact: true }).click();
      await page.getByRole("combobox", { name: "Tag" }).fill("Docs");
      await page.getByRole("option", { name: "Make “docs”" }).click();
      const tags = thread.getByRole("list", { name: "Tags" });
      await expect(tags).toContainText("docs");
      await expect(thread.getByRole("list", { name: "Timeline" })).toContainText("tagged it docs");
      await panel.getByRole("button", { name: "Threads", exact: true }).first().click();

      // The Filter menu writes the same words into the box.
      await panel.getByRole("button", { name: "Filter" }).click();
      await page.getByRole("menuitemcheckbox", { name: "docs" }).click();
      await page.keyboard.press("Escape");
      await expect(search).toHaveValue("tag:docs ");
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toHaveAccessibleName(/^Release notes/);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a row pins, renames, sorts and closes its thread without opening it; the pin shows on another page too",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(page, "hello");
      await expect(transcript(page).getByText("pong")).toBeVisible({ timeout: 90_000 });
      const opened = transcript(page).getByText(/tool said: Opened thread [a-z0-9]+/);
      await send(page, 'call_tool thread_open {"title":"First work","kind":"task","text":"One."}');
      await expect(opened).toHaveCount(1, { timeout: 90_000 });
      await send(page, 'call_tool thread_open {"title":"Second work","kind":"task","text":"Two."}');
      await expect(opened).toHaveCount(2, { timeout: 90_000 });

      // The rail counts the chat's two new threads ("Workbench, 2 new …").
      await rail(page)
        .getByRole("button", { name: /^Workbench/ })
        .click();
      const panel = workbench(page);
      const list = panel.getByRole("list", { name: "Thread list" });
      const rows = list.getByRole("button", { name: /, (Open|Closed)/ });
      // Newest first, until the older one is pinned: then it leads, marked pinned.
      await expect(rows.nth(0)).toHaveAccessibleName(/^Second work, Open/);
      await rows.nth(1).hover();
      await list.getByRole("button", { name: "Pin First work" }).click();
      await expect(rows.nth(0)).toHaveAccessibleName(/^First work, Open, pinned/);
      await expect(rows.nth(1)).toHaveAccessibleName(/^Second work, Open/);

      // Renamed and sorted from its row: the thread's chat is told of the new name, as from the thread's page.
      await rows.nth(1).hover();
      await list.getByRole("button", { name: "Rename Second work" }).click();
      const field = list.getByRole("textbox", { name: "Thread name" });
      await field.fill("Second, renamed");
      await field.press("Enter");
      await expect(rows.nth(1)).toHaveAccessibleName(/^Second, renamed, Open/);
      await expectInNotices(transcript(page), 'the person renamed it "Second, renamed"');
      await rows.nth(1).hover();
      await list.getByRole("button", { name: "Kind of Second, renamed: Task" }).click();
      await page.getByRole("menuitemradio", { name: "Bug" }).click();
      await rows.nth(1).hover();
      await expect(
        list.getByRole("button", { name: "Kind of Second, renamed: Bug" }),
      ).toBeVisible();

      // Another page shows the pin: it is kept on the server, not in this page.
      const other = await realApp.open({ path: "/" });
      await other
        .getByRole("navigation", { name: "Chats" })
        .getByRole("button", { name: /^hello/ })
        .click();
      await rail(other)
        .getByRole("button", { name: /^Workbench/ })
        .click();
      const otherRows = workbench(other)
        .getByRole("list", { name: "Thread list" })
        .getByRole("button", { name: /, (Open|Closed)/ });
      await expect(otherRows.nth(0)).toHaveAccessibleName(/^First work, Open, pinned/);

      // Closed from its row: it leaves Open for Closed.
      await rows.nth(1).hover();
      await list.getByRole("button", { name: "Close Second, renamed" }).click();
      await expect(panel.getByRole("tab", { name: "Open 1" })).toBeVisible();
      await expect(panel.getByRole("tab", { name: "Closed 1" })).toBeVisible();
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "Workbench's keys: Alt+W opens it on a thread, arrows move, / searches, Enter opens, R replies, Esc goes back, Alt+N starts a thread",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      for (const title of ["First thread", "Second thread"]) {
        await send(
          page,
          `call_tool thread_open ${JSON.stringify({ title, kind: "task", text: "Start" })}`,
        );
        await expect(transcript(page).getByText(/tool said: Opened thread/)).toHaveCount(
          title === "First thread" ? 1 : 2,
          { timeout: 90_000 },
        );
      }
      // From the chat's own box.
      await box(page).press("Alt+w");
      const panel = workbench(page);
      const rows = panel.locator("[data-wb-open]");
      await expect(rows).toHaveCount(2, { timeout: 30_000 });
      await expect(rows.first()).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(rows.nth(1)).toBeFocused();
      await page.keyboard.press("k");
      await expect(rows.first()).toBeFocused();
      await page.keyboard.press("/");
      await expect(panel.getByRole("searchbox", { name: "Search threads" })).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(rows.first()).toBeFocused();
      const title = (await rows.first().getAttribute("title")) ?? "";
      await page.keyboard.press("Enter");
      const thread = panel.getByRole("region", { name: `Thread: ${title}` });
      await expect(thread).toBeVisible();
      await page.keyboard.press("r");
      await expect(thread.getByRole("textbox", { name: "Write in the thread" })).toBeFocused();
      await page.keyboard.press("Escape");
      // Back on the list, the keys are on the thread just left.
      await expect(rows.first()).toBeFocused();
      await page.keyboard.press("Alt+n");
      await expect(panel.getByRole("textbox", { name: "Title" })).toBeVisible();
      // Hiding the side panel from inside it gives the caret back to the chat's box, not to the page.
      await page.keyboard.press("Control+Alt+b");
      await expect(panel).toBeHidden();
      await expect(box(page)).toBeFocused();
      expect(realApp.problems).toEqual([]);
    },
  );
});
