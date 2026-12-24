import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";

const workbench = (page: Page) =>
  page
    .getByRole("complementary", { name: "Side panel" })
    .getByRole("tabpanel", { name: "Workbench" });
const TIME = String.raw`(tomorrow )?\d{1,2}:\d{2} [AP]M`;

/** Has the chat's agent call one of its tools. */
async function callTool(page: Page, tool: string, params: unknown): Promise<void> {
  const box = page.getByRole("textbox", { name: "Message", exact: true });
  await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
  await box.fill(`call_tool ${tool} ${JSON.stringify(params)}`);
  await box.press("Enter");
}

realTest.describe("new UI: when a thread's work is there", () => {
  realTest.setTimeout(240_000);

  realTest(
    "the time a chat gives shows on the thread's row and head, with the first one once it moved, and goes as it closes",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await callTool(page, "thread_open", {
        title: "Mend the list",
        kind: "bug",
        text: "It jumps.",
        eta: "+90m",
      });
      await page.getByRole("button", { name: /^Workbench/ }).click();
      const row = workbench(page).getByRole("button", { name: /^Mend the list, Open/ });
      await expect(row).toContainText(new RegExp(`by ${TIME}`), { timeout: 60_000 });
      await expect(row).not.toContainText("was");
      const id = (await row.getAttribute("data-wb-open")) ?? "";

      await callTool(page, "thread_update", {
        id,
        text: "Half of it.",
        eta: "+5h",
        progress: { done: 1, total: 3, steps: ["Find", "Mend", "Ship"] },
      });
      const moved = new RegExp(`by ${TIME}, was ${TIME}`);
      await expect(row).toContainText(moved, { timeout: 60_000 });
      await page.screenshot({ path: "test-results/zz-times-row.png" });
      await row.click();
      const thread = workbench(page).getByRole("region", { name: "Thread: Mend the list" });
      await expect(thread).toContainText(moved, { timeout: 30_000 });
      await page.screenshot({ path: "test-results/zz-times-head.png" });

      // A page loaded again has it from the start.
      await page.reload();
      await expect(thread.or(row).first()).toContainText(moved, { timeout: 60_000 });

      await callTool(page, "thread_state", { id, state: "closed" });
      await expect(workbench(page).getByText(moved)).toHaveCount(0, { timeout: 60_000 });
      expect(realApp.problems).toEqual([]);
    },
  );
});
