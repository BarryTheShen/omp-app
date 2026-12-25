import type { Page } from "@playwright/test";
import { Between } from "./between";
import { expect, type RealApp, realTest } from "./real-omp";

/**
 * The app's page and files from the device (`public/sw.js`): a load after the first is answered by the service worker with
 * the page and the files it kept, whatever the browser does at a reload (WebKit, the desktop app's window and the iPhone's
 * browser, fetches all of them again: up to two minutes of a window that stood still over the owner's line). When the
 * server's page names another build (an update), a page that has just loaded reloads into it once its files are here, and
 * the worker keeps the server's page.
 */
const PAGES = "omp-app-pages-v1";
const FILES = "omp-app-files-v1";

/** The page the worker keeps for `/`, or null. */
function keptPage(page: Page): Promise<string | null> {
  return page.evaluate(async (name) => {
    const kept = await (await caches.open(name)).match(new URL("/", location.origin).href);
    return kept === undefined ? null : kept.text();
  }, PAGES);
}

/** Whether every file the kept page names is kept too. */
function keptWhole(page: Page): Promise<boolean> {
  return page.evaluate(
    async ([pages, files]) => {
      const kept = await (await caches.open(pages)).match(new URL("/", location.origin).href);
      const names = (await kept?.text())?.match(/\/assets\/[\w.-]+\.(?:js|css)/g) ?? [];
      const cache = await caches.open(files);
      const here = await Promise.all(names.map((name) => cache.match(new URL(name, origin).href)));
      return names.length > 0 && here.every((one) => one !== undefined);
    },
    [PAGES, FILES] as const,
  );
}

/** Counts the page's loads from now on (a step to another place is no load). */
function countLoads(page: Page): () => number {
  let loads = 0;
  page.on("domcontentloaded", () => {
    loads += 1;
  });
  return () => loads;
}

/** The app's address with something in between (`between.ts`), for the length of `work`. */
async function throughBetween(
  realApp: RealApp,
  work: (between: Between) => Promise<void>,
): Promise<void> {
  const near = await realApp.open({ path: "/" });
  const between = await Between.start(Number(new URL(near.url()).port));
  try {
    await work(between);
  } finally {
    await between.close();
  }
}

/** The dashboard's own script: a part of the app that loads a little after the rest. */
const DASHBOARD = /^\/assets\/DashboardPage-[\w-]+\.js$/;
const openDashboard = (page: Page) =>
  page
    .getByRole("button", { name: /^Dashboard(,|$)/ })
    .first()
    .click();
const dashboard = (page: Page) => page.locator('[data-tour="dashboard"]');

