import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, realTest, screenshots, startNewChat } from "./real-omp";
import { LateAnswers } from "./slow-link";

/**
 * Settings → App → What needs your yes, on real omp with a new chat always ready: the person changes the list, and the
 * next chat is told the new one, not the one that was ready before.
 */
realTest.use({ serverEnv: { OMP_APP_NEW_CHATS_READY: "1" } });

realTest(
  "what needs your yes is yours to change, and the next chat is told it",
  async ({ realApp }) => {
    realTest.setTimeout(300_000);
    mkdirSync(screenshots, { recursive: true });
    const link = new LateAnswers();
    const page = await realApp.open({ path: "/", beforeLoad: link.attach });
    const box = page.getByRole("textbox", { name: "Message", exact: true });
    const section = page.getByRole("region", { name: "Actions that need approval" });
    const list = section.getByRole("textbox", { name: "Actions that need approval, one per line" });
    const save = section.getByRole("button", { name: "Save list" });
    /** What the chat was told as it started. */
    const isTold = async (line: string, answer: "has" | "lacks"): Promise<void> => {
      await box.fill(`system_has ${line}`);
      await box.press("Enter");
      const said = page
        .getByRole("region", { name: "Transcript" })
        .getByText(`system ${answer} it`);
      await expect(said).toBeVisible({ timeout: 90_000 });
    };
    const newChat = async (of: Page): Promise<void> => {
      await startNewChat(of);
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
    };
    const settings = page.getByRole("button", { name: "Settings", exact: true });

    await newChat(page);
    await isTold("- Changing the direction of a project", "has");

    await settings.click();
    await list.scrollIntoViewIfNeeded();
    await expect(list).toHaveValue(
      /^Money, accounts and passwords\n(.+\n)+Changing the direction of a project$/,
    );
    await expect(save).toBeDisabled();
    await list.fill("Money, accounts and passwords\n\nMails to my professors\n");
    await save.click();
    await expect(save).toBeDisabled();
    await expect(list).toHaveValue("Money, accounts and passwords\nMails to my professors");
    await page.screenshot({ path: join(screenshots, "your-yes.png") });

    await page.keyboard.press("Escape");
    await expect(section).toHaveCount(0);
    await newChat(page);
    await isTold("- Mails to my professors", "has");
    await isTold("- Changing the direction of a project", "lacks");

    await settings.click();
    await section.getByRole("button", { name: "Use default list" }).click();
    await save.click();
    await expect(save).toBeDisabled();
    await expect(list).toHaveValue(/Changing the direction of a project$/);

    // What is typed while a save is on its way is neither lost nor taken for saved.
    link.hold(({ port, method }) => port === "A0.yourYes" && method === "save");
    await list.fill("Money");
    await save.click();
    await list.fill("Money\nMails");
    await expect.poll(() => link.waiting).toBe(1);
    link.release();
    await expect(save).toBeEnabled();
    await expect(list).toHaveValue("Money\nMails");
  },
);
