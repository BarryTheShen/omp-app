import { mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import type { Page } from "@playwright/test";
import { chatList, messageBox, transcript, welcome } from "./middle";
import { expect, realTest, screenshots, startNewChat } from "./real-omp";
import { LateAnswers } from "./slow-link";

/**
 * Persistent agents (`apps/ui/src/standing/persistentChats.ts`, the server's `A0.persistentChats`), on real omp: a chat
 * with a mark, which stands under Agents instead of under Chats, whichever folder the list shows. New chat asks which of
 * the two it is, its row's menu moves a chat at the press, and a chat moves itself.
 */
realTest.describe("persistent agents", () => {
  realTest.setTimeout(300_000);
  realTest.use({ seedSessions: 2 });
  const part = (page: Page, name: "Agents" | "Chats") =>
    chatList(page).getByRole("region", { name, exact: true });
  const row = (page: Page, name: "Agents" | "Chats", title: string) =>
    part(page, name).getByRole("button", { name: new RegExp(`^${title}(,|$)`) });
  const kind = (page: Page) => page.getByRole("group", { name: "New chat type" });

  async function say(page: Page, word: string): Promise<void> {
    const box = messageBox(page);
    await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
    await box.fill(`count_reply ${word}`);
    await box.press("Enter");
    await expect(transcript(page).getByText(new RegExp(`count-\\d+ ${word}`))).toBeVisible({
      timeout: 90_000,
    });
  }

  async function choose(page: Page, title: string, item: string): Promise<void> {
    const at = chatList(page).getByRole("listitem").filter({ hasText: title });
    await at.hover();
    await at.getByRole("button", { name: "More" }).click();
    await page.getByRole("menuitem", { name: item }).click();
  }

  realTest(
    "New chat asks which it is: as an agent it stands under Agents with its first message, and is a chat again from its menu",
    async ({ realApp }) => {
      mkdirSync(screenshots, { recursive: true });
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(welcome(page)).toBeVisible();
      await expect(part(page, "Agents")).toContainText("No persistent agents yet.");
      const agent = kind(page).getByRole("button", { name: "Persistent agent" });
      await expect(kind(page).getByRole("button", { name: "Chat" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      const before = await messageBox(page).boundingBox();
      await agent.click();
      await expect(agent).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByText("A permanent chat, listed under Agents.")).toBeVisible();
      // What it says of the choice moves nothing.
      expect(await messageBox(page).boundingBox()).toEqual(before);
      await page.screenshot({ path: join(screenshots, "persistent-new.png") });

      // Loaded again it is still to be one.
      await page.reload();
      await expect(messageBox(page)).toHaveAttribute("data-live", "true", { timeout: 60_000 });
      await expect(agent).toHaveAttribute("aria-pressed", "true");

      // Nothing was said in it yet: it is no agent.
      await expect(part(page, "Agents")).toContainText("No persistent agents yet.");
      await say(page, "keeper");
      await expect(kind(page)).toHaveCount(0);
      const mine = row(page, "Agents", "count_reply keeper");
      await expect(mine).toBeVisible();
      await expect(mine).toHaveAttribute("aria-current", "true");
      await expect(row(page, "Chats", "count_reply keeper")).toHaveCount(0);
      // It began as one: there is nothing to tell it.
      await say(page, "second");
      await expect(transcript(page).locator('[data-custom-type="app-notice"]')).toHaveCount(0);

      await page.reload();
      await expect(mine).toBeVisible({ timeout: 60_000 });
      await page.screenshot({ path: join(screenshots, "persistent-list.png") });
      await mine.hover();
      await expect(
        part(page, "Agents").getByRole("listitem").getByRole("button", { name: "Pin" }),
      ).toHaveCount(0);
      await choose(page, "count_reply keeper", "Move to Chats");
      await expect(row(page, "Chats", "count_reply keeper")).toBeVisible();
      await expect(mine).toHaveCount(0);
      await expect(part(page, "Agents")).toContainText("No persistent agents yet.");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a chat moves at the press and reads so with its next turn; it is there from every folder, and a search finds it",
    async ({ realApp }) => {
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: link.attach });
      await row(page, "Chats", "Seeded chat 1").click();
      await say(page, "alpha");
      link.stall();
      await choose(page, "Seeded chat 1", "Move to Agents");
      const moved = row(page, "Agents", "Seeded chat 1");
      await expect(moved).toBeVisible({ timeout: 2_000 });
      await expect(row(page, "Chats", "Seeded chat 1")).toHaveCount(0);
      link.release();
      await say(page, "bravo");
      const notice = transcript(page).locator('[data-custom-type="app-notice"]');
      await expect(notice).toHaveCount(1);
      await expect(notice).toContainText("Persistent agent");
      await expect(notice).toContainText("You made this chat a persistent agent.");

      // They keep the order they became one in, whatever was said last where.
      await choose(page, "Seeded chat 2", "Move to Agents");
      await expect(part(page, "Agents").getByRole("listitem")).toHaveCount(2);
      const names = () => part(page, "Agents").getByRole("listitem").allInnerTexts();
      await expect.poll(names).toEqual(["Seeded chat 1", "Seeded chat 2"]);

      // From another folder, with the name of their own.
      await chatList(page)
        .getByRole("button", { name: /^Folder: / })
        .click();
      await page.getByRole("menuitem", { name: "Open a folder…" }).click();
      const dialog = page.getByRole("dialog", { name: "Open a folder" });
      await dialog.getByRole("textbox", { name: "Folder path" }).fill(realApp.otherFolder);
      await dialog.getByRole("button", { name: "Open" }).click();
      await expect(dialog).toBeHidden();
      const home = basename(realApp.folder);
      await expect(moved).toHaveAccessibleName(`Seeded chat 1, in ${home}`, { timeout: 60_000 });
      await row(page, "Agents", "Seeded chat 2").click();
      await expect(transcript(page).getByText("Seeded chat 2").first()).toBeVisible({
        timeout: 60_000,
      });
      await expect(part(page, "Chats").getByRole("listitem")).toHaveCount(0);

      // Renamed and found from there too.
      await choose(page, "Seeded chat 2", "Rename");
      const field = chatList(page).getByRole("textbox", { name: "Chat title" });
      await field.fill("Watches the boards");
      await field.press("Enter");
      await expect(row(page, "Agents", "Watches the boards")).toBeVisible();
      const search = page.getByRole("searchbox", { name: "Search chats" });
      await search.fill("boards");
      await expect(part(page, "Agents").getByRole("listitem")).toHaveCount(1);
      await search.fill("");
      await expect(part(page, "Agents").getByRole("listitem")).toHaveCount(2);

      // Deleted, it is out of the list, also after a reload.
      await choose(page, "Watches the boards", "Delete…");
      await page
        .getByRole("alertdialog", { name: "Delete this chat?" })
        .getByRole("button", { name: "Delete" })
        .click();
      await expect(part(page, "Agents").getByRole("listitem")).toHaveCount(1);
      await page.reload();
      await expect(moved).toBeVisible({ timeout: 60_000 });
      await expect(part(page, "Agents").getByRole("listitem")).toHaveCount(1);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a chat that makes itself one moves, and a line in it says so; a phone's title has the menu too",
    async ({ realApp }) => {
      mkdirSync(screenshots, { recursive: true });
      const page = await realApp.open({ path: "/" });
      await row(page, "Chats", "Seeded chat 1").click();
      const box = messageBox(page);
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box.fill(`call_tool persistent_agent ${JSON.stringify({ persistent: true })}`);
      await box.press("Enter");
      await expect(row(page, "Agents", "Seeded chat 1")).toBeVisible({ timeout: 60_000 });
      const notice = transcript(page).locator('[data-custom-type="app-notice"]');
      await expect(notice).toContainText(
        "This chat is now a persistent agent, by its own choice. It is listed under Agents.",
        { timeout: 60_000 },
      );

      await page.setViewportSize({ width: 390, height: 844 });
      await page.screenshot({ path: join(screenshots, "persistent-said.png") });
      await page.getByRole("heading", { level: 1 }).getByRole("button").click();
      await expect(page.getByRole("menuitem", { name: "Pin" })).toHaveCount(0);
      await page.getByRole("menuitem", { name: "Move to Chats" }).click();
      await page.getByRole("button", { name: "Chats", exact: true }).click();
      await expect(row(page, "Chats", "Seeded chat 1")).toBeVisible();
      await page.screenshot({ path: join(screenshots, "persistent-phone.png") });
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "one messages everyone in its own name once its menu allows it, on a phone from the title too",
    async ({ realApp }) => {
      mkdirSync(screenshots, { recursive: true });
      const link = new LateAnswers();
      const page = await realApp.open({ path: "/", beforeLoad: link.attach });
      const may = page.getByRole("menuitemcheckbox", { name: "May message everyone" });
      const more = async (title: string) => {
        const at = chatList(page).getByRole("listitem").filter({ hasText: title });
        await at.hover();
        await at.getByRole("button", { name: "More" }).click();
      };
      // A normal chat cannot have it.
      await more("Seeded chat 1");
      await expect(page.getByRole("menuitem", { name: "Move to Agents" })).toBeVisible();
      await expect(may).toHaveCount(0);
      await page.getByRole("menuitem", { name: "Move to Agents" }).click();
      await expect(row(page, "Agents", "Seeded chat 1")).toBeVisible();

      link.stall();
      await more("Seeded chat 1");
      await expect(may).toHaveAttribute("aria-checked", "false");
      await may.click();
      await expect(may).toHaveAttribute("aria-checked", "true", { timeout: 2_000 });
      await page.screenshot({ path: join(screenshots, "persistent-may.png") });
      await page.keyboard.press("Escape");
      link.release();

      await row(page, "Agents", "Seeded chat 1").click();
      const box = messageBox(page);
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      const command = `broadcast -j '{"text":"The router restarts.","to":"all","hours":24}'`;
      await box.fill(`call_tool bash ${JSON.stringify({ command })}`);
      await box.press("Enter");
      await expect(transcript(page).getByText("Sent to all agents and chats").first()).toBeAttached(
        {
          timeout: 90_000,
        },
      );
      await part(page, "Agents").getByRole("button", { name: "Message to all" }).click();
      const sent = page
        .getByRole("dialog", { name: "Message to all" })
        .getByRole("region", { name: "Sent" });
      await expect(sent).toContainText("Seeded chat 1 to all agents and chats");
      await page.keyboard.press("Escape");

      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole("heading", { level: 1 }).getByRole("button").click();
      await expect(may).toHaveAttribute("aria-checked", "true");
      await may.click();
      await expect(may).toHaveAttribute("aria-checked", "false");
      await page.screenshot({ path: join(screenshots, "persistent-may-phone.png") });
      expect(realApp.problems).toEqual([]);
    },
  );
});