export function definePageCacheChecks(engine: "chromium" | "webkit"): void {
  realTest.describe(
    `new UI page kept on the device in ${engine === "webkit" ? "WebKit" : "Chromium"}`,
    () => {
      realTest.setTimeout(180_000);

      realTest(
        "a load after the first comes from the device, page and files, and a kept page of another build gives way to the server's",
        async ({ realApp }) => {
          const page = await realApp.open({ path: "/" });
          const ready = page.getByRole("button", { name: "New chat" }).first();
          await expect(ready).toBeVisible({ timeout: 120_000 });
          await page.waitForFunction(() => navigator.serviceWorker?.controller != null, undefined, {
            timeout: 30_000,
          });
          // The worker took the page over after it loaded, and sees to it a little later that this build is here whole.
          await expect.poll(() => keptWhole(page), { timeout: 40_000 }).toBe(true);

          // Kept and current: a load comes from the worker, its page and its script, and stays (no reload of its own).
          await page.evaluate(
            async ([pages, files]) => {
              const cache = await caches.open(pages);
              const key = new URL("/", location.origin).href;
              const kept = await cache.match(key);
              if (kept === undefined) throw new Error("no kept page");
              const type = { "content-type": "text/html;charset=utf-8" };
              const html = await kept.text();
              await cache.put(
                key,
                new Response(html.replace("<head>", "<head><!-- KEPT HERE -->"), { headers: type }),
              );
              const name = /\/assets\/index-[\w-]+\.js/.exec(html)?.[0];
              if (name === undefined) throw new Error("the page names no script");
              const scripts = await caches.open(files);
              const url = new URL(name, location.origin).href;
              const script = await scripts.match(url);
              if (script === undefined) throw new Error("its script is not kept");
              const words = await script.text();
              await scripts.put(
                url,
                new Response(`${words}\nwindow.keptHere = true;`, { headers: script.headers }),
              );
            },
            [PAGES, FILES] as const,
          );
          const loads = countLoads(page);
          await page.reload();
          await expect(ready).toBeVisible({ timeout: 120_000 });
          expect(await page.content()).toContain("KEPT HERE");
          expect(await page.evaluate(() => (window as { keptHere?: boolean }).keptHere)).toBe(true);
          await page.waitForTimeout(3_000);
          expect(loads()).toBe(1);

          // The kept page names another build, as after an update: the load shows it, then reloads into the server's once.
          // An older build's files are still here (without them the worker asks the server for the page at once), so it names
          // one more file of this build, fetched before: a part the page loads only when it is needed.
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
            const older = html.replace("<head>", `<head><!-- OLDBUILD /${part} -->`);
            await cache.put(
              key,
              new Response(older, { headers: { "content-type": "text/html;charset=utf-8" } }),
            );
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

      realTest(
        "a part of the app on its way as an update's worker comes is not lost: that one takes over after it",
        async ({ realApp }) => {
          await throughBetween(realApp, async (between) => {
            const part = between.hold(DASHBOARD);
            const page = await realApp.open({ path: "/", host: between.host });
            await page.waitForFunction(
              () => navigator.serviceWorker?.controller != null,
              undefined,
              { timeout: 30_000 },
            );
            await part.asked;
            between.change(/^\/sw\.js$/, (text) => `${text}\n// Another worker.`);
            await page.evaluate(async () => {
              const mine = window as unknown as { takenOver?: boolean };
              navigator.serviceWorker.addEventListener("controllerchange", () => {
                mine.takenOver = true;
              });
              await (await navigator.serviceWorker.getRegistration())?.update();
            });
            const newer = () =>
              page.evaluate(async () => {
                const known = await navigator.serviceWorker.getRegistration();
                const { takenOver } = window as unknown as { takenOver?: boolean };
                return takenOver === true ? "took over" : (known?.waiting?.state ?? "none");
              });
            await expect.poll(newer, { timeout: 15_000 }).toBe("installed");
            await openDashboard(page);
            // Its turn is looked for again every five seconds.
            await page.waitForTimeout(6_000);
            expect(await newer()).toBe("installed");
            part.letGo();
            await expect(dashboard(page)).toBeVisible({ timeout: 30_000 });
            await expect.poll(newer, { timeout: 30_000 }).toBe("took over");
          });
        },
      );

      // In Chromium, which asks for such a script no more, as the desktop app's window (WebKitGTK) does. Playwright's WebKit
      // keeps a 404 over the reload too, but a server gives none for a file it has.
      if (engine === "chromium")
        for (const width of [1280, 390])
          realTest(
            `a part whose script was lost comes when it is wanted, the app loaded again if need be, at ${width} px`,
            async ({ realApp }) => {
              realApp.allowProblem(
                /did not load|Failed to load resource|Importing a module|dynamically imported/,
              );
              await throughBetween(realApp, async (between) => {
                const gone = between.refuse(DASHBOARD, 404);
                const page = await realApp.open({
                  path: "/",
                  host: between.host,
                  beforeLoad: (fresh) => fresh.setViewportSize({ width, height: 844 }),
                });
                // Loaded ahead, and lost with no word about it.
                await gone.asked;
                await page.waitForTimeout(1_000);
                gone.stop();
                if (width < 640)
                  await page
                    .getByRole("button", { name: /^Chats(,|$)/ })
                    .first()
                    .click();
                await openDashboard(page);
                await expect(dashboard(page)).toBeVisible({ timeout: 30_000 });
                await expect(page.getByText("This part could not be shown.")).toHaveCount(0);
              });
            },
          );

      realTest(
        "while the app's files are on their way the window says so, and offers to try again when one does not come",
        async ({ realApp }) => {
          realApp.allowProblem(/Failed to load resource|due to access control checks/);
          const script = /\/assets\/index-[\w-]+\.js$/;
          let letGo = (): void => undefined;
          // Its opening waits for its files, which the test holds: the page itself comes by the way.
          let opening: Promise<Page> | undefined;
          const page = await new Promise<Page>((resolve, reject) => {
            opening = realApp.open({
              path: "/",
              expectApp: false,
              beforeLoad: async (fresh) => {
                await fresh.route(script, async (route) => {
                  await new Promise<void>((go) => {
                    letGo = go;
                  });
                  await route.abort();
                });
                resolve(fresh);
              },
            });
            opening.catch(reject);
          });
          await expect(page.getByText("Loading the app…")).toBeVisible({ timeout: 30_000 });
          letGo();
          await opening;
          await expect(page.getByText("The app's files did not all come.")).toBeVisible();
          await expect(page.getByText("Loading the app…")).toBeHidden();
          await page.unroute(script);
          await page.getByRole("button", { name: "Try again" }).click();
          await expect(page.getByRole("button", { name: "New chat" }).first()).toBeVisible({
            timeout: 120_000,
          });
          await expect(page.locator("#boot")).toHaveCount(0);
        },
      );
    },
  );
}
