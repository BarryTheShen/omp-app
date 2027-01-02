import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { threadNamedIn } from "./chat-tools";
import { codeToType, expect, realTest, screenshots, startNewChat } from "./real-omp";

/**
 * The person's own words under what a chat posts, on real omp: the chat names the place, the app looks them up and puts a
 * reference there, which shows them, and a press on them goes to where they stand. Settings says which devices' words count as the person's, and
 * the page tells when what the server checks them with was replaced.
 */
const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const transcript = (page: Page) => page.getByRole("region", { name: "Transcript" });
const rail = (page: Page) => page.getByRole("navigation", { name: "Side panel" });
const workbench = (page: Page) =>
  page
    .getByRole("complementary", { name: "Side panel" })
    .getByRole("tabpanel", { name: "Workbench" });
const devices = (page: Page) => page.getByRole("region", { name: "Devices" });
const openDevices = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(devices(page)).toBeVisible();
};

realTest.describe("your own words, quoted", () => {
  realTest.setTimeout(300_000);

  realTest(
    "stand under what a chat posts, and a press goes to where you said them",
    async ({ realApp }) => {
      mkdirSync(screenshots, { recursive: true });
      const page = await realApp.open({ path: "/" });
      await page.setViewportSize({ width: 1600, height: 900 });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      const say = async (text: string): Promise<void> => {
        await box(page).fill(text);
        await box(page).press("Enter");
      };
      const call = async (tool: string, args: unknown, answer: RegExp): Promise<Locator> => {
        await say(`call_tool ${tool} ${JSON.stringify(args)}`);
        const said = transcript(page).getByText(answer).last();
        await expect(said).toBeVisible({ timeout: 90_000 });
        return said;
      };
      const first = { title: "The landlord", kind: "task", text: "Write to the landlord." };
      const opened = /tool said: Opened thread The landlord/;
      const landlord = await threadNamedIn(await call("thread_open", first, opened));

      const openWorkbench = () =>
        rail(page)
          .getByRole("button", { name: /^Workbench/ })
          .click();
      await openWorkbench();
      const panel = workbench(page);
      await panel.getByRole("button", { name: /^The landlord, Open/ }).click();
      const there = panel.getByRole("region", { name: "Thread: The landlord" });
      const words = "The letter may go out on Friday, not before.";
      await there.getByRole("textbox", { name: "Write in the thread" }).fill(words);
      await there.getByRole("textbox", { name: "Write in the thread" }).press("Enter");
      await expect(there.locator('[data-entry="e2"]')).toContainText(words, { timeout: 30_000 });
      const long = Array.from({ length: 40 }, (_, at) => `Step ${at + 1} of the letter.`);
      await call(
        "thread_update",
        { id: landlord, text: long.join("\n\n") },
        /tool said: Posted e3 to thread/,
      );

      const second = {
        title: "Send the letter",
        kind: "task",
        text: "To do on Friday.",
        quotes: [{ thread: landlord, entry: "e2" }],
      };
      const sent = /tool said: Opened thread Send the letter/;
      const id = await threadNamedIn(await call("thread_open", second, sent));
      await there.getByRole("button", { name: "Threads" }).click();
      await panel.getByRole("button", { name: /^Send the letter, Open/ }).click();
      const thread = panel.getByRole("region", { name: "Thread: Send the letter" });
      const entry = (id: string) => thread.locator(`[data-entry="${id}"]`);
      const reference = (id: string) =>
        entry(id).getByRole("list", { name: "Your words" }).getByRole("button");
      await expect(reference("e1")).toHaveText(/^You in “The landlord”, \d{1,2}:\d\d [AP]M$/);
      await expect(thread.getByText(words)).toHaveCount(0);
      await reference("e1").click();
      await expect(entry("e1")).toContainText(words);

      // Posted while the thread is open: its card comes with it.
      const told = 'Keep the name "Mr Ferris" out of every file.';
      await say(told);
      await expect(transcript(page).getByText(told, { exact: true })).toBeVisible();
      const update = { id, text: "Written.", quotes: [{ chat: "this", words: told }] };
      await call("thread_update", update, /tool said: Posted e2 to thread/);
      await expect(reference("e2")).toHaveText(/^You in the chat, /, { timeout: 30_000 });
      await reference("e2").click();
      await expect(entry("e2")).toContainText(told);
      await page.screenshot({ path: join(screenshots, "quotes-thread.png") });

      await entry("e1").getByRole("button", { name: words }).click();
      await expect(there.locator('[data-entry="e2"]')).toBeInViewport({ timeout: 30_000 });
      await expect(there.getByText("Step 40 of the letter.")).not.toBeInViewport();

      await page.reload();
      // The panel comes back as it was left: at the thread, or at the list.
      const row = panel.getByRole("button", { name: /^Send the letter, Open/ });
      const back = there.getByRole("button", { name: "Threads" });
      await expect(row.or(back)).toBeVisible({ timeout: 60_000 });
      if (await back.isVisible()) await back.click();
      await row.click();
      await reference("e1").click({ timeout: 30_000 });
      await expect(entry("e1")).toContainText(words);
    },
  );

  realTest(
    "a device let in on the app's own computer counts once you say it is yours, and a replaced key is told",
    async ({ realApp }) => {
      const owner = await realApp.open({ path: "/" });
      const code = (await codeToType(owner)).replace("-", "");
      const own = await realApp.open({ path: "/", hash: `#pair=${code}` });
      const other = await realApp.open({ path: "/", hash: "", expectApp: false });
      await other.getByLabel("This device's name").fill("Second laptop");
      await other.getByRole("button", { name: "Ask to pair" }).click();
      await owner
        .getByRole("alertdialog", { name: "A device wants to pair" })
        .getByRole("button", { name: "Allow" })
        .click();
      await expect(other.locator("[data-app-root='true']")).toBeVisible({ timeout: 30_000 });

      const row = (page: Page) => devices(page).getByRole("listitem", { name: "Second laptop" });
      const notYet = "What is written on it does not count as your word yet";
      await openDevices(other);
      await expect(row(other)).toContainText(
        `${notYet}. Say that it is yours on a device that counts.`,
      );
      await expect(row(other).getByRole("button", { name: "It is mine" })).toHaveCount(0);
      await openDevices(own);
      await expect(row(own)).toContainText(notYet);
      // The first device that was paired counts by itself.
      await expect(devices(own).getByText(notYet)).toHaveCount(1);
      await page(own, "quotes-devices.png");
      await row(own).getByRole("button", { name: "It is mine" }).click();
      await expect(devices(own).getByText(notYet)).toHaveCount(0);
      await own.reload();
      await openDevices(own);
      await expect(row(own)).toContainText("Second laptop");
      await expect(devices(own).getByText(notYet)).toHaveCount(0);

      // As this browser remembers it, another key was there.
      const key = "omp-app.ui.last.words-mark";
      const mark = () => own.evaluate((name) => localStorage.getItem(name), key);
      await expect.poll(mark, { timeout: 60_000 }).not.toBeNull();
      const now = await mark();
      await own.evaluate((name) => localStorage.setItem(name, JSON.stringify("another")), key);
      await own.reload();
      const notice = own.getByRole("alert", { name: "Your words" });
      await expect(notice).toContainText("was replaced on the app's computer", { timeout: 60_000 });
      await page(own, "quotes-replaced.png");
      await notice.getByRole("button", { name: "I set it up anew" }).click();
      await expect(notice).toHaveCount(0);
      expect(await mark()).toBe(now);
    },
  );
});

const page = (of: Page, name: string) => of.screenshot({ path: join(screenshots, name) });
