import type { Locator, Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * A chat's helpers (omp's subagents) under it in the chat list, and one of them in the middle like a chat, on real omp:
 * `spawn_two_steerable` starts `FirstProbe` and `SecondProbe`, which work until a message that starts with `steer_probe:`
 * reaches them.
 */
realTest.describe("new UI helpers in the chat list", () => {
  realTest.setTimeout(240_000);
  const CHAT = "spawn_two_steerable";
  /** What one that works shows in its log: its first command, or how many calls there were by then. */
  const STEPS = /steer-wait|\d+ tool calls/;
  const box = (page: Page) => page.getByRole("textbox", { name: "Message", exact: true });
  const list = (page: Page) => page.getByRole("navigation", { name: "Chats" });
  const chatRow = (page: Page) =>
    list(page).getByRole("button", { name: new RegExp(`^${CHAT}(,|$)`) });
  const arrow = (page: Page) => list(page).getByRole("button", { name: /^\d+ subagents?(,|$)/ });
  const rows = (page: Page) => list(page).getByRole("list", { name: `Subagents of ${CHAT}` });
  const helper = (page: Page, name: string) =>
    rows(page).getByRole("button", { name: new RegExp(`^${name}, `) });
  const view = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
  const heightOf = async (row: Locator) => (await row.boundingBox())?.height;

  async function begin(page: Page, words: string): Promise<void> {
    await startNewChat(page);
    await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
    await box(page).fill(words);
    await box(page).press("Enter");
  }

  async function write(page: Page, name: string, words: string): Promise<void> {
    const message = view(page, name).getByRole("textbox", { name: `Message ${name}` });
    await message.fill(words);
    await message.press("Enter");
  }

  realTest(
    "two at work show under their chat while another is open; one opens, takes a message, the other stops, and its chat's name leads back",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await begin(page, CHAT);
      await expect(chatRow(page)).toBeVisible({ timeout: 60_000 });
      const height = await heightOf(chatRow(page));
      await startNewChat(page);

      await expect(chatRow(page)).toHaveAccessibleName(/, 2 subagents, 2 working$/, {
        timeout: 60_000,
      });
      expect(await heightOf(chatRow(page))).toBe(height);
      // Folded at first.
      await expect(arrow(page)).toHaveAttribute("aria-expanded", "false");
      await expect(rows(page)).toHaveCount(0);
      await arrow(page).click();
      await expect(helper(page, "FirstProbe")).toBeVisible({ timeout: 30_000 });
      await expect(helper(page, "SecondProbe")).toBeVisible();
      expect(await heightOf(chatRow(page))).toBe(height);

      await helper(page, "FirstProbe").click();
      const first = view(page, "FirstProbe");
      await expect(first).toBeFocused();
      await expect(helper(page, "FirstProbe")).toHaveAttribute("aria-current", "true");
      await expect(first.getByText("Working", { exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(first.getByRole("region", { name: "FirstProbe's transcript" })).toContainText(
        STEPS,
        {
          timeout: 30_000,
        },
      );
      // What it was told stands over its log, and not in it once more.
      await first.getByRole("button", { name: "Instructions" }).click();
      await expect(first.getByText(/nested_steer_child: keep taking steps/)).toHaveCount(1);
      await first.getByRole("button", { name: "Instructions" }).click();

      // The rows stand still for as long as the mouse moves over the list, and say what is so.
      const at = await helper(page, "FirstProbe").boundingBox();
      let aims = true;
      const aiming = (async () => {
        for (let x = 20; aims; x = 41 - x) {
          await page.mouse.move((at?.x ?? 0) + x, (at?.y ?? 0) + 8);
          await page.waitForTimeout(200);
        }
      })().catch(() => undefined);
      const order = () => rows(page).getByRole("button").allInnerTexts();
      await write(page, "FirstProbe", "steer_probe: wrap up");
      await expect(first.getByText("Finished", { exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(helper(page, "FirstProbe")).toHaveAccessibleName(/^FirstProbe, Finished/, {
        timeout: 30_000,
      });
      expect((await order()).map((text) => text.split("\n")[0]).slice(0, 2)).toEqual([
        "FirstProbe",
        "SecondProbe",
      ]);
      // A mouse that only lies there holds nothing up.
      aims = false;
      await aiming;
      await expect
        .poll(async () => (await order()).map((text) => text.split("\n")[0]).slice(0, 2))
        .toEqual(["SecondProbe", "FirstProbe"]);
      await expect(chatRow(page)).toHaveAccessibleName(/, 2 subagents, 1 working$/);

      await helper(page, "SecondProbe").click();
      const second = view(page, "SecondProbe");
      await second.getByRole("button", { name: "Stop", exact: true }).click();
      await expect(second.locator("header").getByText("Stopped", { exact: true })).toBeVisible({
        timeout: 30_000,
      });
      await expect(second.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
      await expect(chatRow(page)).toHaveAccessibleName(/, 2 subagents$/, { timeout: 30_000 });

      // Its chat's name leads back, and the chat's box has the caret.
      await second.getByRole("button", { name: `Back to ${CHAT}` }).click();
      await expect(second).toHaveCount(0);
      await expect(box(page)).toBeFocused();
      await expect(chatRow(page)).toHaveAttribute("aria-current", "true");

      // The last row shows all of them beside the chat.
      await rows(page)
        .getByRole("button", { name: `All 2 subagents of ${CHAT}` })
        .click();
      const all = page.getByRole("region", { name: "Subagents", exact: true });
      await expect(all.getByRole("listitem")).toHaveCount(2, { timeout: 30_000 });
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a reload stays on a helper with its chat's rows unfolded, and Back goes to what was before it",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await begin(page, CHAT);
      await arrow(page).click({ timeout: 60_000 });
      await helper(page, "SecondProbe").click({ timeout: 30_000 });
      const second = view(page, "SecondProbe");
      const log = second.getByRole("region", { name: "SecondProbe's transcript" });
      await expect(log).toContainText(STEPS, { timeout: 30_000 });

      await page.reload();
      await expect(log).toContainText(STEPS, { timeout: 60_000 });
      await expect(second.getByText("Working", { exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(helper(page, "SecondProbe")).toHaveAttribute("aria-current", "true");

      await page.goBack();
      await expect(second).toHaveCount(0);
      await expect(box(page)).toBeVisible();
      await page.goForward();
      await expect(second).toBeVisible();
      // Esc is the way back too, and stops nothing.
      await page.keyboard.press("Escape");
      await expect(second).toHaveCount(0);
      await expect(chatRow(page)).toHaveAccessibleName(/, 2 subagents, 2 working$/);
    },
  );

  realTest(
    "one that has finished is there after a server restart, and a message wakes it",
    async ({ realApp }) => {
      // The restart closes the old page's connection.
      realApp.allowProblem(/WebSocket|401|403|expired/i);
      const page = await realApp.open({ path: "/" });
      const context = page.context();
      await begin(page, "spawn_subagent");
      const one = page.getByRole("navigation", { name: "Chats" });
      await expect(one.getByRole("button", { name: "1 subagent", exact: true })).toBeVisible({
        timeout: 90_000,
      });
      await expect(page.getByRole("button", { name: /^Background job completed/ })).toBeVisible({
        timeout: 60_000,
      });
      await page.waitForTimeout(1_500);
      await page.close();
      await realApp.restartServer();

      const again = await realApp.open({ path: "/", context });
      const nav = again.getByRole("navigation", { name: "Chats" });
      await nav.getByRole("button", { name: "1 subagent", exact: true }).click({ timeout: 60_000 });
      await nav.getByRole("button", { name: /^NestedProbe, Finished/ }).click({ timeout: 30_000 });
      // Alone it has no row under it that leads to all of them.
      await expect(nav.getByRole("button", { name: /^All .*subagents of/ })).toHaveCount(0);
      const nested = view(again, "NestedProbe");
      await expect(nested.getByRole("region", { name: "NestedProbe's transcript" })).toContainText(
        "Nested probe completed",
        { timeout: 30_000 },
      );
      const message = nested.getByRole("textbox", { name: "Message NestedProbe" });
      await expect(message).toHaveAttribute(
        "placeholder",
        "Subagent finished. Message it to resume.",
        { timeout: 60_000 },
      );
      await write(again, "NestedProbe", "slow_tool 5");
      await expect(nested.getByText("Working", { exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(nested.getByText("Finished", { exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(nested.getByRole("region", { name: "NestedProbe's transcript" })).toContainText(
        "slow_tool 5",
      );
    },
  );

  realTest(
    "on a phone the arrow shows them in the list, one fills the screen, and its chat's name leads back",
    async ({ realApp, browser }) => {
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
      });
      const page = await realApp.open({ path: "/", context });
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box(page).fill(CHAT);
      await page.getByRole("button", { name: "Send" }).tap();
      await page.getByRole("button", { name: /^Chats/ }).tap();
      await expect(chatRow(page)).toHaveAccessibleName(/, 2 subagents, 2 working$/, {
        timeout: 60_000,
      });
      const size = await arrow(page).boundingBox();
      expect(Math.min(size?.width ?? 0, size?.height ?? 0)).toBeGreaterThanOrEqual(44);
      await arrow(page).tap();
      await helper(page, "FirstProbe").tap({ timeout: 30_000 });

      const first = view(page, "FirstProbe");
      await expect(first).toBeVisible();
      await expect(list(page)).toBeHidden();
      await expect(first.getByRole("region", { name: "FirstProbe's transcript" })).toContainText(
        STEPS,
        {
          timeout: 60_000,
        },
      );
      // Nothing of it is wider than the screen.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
      await first.getByRole("textbox", { name: "Message FirstProbe" }).fill("steer_probe: done");
      await first.getByRole("button", { name: "Send" }).tap();
      await expect(first.getByText("Finished", { exact: true })).toBeVisible({ timeout: 60_000 });
      await first.getByRole("button", { name: `Back to ${CHAT}` }).tap();
      await expect(first).toHaveCount(0);
      await expect(box(page)).toBeVisible();
      expect(realApp.problems).toEqual([]);
      await context.close();
    },
  );
});
