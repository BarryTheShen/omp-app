import type { Page } from "@playwright/test";
import { expect, realTest } from "./real-omp";

/**
 * The app's page from the device (`public/sw.js`): a load after the first is answered by the service worker with the page
 * it kept, which saved a connection and a round trip on a slow link. When the server's page names another build (an
 * update), a page that has just loaded reloads into it once its files are here, and the worker keeps the server's page.
 */
const PAGES = "omp-app-pages-v1";

/** The page the worker keeps for `/`, or null. */
function keptPage(page: Page): Promise<string | null> {
  return page.evaluate(async (name) => {
    const kept = await (await caches.open(name)).match(new URL("/", location.origin).href);
    return kept === undefined ? null : kept.text();
  }, PAGES);
}

/** Counts the page's loads from now on. */
function countLoads(page: Page): () => number {
  let loads = 0;
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) loads += 1;
  });
  return () => loads;
}

realTest.describe("new UI page kept on the device", () => {
  realTest.setTimeout(180_000);

  realTest(
    "a load after the first comes from the kept page, and a kept page of another build gives way to the server's",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const ready = page.getByRole("button", { name: "New chat" }).first();
      await expect(ready).toBeVisible({ timeout: 120_000 });
      await page.waitForFunction(() => navigator.serviceWorker?.controller != null, undefined, {
        timeout: 30_000,
      });
      // The worker took the page over after it loaded: the next load is the first it answers, and keeps.
      await page.reload();
      await expect(ready).toBeVisible({ timeout: 120_000 });
      await expect.poll(() => keptPage(page), { timeout: 30_000 }).toContain("/assets/index-");

      // Kept and current: a load comes from the worker and stays (no reload of its own).
      const loads = countLoads(page);
      await page.reload();
      await expect(ready).toBeVisible({ timeout: 120_000 });
      expect(
        await page.evaluate(
          () =>
            (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming)
              .workerStart > 0,
        ),
      ).toBe(true);
      await page.waitForTimeout(3_000);
      expect(loads()).toBe(1);

      // The kept page names another build, as after an update: the load shows it, then reloads into the server's once.
      // An older build's files are still in the browser (without them the worker asks the server for the page at once),
      // so it names one more file of this build, fetched before: a part the page loads only when it is needed.
      await page.evaluate(async (name) => {
        const cache = await caches.open(name);
        const key = new URL("/", location.origin).href;
        const kept = await cache.match(key);
        if (kept === undefined) throw new Error("no kept page");
        const html = await kept.text();
        const script = /\/assets\/index-[\w-]+\.js/.exec(html)?.[0];
        if (script === undefined) throw new Error("the page names no script");
        const parts = (await (await fetch(script)).text()).match(/assets\/[\w-]+\.js/g) ?? [];
        const part = parts.find((each) => !html.includes(each));
        if (part === undefined) throw new Error("the build has no part of its own");
        await (await fetch(`/${part}`)).arrayBuffer();
        const headers = new Headers(kept.headers);
        headers.delete("content-encoding");
        headers.delete("content-length");
        const older = html.replace("<head>", `<head><!-- OLDBUILD /${part} -->`);
        await cache.put(key, new Response(older, { headers }));
      }, PAGES);
      const reloads = countLoads(page);
      await page.reload();
      await expect.poll(reloads, { timeout: 30_000 }).toBe(2);
      await expect(ready).toBeVisible({ timeout: 120_000 });
      expect(await page.content()).not.toContain("OLDBUILD");
      expect(await keptPage(page)).not.toContain("OLDBUILD");
      await page.waitForTimeout(3_000);
      expect(reloads()).toBe(2);
    },
  );
});
