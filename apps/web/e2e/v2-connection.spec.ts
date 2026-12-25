import type { Page, WebSocketRoute } from "@playwright/test";
import { expect, type RealApp, realTest } from "./real-omp";

/** The connection dot in the sidebar's foot, by the state it says. */
const dot = (page: Page, words: string) =>
  page.getByRole("button", { name: `Connection: ${words}`, exact: true });

/** Every state the dot has said since this was called, in order, without repeats. */
async function recordDot(page: Page): Promise<() => Promise<readonly string[]>> {
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as unknown as { dotSeen: string[] }).dotSeen = seen;
    const read = (): void => {
      const label =
        document.querySelector('[data-tour="connection"]')?.getAttribute("aria-label") ?? "";
      if (label !== "" && seen.at(-1) !== label) seen.push(label);
    };
    read();
    new MutationObserver(read).observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["aria-label"],
    });
  });
  return () => page.evaluate(() => (window as unknown as { dotSeen: string[] }).dotSeen);
}

/** The connection indicator and the link check (#2789). */
realTest.describe("new UI: the connection to the app", () => {
  realTest.setTimeout(180_000);

  realTest(
    "the dot says reconnecting while the server is away, through tries that fail, and connected again",
    async ({ realApp }) => {
      realApp.allowProblem(/WebSocket/i);
      let connections = 0;
      let refuse = 0;
      let first: WebSocketRoute | null = null;
      const page = await realApp.open({
        path: "/",
        beforeLoad: (opened) =>
          opened.routeWebSocket(/\/ws/, (socket: WebSocketRoute) => {
            connections += 1;
            // The server is away: a try is turned away as soon as it is made.
            if (refuse > 0) {
              refuse -= 1;
              void socket.close({ code: 1001, reason: "going away" });
              return;
            }
            if (first === null) first = socket;
            socket.connectToServer();
          }),
      });
      await expect(dot(page, "Connected")).toBeVisible({ timeout: 60_000 });
      const seen = await recordDot(page);
      // The link drops, and the next two tries fail before one gets through.
      refuse = 2;
      await (first as WebSocketRoute | null)?.close({ code: 1001, reason: "going away" });
      await expect(dot(page, "Connected")).toBeVisible({ timeout: 60_000 });
      expect(connections).toBe(4);
      expect(await seen()).toEqual([
        "Connection: Connected",
        "Connection: Reconnecting…",
        "Connection: Connected",
      ]);
    },
  );

  realTest(
    "a link that stops answering (not even the server's beat comes) is replaced by a spare made ready beside it, with no Reconnecting in between",
    async ({ realApp }) => {
      let connections = 0;
      let silent = false;
      const page = await realApp.open({
        path: "/",
        beforeLoad: (opened) =>
          opened.routeWebSocket(/\/ws/, (socket: WebSocketRoute) => {
            connections += 1;
            const number = connections;
            const held: (string | Buffer)[] = [];
            let server: WebSocketRoute | null = null;
            const join = (): void => {
              const joined = socket.connectToServer();
              server = joined;
              // The first link goes quiet on cue: nothing from the server reaches the page any more.
              joined.onMessage((message) => {
                if (!(silent && number === 1)) socket.send(message);
              });
              for (const message of held) joined.send(message);
            };
            socket.onMessage((message) => {
              if (server === null) held.push(message);
              else server.send(message);
            });
            // A new link takes a few seconds to reach the server, so its state can be seen meanwhile.
            if (number === 1) join();
            else setTimeout(join, 4_000);
          }),
      });
      await expect(dot(page, "Connected")).toBeVisible({ timeout: 60_000 });
      const seen = await recordDot(page);
      const quiet = Date.now();
      silent = true;
      // About 7 s of silence: a spare goes (its link takes 4 s to reach the server); about 11 s: it takes the link's place.
      await expect.poll(() => connections, { timeout: 20_000 }).toBe(2);
      const spareAt = Date.now() - quiet;
      expect(spareAt).toBeGreaterThan(5_000);
      expect(spareAt).toBeLessThan(10_000);
      // The silent link is let go once the spare is ready: the page goes on, on the new link, without a drop shown.
      await page.waitForTimeout(8_000);
      await expect(dot(page, "Connected")).toBeVisible();
      expect(await seen()).toEqual(["Connection: Connected"]);
      expect(connections).toBe(2);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a page back after its link was lost while away reconnects at once, with no banner",
    async ({ realApp }) => {
      realApp.allowProblem(/WebSocket/i);
      let first: WebSocketRoute | null = null;
      const page = await realApp.open({
        path: "/",
        beforeLoad: (opened) =>
          opened.routeWebSocket(/\/ws/, (socket: WebSocketRoute) => {
            if (first === null) first = socket;
            socket.connectToServer();
          }),
      });
      await expect(dot(page, "Connected")).toBeVisible({ timeout: 60_000 });
      // Every banner text shown from now on, as a phone back from another app would show it.
      await page.evaluate(() => {
        const shown: string[] = [];
        (window as unknown as { bannersShown: string[] }).bannersShown = shown;
        new MutationObserver(() => {
          for (const banner of document.querySelectorAll("[role='status'], [role='alert']")) {
            const text = banner.textContent ?? "";
            if (text.includes("Reconnecting") && !shown.includes(text)) shown.push(text);
          }
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
        // The page leaves the screen, as when the phone switches to another app.
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          get: () => "hidden",
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      // Meanwhile the link is lost.
      await (first as WebSocketRoute | null)?.close({ code: 1001, reason: "going away" });
      await page.waitForTimeout(500);
      const back = Date.now();
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          get: () => "visible",
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect(dot(page, "Connected")).toBeVisible({ timeout: 10_000 });
      expect(Date.now() - back).toBeLessThan(2_000);
      expect(
        await page.evaluate(() => (window as unknown as { bannersShown: string[] }).bannersShown),
      ).toEqual([]);
    },
  );

  realTest(
    "a page back whose new link takes 4 seconds gets through on a spare beside it, with no banner",
    async ({ realApp }) => {
      realApp.allowProblem(/WebSocket/i);
      let connections = 0;
      let first: WebSocketRoute | null = null;
      const page = await realApp.open({
        path: "/",
        beforeLoad: (opened) =>
          opened.routeWebSocket(/\/ws/, (socket: WebSocketRoute) => {
            connections += 1;
            if (first === null) first = socket;
            if (connections !== 2) {
              socket.connectToServer();
              return;
            }
            // The link made after the return reaches the server 4 seconds late, as on a phone whose network is waking
            // up; what the page sends meanwhile is held for it.
            const held: (string | Buffer)[] = [];
            socket.onMessage((message) => held.push(message));
            setTimeout(() => {
              const server = socket.connectToServer();
              for (const message of held) server.send(message);
              socket.onMessage((message) => server.send(message));
            }, 4_000);
          }),
      });
      await expect(dot(page, "Connected")).toBeVisible({ timeout: 60_000 });
      await page.evaluate(() => {
        const shown: string[] = [];
        (window as unknown as { bannersShown: string[] }).bannersShown = shown;
        new MutationObserver(() => {
          for (const banner of document.querySelectorAll("[role='status'], [role='alert']")) {
            const text = banner.textContent ?? "";
            if (text.includes("Reconnecting") && !shown.includes(text)) shown.push(text);
          }
        }).observe(document.body, { childList: true, subtree: true, characterData: true });
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          get: () => "hidden",
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await (first as WebSocketRoute | null)?.close({ code: 1001, reason: "going away" });
      await page.waitForTimeout(500);
      const back = Date.now();
      await page.evaluate(() => {
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          get: () => "visible",
        });
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await expect(dot(page, "Reconnecting…")).toBeVisible();
      await expect(dot(page, "Connected")).toBeVisible({ timeout: 10_000 });
      // The spare, 1.5 s after the slow try, is welcomed before it.
      expect(Date.now() - back).toBeLessThan(3_500);
      expect(connections).toBe(3);
      expect(
        await page.evaluate(() => (window as unknown as { bannersShown: string[] }).bannersShown),
      ).toEqual([]);
    },
  );

  realTest(
    "a try the server never welcomes gets a spare beside it, which gets through",
    async ({ realApp }) => {
      realApp.allowProblem(/WebSocket/i);
      let connections = 0;
      let first: WebSocketRoute | null = null;
      const page = await realApp.open({
        path: "/",
        beforeLoad: (opened) =>
          opened.routeWebSocket(/\/ws/, (socket: WebSocketRoute) => {
            connections += 1;
            if (first === null) first = socket;
            // The second try reaches nothing: its handshake never ends, as on a laptop whose network is not back.
            if (connections === 2) {
              socket.onMessage(() => {});
              return;
            }
            socket.connectToServer();
          }),
      });
      await expect(dot(page, "Connected")).toBeVisible({ timeout: 60_000 });
      const lost = Date.now();
      await (first as WebSocketRoute | null)?.close({ code: 1001, reason: "going away" });
      await expect(dot(page, "Reconnecting…")).toBeVisible({ timeout: 10_000 });
      await expect(dot(page, "Connected")).toBeVisible({ timeout: 30_000 });
      expect(connections).toBe(3);
      // The spare went 1.5 s into the stalled try; before spares it waited out the try's 8 seconds.
      expect(Date.now() - lost).toBeLessThan(5_000);
    },
  );

  realTest(
    "while the link is lost, the banner's Change server opens Settings → App → Server, whose address takes the page there",
    async ({ realApp }) => {
      realApp.allowProblem(/WebSocket/i);
      let first: WebSocketRoute | null = null;
      let away = false;
      const page = await realApp.open({
        path: "/",
        beforeLoad: (opened) =>
          opened.routeWebSocket(/\/ws/, (socket: WebSocketRoute) => {
            // Once the server is away, every try is turned away: the banner stays.
            if (away) {
              void socket.close({ code: 1001, reason: "going away" });
              return;
            }
            first ??= socket;
            socket.connectToServer();
          }),
      });
      await expect(dot(page, "Connected")).toBeVisible({ timeout: 60_000 });
      away = true;
      await (first as WebSocketRoute | null)?.close({ code: 1001, reason: "going away" });
      const change = page.getByRole("button", { name: "Change server" });
      await expect(change).toBeVisible({ timeout: 30_000 });
      await change.click();
      const field = page.getByRole("textbox", { name: "Open another server" });
      await expect(field).toBeFocused({ timeout: 10_000 });
      // A loopback address under another name is another origin: the page goes there.
      const other = `http://localhost:${new URL(page.url()).port}/`;
      await field.fill(other);
      await page.getByRole("button", { name: "Open", exact: true }).click();
      await expect(page).toHaveURL(other, { timeout: 30_000 });
    },
  );

  /**
   * A page whose every new link hangs while its server answers (seen on an iPhone and in the desktop window, 2026-11-20:
   * only reopening the app got back): Reconnect now, then the page reloads itself, and the new page connects.
   */
  async function stuckPage(realApp: RealApp) {
    realApp.allowProblem(/WebSocket/i);
    const state = { stuck: false, first: null as WebSocketRoute | null, hung: 0 };
    const page = await realApp.open({
      path: "/",
      beforeLoad: (opened) =>
        opened.routeWebSocket(/\/ws/, (socket: WebSocketRoute) => {
          state.first ??= socket;
          // While stuck, this page's links reach nothing; a new page's do (the reload clears it below).
          if (state.stuck) {
            state.hung += 1;
            socket.onMessage(() => {});
            return;
          }
          socket.connectToServer();
        }),
    });
    // A new document (the reload) gets through, from its first link on.
    page.on("request", (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame())
        state.stuck = false;
    });
    await expect(dot(page, "Connected")).toBeVisible({ timeout: 60_000 });
    await page.evaluate(() => {
      (window as unknown as { before: boolean }).before = true;
    });
    state.stuck = true;
    await state.first?.close({ code: 1006, reason: "gone" });
    return { page, state };
  }

  realTest(
    "a page whose new links all hang: Reconnect now reloads it when its server answers, and it connects",
    async ({ realApp }) => {
      const { page, state } = await stuckPage(realApp);
      const reconnect = page.getByRole("button", { name: "Reconnect now" });
      await expect(reconnect).toBeVisible({ timeout: 15_000 });
      await reconnect.click();
      await expect(dot(page, "Connected")).toBeVisible({ timeout: 30_000 });
      expect(state.hung).toBeGreaterThanOrEqual(1);
      // A new page: the mark of the old one is gone.
      expect(
        await page.evaluate(() => (window as unknown as { before?: boolean }).before),
      ).toBeUndefined();
    },
  );

  realTest(
    "a page whose new links all hang reloads itself after 15 seconds shown, without a click",
    async ({ realApp }) => {
      const { page, state } = await stuckPage(realApp);
      await expect(dot(page, "Reconnecting…")).toBeVisible({ timeout: 10_000 });
      await expect(dot(page, "Connected")).toBeVisible({ timeout: 45_000 });
      expect(state.hung).toBeGreaterThanOrEqual(2);
      expect(
        await page.evaluate(() => (window as unknown as { before?: boolean }).before),
      ).toBeUndefined();
    },
  );
});
