import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * The dashboard (#2836) on real omp: its button and Ctrl+Shift+D show it in the place of the chat, and pressed again give
 * the chat back; a reload keeps it; a rule made on it pauses the chat it lists while the clock is in the rule's hours
 * (omp's `/pause`), the chat says why, the held chats list it with its prompt cache still warm, Continue now lets it go,
 * and the activity says both, newest first; a removed rule leaves no rules.
 */
const dashboard = (page: Page) => page.locator('[data-tour="dashboard"]');
const paused = (page: Page) => page.locator('[data-tour="paused"]');
const button = (page: Page) => page.getByRole("button", { name: "Dashboard", exact: true });
const openDashboard = (page: Page) => button(page).click();

/** The clock `minutes` from now in `zone`, as `HH:MM`. */
function clockIn(page: Page, zone: string, minutes: number): Promise<string> {
  return page.evaluate(
    ([where, ahead]) =>
      new Intl.DateTimeFormat("en-GB", {
        timeZone: where,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(Date.now() + ahead * 60_000),
    [zone, minutes] as const,
  );
}

realTest.describe("new UI: the dashboard", () => {
  realTest.setTimeout(240_000);

  realTest(
    "a rule made on the dashboard pauses its chat in its hours, Continue now lets it go, and Ctrl+Shift+D opens it",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      const box = page.getByRole("textbox", { name: "Message" });
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box.fill("hello");
      await box.press("Enter");
      await expect(page.getByText("pong", { exact: true })).toBeVisible({ timeout: 90_000 });

      await openDashboard(page);
      await expect(dashboard(page).getByRole("heading", { name: "Dashboard" })).toBeVisible();
      await expect(button(page)).toHaveAttribute("aria-pressed", "true");
      await expect(box).toHaveCount(0);
      for (const name of ["Usage windows", "Pace", "Rules", "Paused by rules", "Activity"])
        await expect(dashboard(page).getByRole("region", { name, exact: true })).toBeVisible();
      const rules = dashboard(page).getByRole("region", { name: "Rules", exact: true });
      const held = dashboard(page).getByRole("region", { name: "Paused by rules" });
      await expect(rules).toContainText("No rules yet", { timeout: 30_000 });
      await expect(held).toContainText("No chats are paused by rules");
      // Hours that hold now, from two minutes ago to an hour from now, on the server's clock.
      const zoneLine = await rules.getByText(/Times are in the server's time zone/).textContent();
      const zone = /\((.+)\)/.exec(zoneLine ?? "")?.[1] ?? "UTC";
      await rules.getByRole("button", { name: "New rule" }).click();
      const editor = rules.getByRole("form", { name: "Edit rule" });
      await editor.getByLabel("Name").fill("Day hours");
      await editor.getByLabel("From").fill(await clockIn(page, zone, -2));
      await editor.getByLabel("To", { exact: true }).fill(await clockIn(page, zone, 60));
      await editor.getByRole("checkbox").first().check();
      await editor.getByRole("radio", { name: "All accounts together" }).click();
      await editor.getByRole("button", { name: "Save rule" }).click();

      await expect(rules.getByText("Day hours")).toBeVisible();
      await expect(rules).toContainText("accounts together");
      await expect(rules).toContainText("1 paused now", { timeout: 60_000 });
      // The button gives the chat back, which says why it waits; pressed again, the dashboard as it was.
      await button(page).click();
      await expect(button(page)).toHaveAttribute("aria-pressed", "false");
      await expect(paused(page)).toContainText("By the schedule of a usage rule · resumes", {
        timeout: 30_000,
      });
      await openDashboard(page);
      await expect(held).toContainText("Day hours. Within the set hours until", {
        timeout: 30_000,
      });
      // The hold began a moment ago.
      await expect(held).toContainText("The prompt cache is likely still available.");

      // Continue now: the chat goes on, and none is held.
      await held.getByRole("button", { name: "Continue now" }).click();
      await expect(held).toContainText("No chats are paused by rules", { timeout: 30_000 });

      // The activity says what happened, newest first.
      const done = dashboard(page).getByRole("region", { name: "Activity" }).getByRole("listitem");
      await expect(done.nth(0)).toContainText("Continued by you", { timeout: 30_000 });
      await expect(done.nth(0)).toContainText("Day hours: within the set hours");
      await expect(done.nth(1)).toContainText("Paused");
      await expect(done.nth(1)).toContainText("Day hours: within the set hours");
      await expect(done).toHaveCount(2);

      await rules.getByRole("button", { name: "Remove Day hours" }).click();
      await expect(rules).toContainText("No rules yet", { timeout: 30_000 });

      // A reload keeps it where it was; its key gives the chat back, and opens it again.
      await page.reload();
      await expect(dashboard(page).getByRole("heading", { name: "Dashboard" })).toBeVisible({
        timeout: 60_000,
      });
      await page.keyboard.press("Control+Shift+KeyD");
      await expect(dashboard(page)).toBeHidden();
      await expect(box).toBeFocused();
      await expect(paused(page)).toHaveCount(0);
      await page.keyboard.press("Control+Shift+KeyD");
      await expect(dashboard(page)).toBeVisible();
      await expect(button(page)).toHaveAttribute("aria-pressed", "true");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest.describe("omp's statistics", () => {
    // Shares open at the machine's Tailscale address; the test machine has none, so they listen on 127.0.0.1 here, as in
    // the ports specs.
    realTest.use({ serverEnv: { OMP_APP_SHARE_ADDRESS: "127.0.0.1" } });

    realTest(
      "omp's statistics in brief on the dashboard for each range, and the full page through a share of its own (#2836 D6)",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await startNewChat(page);
        const box = page.getByRole("textbox", { name: "Message" });
        await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await box.fill("hello");
        await box.press("Enter");
        await expect(page.getByText("pong", { exact: true })).toBeVisible({ timeout: 90_000 });
        await openDashboard(page);
        const stats = dashboard(page).getByRole("region", { name: "Statistics" });
        // The section bar brings it into view; in brief, read from omp's own page once it shows.
        await dashboard(page)
          .getByRole("navigation", { name: "Dashboard parts" })
          .getByRole("button", { name: "Statistics" })
          .click();
        // The totals, and the chat's model among the models by cost: omp's page reads the chats before each read. A
        // term's name is not its text, so the totals' terms are found by their text.
        const term = (text: string) =>
          stats.getByRole("term").filter({ hasText: new RegExp(`^${text}$`) });
        await expect(term("Requests")).toBeVisible({ timeout: 120_000 });
        await expect(term("Cost")).toBeVisible();
        await expect(stats.getByRole("table", { name: "Models by cost" })).toContainText(
          "fake-model",
        );
        const thirty = stats
          .getByRole("group", { name: "Over the last" })
          .getByRole("button", { name: "30 days" });
        await thirty.click();
        await expect(thirty).toHaveAttribute("aria-pressed", "true");
        await expect(term("Requests")).toBeVisible({ timeout: 60_000 });
        await expect(stats.getByRole("alert")).toHaveCount(0);
        await stats.getByRole("button", { name: "Show omp's statistics" }).click();
        // omp's page starts on the server and builds itself the first time.
        const open = stats.getByRole("link", { name: "Open omp's statistics" });
        await expect(open).toBeVisible({ timeout: 120_000 });
        const [shown] = await Promise.all([
          page.context().waitForEvent("page", { timeout: 30_000 }),
          open.click(),
        ]);
        await expect(shown).toHaveTitle("omp stats", { timeout: 60_000 });
        await shown.close();
        expect(realApp.problems).toEqual([]);
      },
    );
  });
});
