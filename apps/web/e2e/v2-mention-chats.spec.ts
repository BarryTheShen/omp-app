import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { chatList, chatRow, transcript } from "./middle";
import { expectInNotices } from "./notices";
import { expect, realTest, screenshots, waitForFiniteAnimations } from "./real-omp";

/**
 * Another chat named in a message by `@`, on real omp: the persistent agents first, then the chats whose name fits. The
 * name is one piece in the box and a link in the message, which opens the chat, in a chat and in a Workbench thread.
 */
const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
const menu = (page: Page) => page.getByRole("listbox", { name: "Chats and files to mention" });
const named = (page: Page, name: string) =>
  transcript(page).getByRole("link", { name: `@${name}`, exact: true });

async function openChat(page: Page, title: string): Promise<void> {
  await chatRow(page, title).click();
  await expect(chatRow(page, title)).toHaveAttribute("aria-current", "true");
  await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
}

const atRest = (page: Page) =>
  expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0, {
    timeout: 90_000,
  });

realTest.describe("chats named with @", () => {
  realTest.setTimeout(240_000);
  realTest.use({
    seedSessions: 3,
    seedWorkspace: { files: { "seeds.txt": "carrots\n" }, gitRepo: true },
  });

  realTest(
    "the agent stands first, the name goes as one piece, its link opens the chat, and Edit brings it back whole",
    async ({ realApp }) => {
      mkdirSync(screenshots, { recursive: true });
      const page = await realApp.open({ path: "/" });
      await page.setViewportSize({ width: 1600, height: 900 });
      const row = chatList(page).getByRole("listitem").filter({ hasText: "Seeded chat 1" });
      await row.hover();
      await row.getByRole("button", { name: "More" }).click();
      await page.getByRole("menuitem", { name: "Move to Agents" }).click();
      await expect(
        chatList(page).getByRole("region", { name: "Agents", exact: true }),
      ).toContainText("Seeded chat 1");

      await openChat(page, "Seeded chat 2");
      // The agents stand at once; the other chats come once something of their name is typed, and never this one.
      await box(page).pressSequentially("ask @");
      const options = menu(page).getByRole("option");
      await expect(options.first()).toHaveText("Seeded chat 1Persistent agent");
      await box(page).pressSequentially("SEED");
      // The highlight stays where it went as the folder's files come after the chats.
      await box(page).press("ArrowDown");
      await expect(options).toHaveText([
        "Seeded chat 1Persistent agent",
        "Seeded chat 3Chat",
        "seeds.txt",
      ]);
      await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
      await box(page).press("ArrowUp");
      await waitForFiniteAnimations(page);
      await page.screenshot({ path: join(screenshots, "v2-mention-chats-menu.png") });
      await box(page).press("Enter");
      await expect(box(page)).toHaveValue("ask @Seeded chat 1 ");
      await expect(menu(page)).toHaveCount(0);
      await box(page).pressSequentially("what it did");
      await box(page).press("Enter");
      await expect(named(page, "Seeded chat 1")).toBeVisible();
      await atRest(page);
      await expect(transcript(page)).not.toContainText(/omp-chat:|<mention/);
      await page.screenshot({ path: join(screenshots, "v2-mention-chats-sent.png") });

      // The message has it in the chat's file: the page read again draws it the same.
      await page.reload();
      await named(page, "Seeded chat 1").click();
      await expect(chatRow(page, "Seeded chat 1")).toHaveAttribute("aria-current", "true");
      await openChat(page, "Seeded chat 2");
      await transcript(page).getByText("what it did").first().hover();
      await page.getByRole("button", { name: "Edit this message" }).last().click();
      await expect(box(page)).toHaveValue("ask @Seeded chat 1 what it did");
      await box(page).press("Enter");
      await expect(named(page, "Seeded chat 1")).toBeVisible();
      await atRest(page);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "in a Workbench thread the name is a link too, its row and title have it alone, and its chat is told which one it is",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await page.setViewportSize({ width: 1600, height: 900 });
      await openChat(page, "Seeded chat 2");
      await page
        .getByRole("navigation", { name: "Side panel" })
        .getByRole("button", { name: /^Workbench/ })
        .click();
      const panel = page
        .getByRole("complementary", { name: "Side panel" })
        .getByRole("tabpanel", { name: "Workbench" });
      const message = panel.getByRole("textbox", { name: "Message the Workbench" });
      await message.pressSequentially("look at @chat 3");
      await panel.getByRole("option", { name: /^Seeded chat 3/ }).click();
      await expect(message).toHaveValue("look at @Seeded chat 3 ");
      await message.press("Enter");
      const thread = panel.getByRole("region", { name: "Thread: look at @Seeded chat 3" });
      const link = thread.getByRole("link", { name: "@Seeded chat 3", exact: true });
      await expect(link).toBeVisible({ timeout: 60_000 });
      await expect(thread).not.toContainText("omp-chat:");
      await expectInNotices(transcript(page), "@Seeded chat 3 is the chat");
      await link.click();
      await expect(chatRow(page, "Seeded chat 3")).toHaveAttribute("aria-current", "true");
      expect(realApp.problems).toEqual([]);
    },
  );
});
