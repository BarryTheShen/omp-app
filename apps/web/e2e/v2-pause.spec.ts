import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { chatRow } from "./middle";
import { codeToType, expect, type RealApp, realTest, startNewChat } from "./real-omp";

/** Pausing a chat (omp's `/pause`, #2766) on real omp: `/pause` in the box, Pause and Resume, Esc, and pause all. */
realTest.describe("pausing a chat", () => {
  realTest.setTimeout(240_000);

  async function newChat(realApp: RealApp): Promise<Page> {
    const page = await realApp.open({ path: "/" });
    await startNewChat(page);
    await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute(
      "data-live",
      "true",
      { timeout: 120_000 },
    );
    return page;
  }

  const paused = (page: Page) => page.locator('[data-tour="paused"]');
  const waiting = (page: Page) => page.getByRole("list", { name: "Queued messages" });

  realTest(
    "a message sent to a paused chat stands above the box after a reload too, and Edit takes it back",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      const box = page.getByRole("textbox", { name: "Message" });
      const pongs = page
        .getByRole("region", { name: "Transcript" })
        .getByText("pong", { exact: true });
      await box.fill("say hello");
      await box.press("Enter");
      await expect(pongs).toHaveCount(1, { timeout: 60_000 });
      await palette(page, "Pause this chat");
      await expect(paused(page)).toBeVisible({ timeout: 30_000 });

      await box.fill("say hello again");
      await box.press("Enter");
      const row = waiting(page).getByText("say hello again", { exact: true });
      await expect(row).toBeVisible({ timeout: 30_000 });
      await page.reload();
      await expect(row).toBeVisible({ timeout: 60_000 });
      await waiting(page).getByRole("button", { name: "Edit queued message" }).click();
      await expect(waiting(page)).toHaveCount(0);
      await expect(box).toHaveValue("say hello again");

      await paused(page).getByRole("button", { name: "Resume" }).click();
      await expect(paused(page)).toHaveCount(0);
      await page.waitForTimeout(2_000);
      await expect(pongs).toHaveCount(1);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a message that a held reply has taken stays in sight, without Edit, until the chat goes on",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      const box = page.getByRole("textbox", { name: "Message" });
      await box.fill(`call_tool bash ${JSON.stringify({ command: "sleep 8" })}`);
      await box.press("Enter");
      await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
      await palette(page, "Pause this chat");
      await expect(paused(page)).toBeVisible({ timeout: 30_000 });
      await box.fill("say hello");
      await box.press("Enter");
      const row = waiting(page).getByText("say hello", { exact: true });
      await expect(row).toBeVisible();
      // The command makes way for it, and the step that takes it is held.
      const edit = waiting(page).getByRole("button", { name: "Edit queued message" });
      await expect(edit).toHaveCount(0, { timeout: 30_000 });
      await expect(row).toBeVisible();

      await paused(page).getByRole("button", { name: "Resume" }).click();
      await expect(waiting(page)).toHaveCount(0, { timeout: 30_000 });
      const chat = page.getByRole("region", { name: "Transcript" });
      await expect(chat.getByText("say hello", { exact: true })).toBeVisible();
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a dozen messages that wait leave the box in a low window, the newest in sight",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      await page.setViewportSize({ width: 1280, height: 640 });
      const box = page.getByRole("textbox", { name: "Message" });
      await palette(page, "Pause this chat");
      await expect(paused(page)).toBeVisible({ timeout: 30_000 });
      const row = (n: number) => waiting(page).getByText(`waiting ${n}`, { exact: true });
      for (let n = 1; n <= 12; n += 1) {
        await box.fill(`waiting ${n}`);
        await box.press("Enter");
        await expect(row(n)).toBeInViewport({ ratio: 1, timeout: 30_000 });
      }
      await expect(page.getByRole("button", { name: "Send" })).toBeInViewport({ ratio: 1 });
      await expect(row(1)).not.toBeInViewport();
      // One in the middle is still reached, and the list stays where it was scrolled to as it goes.
      await row(1).scrollIntoViewIfNeeded();
      await expect(row(1)).toBeInViewport({ ratio: 1 });
      const second = waiting(page).getByRole("listitem").nth(1);
      await second.getByRole("button", { name: "Edit queued message" }).click();
      await expect(box).toHaveValue("waiting 2");
      await expect(row(1)).toBeInViewport({ ratio: 1 });
      expect(realApp.problems).toEqual([]);
    },
  );

  async function palette(page: Page, command: string): Promise<void> {
    await page.keyboard.press("Control+k");
    const search = page
      .getByRole("dialog", { name: "Palette", exact: true })
      .getByRole("combobox", { name: "Search the palette" });
    await search.fill(command);
    await search.press("Enter");
  }

  realTest(
    "/pause holds the chat: a message sent waits with no reply, and Esc in the empty box lets it go",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      const box = page.getByRole("textbox", { name: "Message" });
      // As every command in the box: Enter picks it in the `/` menu, Enter again sends it. (Before the menu is there the
      // first one sends it, and the second, in an empty box, goes on again.)
      await box.fill("/pause");
      await expect(page.getByRole("option", { name: /^\/pause/ })).toBeVisible({ timeout: 30_000 });
      await box.press("Enter");
      await expect(box).toHaveValue(/^\/pause\s*$/);
      await box.press("Enter");
      await expect(paused(page)).toContainText("Paused");
      await expect(paused(page).getByRole("button", { name: "Resume" })).toBeVisible();
      await expect(box).toHaveValue("");

      // Sent while paused, the message waits with the queue, and the model is not asked.
      await box.fill("say hello");
      await box.press("Enter");
      await expect(waiting(page).getByText("say hello", { exact: true })).toBeVisible({
        timeout: 30_000,
      });
      await expect(box).toHaveValue("");
      const transcript = page.getByRole("region", { name: "Transcript" });
      await page.waitForTimeout(2_000);
      await expect(transcript.getByText("pong", { exact: true })).toHaveCount(0);

      await box.press("Escape");
      await expect(paused(page)).toHaveCount(0);
      await expect(transcript.getByText("say hello", { exact: true })).toBeVisible({
        timeout: 60_000,
      });
      await expect(transcript.getByText("pong", { exact: true })).toBeVisible({ timeout: 60_000 });
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "Pause on the working line holds a working chat, and Resume puts the working row back",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      const box = page.getByRole("textbox", { name: "Message" });
      await box.fill("stream_held");
      await box.press("Enter");
      await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible({
        timeout: 60_000,
      });
      await page.getByRole("button", { name: "Pause", exact: true }).click();
      await expect(paused(page)).toBeVisible();
      await expect(page.getByRole("button", { name: "Pause", exact: true })).toHaveCount(0);

      await paused(page).getByRole("button", { name: "Resume" }).click();
      await expect(paused(page)).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();

      await writeFile(join(realApp.agentDir, "release-held-reply"), "");
      await expect(page.getByRole("button", { name: "Stop" })).toBeHidden({ timeout: 60_000 });
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "the chat keeps its place while a turn starts, pauses and ends: the working line has its room always",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      const box = page.getByRole("textbox", { name: "Message" });
      // The transcript ends where the message box's area starts: a line that came and went above the box moved it.
      const transcript = page.getByRole("region", { name: "Transcript" });
      const bottom = async (): Promise<number> => {
        const at = await transcript.boundingBox();
        return at === null ? Number.NaN : at.y + at.height;
      };
      await expect(transcript).toBeVisible();
      const idle = await bottom();
      await box.fill("stream_held");
      await box.press("Enter");
      await expect(page.getByRole("status").filter({ hasText: /\d+s/ })).toBeVisible({
        timeout: 60_000,
      });
      expect(await bottom()).toBeCloseTo(idle, 0);
      await page.getByRole("button", { name: "Pause", exact: true }).click();
      await expect(paused(page)).toBeVisible();
      expect(await bottom()).toBeCloseTo(idle, 0);
      await paused(page).getByRole("button", { name: "Resume" }).click();
      await writeFile(join(realApp.agentDir, "release-held-reply"), "");
      await expect(page.getByRole("button", { name: "Stop" })).toBeHidden({ timeout: 60_000 });
      expect(await bottom()).toBeCloseTo(idle, 0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a chat paused before the server restarts loses its pause mark in the list once it opens again unpaused",
    async ({ realApp }) => {
      // A paired device, as the desktop app is: its pairing outlasts the restart, so the same page comes back on its own.
      const owner = await realApp.open({ path: "/" });
      const code = (await codeToType(owner)).replace("-", "");
      const page = await realApp.open({ path: "/", hash: `#pair=${code}` });
      await startNewChat(page);
      const box = page.getByRole("textbox", { name: "Message" });
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      const transcript = page.getByRole("region", { name: "Transcript" });
      // A reply first, so the chat is saved and opens again after the restart.
      await box.fill("say hello");
      await box.press("Enter");
      await expect(transcript.getByText("pong", { exact: true })).toBeVisible({ timeout: 60_000 });
      const row = chatRow(page, "say hello");
      await palette(page, "Pause this chat");
      await expect(paused(page)).toBeVisible({ timeout: 30_000 });
      await expect(row).toHaveAccessibleName("say hello, paused", { timeout: 30_000 });

      // The restart's refusals: the owner page's link expires, and both pages miss the server while it is down.
      realApp.allowProblem(/WebSocket|401|403|expired|ERR_CONNECTION_REFUSED/i);
      // The chat's omp ends with the server and starts again unpaused; the chat stays shown through it.
      await realApp.restartServer();
      await expect(paused(page)).toHaveCount(0, { timeout: 120_000 });
      await expect(row).toHaveAccessibleName("say hello", { timeout: 30_000 });
      await box.fill("say hello");
      await box.press("Enter");
      await expect(transcript.getByText("pong", { exact: true })).toHaveCount(2, {
        timeout: 60_000,
      });
    },
  );

  realTest(
    "Pause all chats in the palette pauses the open chat, and Resume all chats lets it go",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      await palette(page, "Pause all chats");
      await expect(page.getByText("Paused 1 chat.")).toBeVisible({ timeout: 30_000 });
      await expect(paused(page)).toBeVisible();

      await palette(page, "Resume all chats");
      await expect(page.getByText("Resumed 1 chat.")).toBeVisible({ timeout: 30_000 });
      await expect(paused(page)).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "the chat list in another window marks a paused chat, and the mark goes when it resumes",
    async ({ realApp }) => {
      const page = await newChat(realApp);
      const box = page.getByRole("textbox", { name: "Message" });
      // A reply first, so the chat is saved and listed.
      await box.fill("say hello");
      await box.press("Enter");
      await expect(
        page.getByRole("region", { name: "Transcript" }).getByText("pong", { exact: true }),
      ).toBeVisible({ timeout: 60_000 });
      await box.fill("stream_held");
      await box.press("Enter");
      await expect(page.getByRole("status").filter({ hasText: /\d+s/ })).toBeVisible({
        timeout: 60_000,
      });
      await page.getByRole("button", { name: "Pause", exact: true }).click();
      await expect(paused(page)).toBeVisible();

      const other = await realApp.open({ path: "/" });
      const rows = other.getByRole("navigation", { name: "Chats" });
      const pausedRow = rows.getByRole("button", { name: /, paused(,|$)/ });
      await expect(pausedRow).toHaveCount(1, { timeout: 30_000 });

      await paused(page).getByRole("button", { name: "Resume" }).click();
      await expect(pausedRow).toHaveCount(0, { timeout: 30_000 });

      await writeFile(join(realApp.agentDir, "release-held-reply"), "");
      await expect(page.getByRole("button", { name: "Stop" })).toBeHidden({ timeout: 60_000 });
      expect(realApp.problems).toEqual([]);
    },
  );
});
