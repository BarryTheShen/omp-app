import { BadLine } from "../../../packages/server/test/bad-line/bad-line";
import { expect, realTest } from "../e2e/real-omp";
import { CLEAR, LINE_HOST } from "./app";

/**
 * The parts of the app a page loads after it stands (Settings, the dashboard): a browser gives a script it could not
 * load no second try for as long as the page lives, so one that the line loses is fetched again by the app's service
 * worker (`apps/ui/public/sw.js`).
 */
realTest(
  "a part of the app that the line loses on its way comes once the line is back",
  async ({ realApp }) => {
    // What breaks says so in the browser's console.
    realApp.allowProblem(/^console error: (?:WebSocket connection|Failed to load resource)/);
    const near = await realApp.open({ path: "/" });
    const port = Number(new URL(near.url()).port);
    const line = await BadLine.start({
      listen: { host: LINE_HOST, port },
      to: { host: "127.0.0.1", port },
      weather: CLEAR,
    });
    try {
      const page = await realApp.open({ path: "/", host: "localhost" });
      await page.waitForFunction(() => navigator.serviceWorker?.controller != null, undefined, {
        timeout: 30_000,
      });
      // As after an update: the page is new here, and none of its files are in the browser yet.
      const browser = await page.context().newCDPSession(page);
      await browser.send("Network.clearBrowserCache");
      await page.evaluate(() => caches.delete("omp-app-files-v1"));
      let cutting: ReturnType<typeof setInterval> | undefined;
      page.on("request", (request) => {
        if (cutting !== undefined || !/\/SettingsPage-[^/]+\.js$/.test(request.url())) return;
        // It takes a second to come, and all that is on its way breaks before that, what is tried again at once too.
        line.become({ delayMs: 50, bytesPerSecond: 40_000 });
        cutting = setInterval(() => line.cut(), 200);
        setTimeout(() => {
          clearInterval(cutting);
          line.become(CLEAR);
        }, 2_000);
      });
      await page.reload();
      await expect.poll(() => cutting !== undefined, { timeout: 60_000 }).toBe(true);
      await page.waitForTimeout(2_500);
      await page
        .getByRole("navigation", { name: "Chats" })
        .getByRole("button", { name: "Settings", exact: true })
        .click();
      await expect(
        page
          .getByRole("dialog", { name: "Settings" })
          .getByRole("region", { name: "App settings" }),
      ).toBeVisible({ timeout: 20_000 });
    } finally {
      await line.close();
    }
  },
);
