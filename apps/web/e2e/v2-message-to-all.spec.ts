import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, realTest, screenshots, startNewChat } from "./real-omp";
import { LateAnswers } from "./slow-link";

/**
 * A message to all agents and chats (`standing/MessageToAll.tsx`, the server's `A0.broadcasts`), on real omp: it starts
 * nothing, stands in each chat with that chat's next message, says who has read it, and can be taken back. An agent sends
 * one only once its page allows it.
 */
realTest.describe("a message to all", () => {
  realTest.setTimeout(300_000);
  const agents = (page: Page) =>
    page.getByRole("navigation", { name: "Chats" }).getByRole("region", { name: "Agents" });
  const dialog = (page: Page) => page.getByRole("dialog", { name: "Message to all" });
  const sent = (page: Page) =>
    dialog(page).getByRole("region", { name: "Sent" }).getByRole("listitem");
  const open = (page: Page) => agents(page).getByRole("button", { name: "Message to all" }).click();

  realTest(
    "is sent at the press, stands in a chat with its next message, says who has read it, and can be taken back",
    async ({ realApp }) => {
      mkdirSync(screenshots, { recursive: true });
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: link.attach });
      await startNewChat(page);
      const box = page.getByRole("textbox", { name: "Message", exact: true });
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      const transcript = page.getByRole("region", { name: "Transcript" });
      const say = async (word: string): Promise<void> => {
        await box.fill(`count_reply ${word}`);
        await box.press("Enter");
        await expect(transcript.getByText(new RegExp(`count-\\d+ ${word}`))).toBeVisible({
          timeout: 90_000,
        });
      };
      await say("alpha");

      await open(page);
      const words = dialog(page).getByRole("textbox", { name: "What they should know" });
      const send = dialog(page).getByRole("button", { name: "Send" });
      await expect(send).toBeDisabled();
      await words.fill("The office is **closed** on Friday.");
      const counts = dialog(page).getByRole("combobox", { name: "Counts for" });
      await expect(counts).toContainText("2 days");
      for (const who of ["Agents", "Chats"])
        await expect(dialog(page).getByRole("checkbox", { name: who })).toBeChecked();
      // In the list at the press, however long the server's answer takes.
      link.stall();
      await send.click();
      await expect(sent(page)).toHaveCount(1);
      await expect(sent(page)).toContainText("Sending…");
      await expect(words).toHaveValue("");
      link.release();
      await expect(sent(page)).toContainText("Nobody has read it yet", { timeout: 30_000 });
      await expect(sent(page)).toHaveCount(1);
      await expect(sent(page)).toContainText(/^You to all agents and chats · \d/);
      await expect(sent(page)).toContainText(/Counts until \w{3} \d/);
      await expect(sent(page).locator("strong")).toHaveText("closed");
      await page.screenshot({ path: join(screenshots, "to-all.png") });
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toHaveCount(0);

      // It started nothing; the chat reads it with the next message.
      const notice = transcript.locator('[data-custom-type="app-notice"]');
      await expect(notice).toHaveCount(0);
      await say("bravo");
      await expect(notice).toHaveCount(1);
      await expect(notice).toContainText(/^From you to all agents and chats, until /);
      await expect(notice.locator("strong")).toHaveText("closed");
      await say("charlie");
      await expect(notice).toHaveCount(1);
      await page.screenshot({ path: join(screenshots, "to-all-in-a-chat.png") });

      await page.keyboard.press("Control+k");
      const palette = page.getByRole("dialog", { name: "Palette" });
      await palette.getByRole("combobox", { name: "Search the palette" }).fill("message to all");
      await palette.getByRole("option", { name: /^Message to all/ }).click();
      await expect(sent(page)).toContainText("Read by 1 chat");
      await sent(page).getByRole("button", { name: "Take back" }).click();
      await expect(sent(page)).toContainText("Taken back");
      await expect(sent(page).getByRole("button", { name: "Take back" })).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest("comes from an agent in its own name, once its page allows it", async ({ realApp }) => {
    mkdirSync(screenshots, { recursive: true });
    const page = await realApp.open({ path: "/" });
    await agents(page).getByRole("button", { name: "New agent" }).click();
    const making = page.getByRole("dialog", { name: "New agent" });
    await making.getByRole("textbox", { name: "Name" }).fill("Board keeper");
    await making.getByRole("textbox", { name: "What it does" }).fill("Looks after the boards.");
    await making.getByRole("button", { name: "Make it" }).click();
    const may = page
      .getByRole("region", { name: "What it may use", exact: true })
      .getByRole("checkbox", { name: "Send a message to all agents and chats" });
    await expect(may).not.toBeChecked({ timeout: 30_000 });
    await may.click();
    await expect(may).toBeChecked();
    await page.reload();
    await agents(page)
      .getByRole("button", { name: /^Board keeper, / })
      .click();
    await expect(may).toBeChecked({ timeout: 30_000 });

    const news = { text: "The north board is **closed**.", to: "chats", hours: 24 };
    const job = page.getByRole("textbox", { name: "Give Board keeper a job" });
    await job.fill(`call_tool broadcast ${JSON.stringify(news)}`);
    await job.press("Enter");
    await open(page);
    await expect(sent(page)).toContainText("Board keeper to all chats", { timeout: 120_000 });
    await expect(sent(page).locator("strong")).toHaveText("closed");

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(sent(page).getByRole("button", { name: "Take back" })).toBeInViewport();
    await page.screenshot({ path: join(screenshots, "to-all-phone.png") });
    expect(realApp.problems).toEqual([]);
  });
});
