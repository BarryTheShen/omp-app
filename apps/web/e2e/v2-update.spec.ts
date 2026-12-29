import type { WebSocketRoute } from "@playwright/test";
import { expect, realTest } from "./real-omp";

/**
 * An open page learns that the app was updated (#2787): a release or a UI deploy serves another build, while the page
 * keeps running its own until it reloads, and the server's answers can stop fitting it. Once the page is shown again
 * and the served page names another build, a banner offers Reload; while the served build is its own, nothing shows.
 */
realTest(
  "a page offers Reload once the app serves another build than the one it runs",
  async ({ realApp }) => {
    const page = await realApp.open({ path: "/" });
    await expect(page.locator("[data-app-root='true']")).toBeVisible({ timeout: 30_000 });
    const banner = page.getByRole("status").filter({ hasText: "The app was updated" });

    // Shown again while the same build is served: no banner.
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await page.waitForTimeout(1_000);
    await expect(banner).toHaveCount(0);

    // The app serves another build now; the page asks once it is shown again.
    await page.route("**/", async (route) => {
      if (route.request().resourceType() !== "fetch") return route.fallback();
      const served = await route.fetch();
      const html = (await served.text()).replace(
        /\/assets\/index-[A-Za-z0-9_-]+\.js/,
        "/assets/index-AnotherBuild.js",
      );
      return route.fulfill({ response: served, body: html });
    });
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(banner).toBeVisible({ timeout: 10_000 });
    await expect(banner.getByRole("button", { name: "Reload" })).toBeVisible();
    expect(realApp.problems).toEqual([]);
  },
);

/**
 * With chats on pi on the server's computer Go back can lead to another release than the one from before the update
 * (`app-updates.ts`): Settings names that one and says why. The two answers are the page's to read here, since no server
 * under test was ever updated.
 */
realTest(
  "Settings says where Go back goes when it is not the release before",
  async ({ realApp }) => {
    const why =
      "Going back stops at omp-app 0.3.9: 0.3.7, which ran here before the update, is too old.";
    const answers: Record<string, unknown> = {
      appUpdates: {
        installed: "0.3.10",
        latest: null,
        checkedAt: null,
        install: { possible: true },
        job: null,
        last: { from: "0.3.9", to: "0.3.10", at: "2026-12-29T09:00:00.000Z" },
      },
      goesBackTo: { to: "0.3.9", why },
    };
    const page = await realApp.open({
      path: "/",
      beforeLoad: (opened) =>
        opened.routeWebSocket(/\/ws/, (socket: WebSocketRoute) => {
          const server = socket.connectToServer();
          socket.onMessage((message) => {
            const frame = JSON.parse(String(message)) as {
              type: string;
              id: string;
              method?: string;
            };
            const value = frame.type === "call" ? answers[frame.method ?? ""] : undefined;
            if (value === undefined) server.send(message);
            else socket.send(JSON.stringify({ type: "result", id: frame.id, ok: true, value }));
          });
        }),
    });
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings
      .getByRole("navigation", { name: "Settings sections" })
      .getByRole("button", { name: "App", exact: true })
      .click();
    await expect(settings.getByText(why)).toBeVisible();
    await expect(settings.getByText("Updated from", { exact: false })).toHaveCount(0);
    await expect(settings.getByRole("button", { name: "Go back to 0.3.9" })).toBeVisible();
    expect(realApp.problems).toEqual([]);
  },
);
