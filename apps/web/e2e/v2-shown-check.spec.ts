import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";
import { LateAnswers } from "./slow-link";

/**
 * A page whose chat stopped getting its events, with the link open and no error anywhere: the page says how far it is
 * every few seconds, the server finds it behind, and the page reads the chat again (`host.shown-check`). The owner sat in
 * front of a chat that had stopped updating while its replies came in (Dec 22).
 */
const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
const transcript = (page: Page) => page.getByRole("region", { name: "Transcript" });

realTest.describe("a chat that fell behind", () => {
  realTest.setTimeout(240_000);

  realTest("shows what it missed by itself, without a reload", async ({ realApp }) => {
    const writing = await realApp.open({ path: "/" });
    await startNewChat(writing);
    await expect(box(writing)).toHaveAttribute("placeholder", "Message omp", {
      timeout: 120_000,
    });
    await box(writing).fill("first");
    await box(writing).press("Enter");
    await expect(transcript(writing).getByText("pong")).toBeVisible({ timeout: 90_000 });

    // The same chat in a second window, which then loses all that the chat says.
    const link = new LateAnswers();
    const watching = await realApp.open({ path: "/", beforeLoad: link.attach });
    await watching
      .getByRole("navigation", { name: "Chats" })
      .getByRole("button", { name: /first/ })
      .first()
      .click();
    await expect(box(watching)).toHaveAttribute("placeholder", "Message omp", {
      timeout: 120_000,
    });
    await expect(transcript(watching).getByText("pong")).toBeVisible({ timeout: 90_000 });
    link.loseChatEvents();
    await box(writing).fill("second, unseen");
    await box(writing).press("Enter");
    await expect(transcript(writing).getByText("pong")).toHaveCount(2, { timeout: 90_000 });
    await expect(transcript(watching).getByText("second, unseen")).toHaveCount(0);

    await expect(transcript(watching).getByText("second, unseen")).toBeVisible({
      timeout: 60_000,
    });
    await expect(transcript(watching).getByText("pong")).toHaveCount(2);
    expect(realApp.problems).toEqual([]);
  });
});
