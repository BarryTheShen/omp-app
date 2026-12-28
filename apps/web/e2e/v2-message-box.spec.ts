import type { Page } from "@playwright/test";
import { expect, realTest, startNewChat } from "./real-omp";

/** The new UI's message box (`apps/ui`, under `/v2/`) on real omp: kept drafts, the queue, Stop, model and thinking. */
realTest.describe("new UI message box", () => {
  const chats = (page: Page) => page.getByRole("navigation", { name: "Chats" });
  const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
  /** The keys this browser keeps new chats' unsent text under (IndexedDB `omp-app-ui`/`drafts`). */
  const newChatKeys = (page: Page) =>
    page.evaluate(() => {
      const { promise, resolve, reject } = Promise.withResolvers<string[]>();
      const opening = indexedDB.open("omp-app-ui");
      opening.onerror = () => reject(opening.error);
      opening.onsuccess = () => {
        const db = opening.result;
        const reading = db.transaction("drafts").objectStore("drafts").getAllKeys();
        reading.onerror = () => reject(reading.error);
        reading.onsuccess = () => {
          db.close();
          resolve(reading.result.map(String).filter((key) => key.startsWith("new-chat:")));
        };
      };
      return promise;
    });

  realTest.describe("with two saved chats", () => {
    realTest.use({ seedSessions: 2 });

    realTest(
      "keeps typed text across a reload, a cleared browser and a switch to another chat",
      async ({ realApp }, testInfo) => {
        testInfo.setTimeout(240_000);
        const page = await realApp.open({ path: "/" });
        const text = "half a thought about the parser";

        await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
        await box(page).fill(text);
        // The app's copy is written once typing pauses.
        await page.waitForTimeout(1_500);

        await page.reload();
        await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
        await expect(box(page)).toHaveValue(text, { timeout: 60_000 });

        // Without this browser's copy, the app's copy brings it back.
        await page.evaluate(() => {
          const { promise, resolve, reject } = Promise.withResolvers<void>();
          const request = indexedDB.deleteDatabase("omp-app-ui");
          request.onsuccess = () => resolve();
          request.onerror = () => reject(request.error);
          request.onblocked = () => resolve();
          return promise;
        });
        await page.reload();
        await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
        await expect(box(page)).toHaveValue(text, { timeout: 60_000 });

        await chats(page).getByRole("button", { name: "Seeded chat 2" }).click();
        await expect(
          page.getByRole("region", { name: "Transcript" }).getByText("Seeded chat 2"),
        ).toBeVisible({
          timeout: 60_000,
        });
        await expect(box(page)).toHaveValue("");
        await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
        await expect(box(page)).toHaveValue(text, { timeout: 60_000 });

        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "keeps what is typed next in a chat just begun while another chat is looked at",
      async ({ realApp }, testInfo) => {
        testInfo.setTimeout(240_000);
        const page = await realApp.open({ path: "/" });
        const transcript = page.getByRole("region", { name: "Transcript" });
        await startNewChat(page);
        await box(page).fill("begin here");
        await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await box(page).press("Enter");
        await expect(transcript.getByText("pong", { exact: true })).toBeVisible({
          timeout: 90_000,
        });
        await box(page).fill("and one more");
        // The app's copy is written once typing pauses.
        await page.waitForTimeout(1_500);

        await chats(page).getByRole("button", { name: "Seeded chat 2" }).click();
        await expect(transcript.getByText("Seeded chat 2")).toBeVisible({ timeout: 60_000 });
        await expect(box(page)).toHaveValue("");
        await page.goBack();
        await expect(transcript.getByText("begin here", { exact: true })).toBeVisible();
        await expect(box(page)).toHaveValue("and one more");
        // Nor do they go once the copies were read again, a moment after the box is there.
        await page.waitForTimeout(1_500);
        await expect(box(page)).toHaveValue("and one more");

        expect(realApp.problems).toEqual([]);
      },
    );
  });

  realTest(
    "queues a follow-up with a picture, takes it back with Edit, and Esc stops the reply and returns what was queued, picture included (#2811)",
    async ({ realApp }, testInfo) => {
      testInfo.setTimeout(240_000);
      const page = await realApp.open({ path: "/" });
      const followUp = "after this, write the docs";
      const attached = page.getByRole("list", { name: "Attachments" }).getByRole("listitem");
      const png =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });

      await box(page).fill("stream_steady");
      await box(page).press("Enter");
      const working = page.getByRole("status").filter({ hasText: /\d+s/ });
      await expect(working).toBeVisible({ timeout: 60_000 });

      // A computer adds a picture by dropping or pasting it on the box.
      await box(page).evaluate((input, base64) => {
        const dataTransfer = new DataTransfer();
        const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
        dataTransfer.items.add(new File([bytes], "chart.png", { type: "image/png" }));
        input.dispatchEvent(
          new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }),
        );
      }, png);
      await expect(attached).toHaveCount(1);
      await box(page).fill(followUp);
      await box(page).press("Control+Enter");
      const queued = page.getByRole("list", { name: "Queued messages" });
      await expect(queued.getByText(followUp)).toBeVisible({ timeout: 30_000 });
      await expect(box(page)).toHaveValue("");
      await expect(attached).toHaveCount(0);

      // Its picture comes back with it, once.
      await queued.getByRole("button", { name: "Edit queued message" }).click();
      await expect(queued).toHaveCount(0);
      await expect(box(page)).toHaveValue(followUp);
      await expect(attached).toHaveCount(1);

      await box(page).press("Control+Enter");
      await expect(queued.getByText(followUp)).toBeVisible({ timeout: 30_000 });
      await expect(attached).toHaveCount(0);
      await page.getByRole("button", { name: "Stop" }).click();
      await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 30_000 });
      await expect(box(page)).toHaveValue(followUp);
      await expect(attached).toHaveCount(1);
      await expect(queued).toHaveCount(0);
      await expect(working).toHaveCount(0);

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "changes the thinking level and the model from the message box",
    async ({ realApp }, testInfo) => {
      testInfo.setTimeout(180_000);
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });

      // A click lists the levels omp offers for the model, the current one checked; one pick sets another (#2837).
      const thinking = page.getByRole("button", { name: /^Thinking: / });
      await expect(thinking).toBeVisible();
      const current = ((await thinking.getAttribute("aria-label")) ?? "").replace("Thinking: ", "");
      await thinking.click();
      const levels = page.getByRole("menuitemradio");
      await expect(levels.first()).toHaveText("off");
      const names = await levels.allTextContents();
      expect(names.length).toBeGreaterThan(2);
      await expect(page.getByRole("menuitemradio", { name: current, checked: true })).toBeVisible();
      const picked = names.findLast((name) => name !== current) ?? "off";
      await page.getByRole("menuitemradio", { name: picked }).click();
      await expect(thinking).toHaveAccessibleName(`Thinking: ${picked}`);
      // The key still steps to the next level.
      await box(page).press("Shift+Tab");
      await expect(thinking).not.toHaveAccessibleName(`Thinking: ${picked}`);

      const model = page.getByRole("button", { name: /^Model: / });
      await expect(model).toHaveAccessibleName("Model: Fake Model");
      await model.click();
      await page.getByRole("combobox").fill("fable");
      // omp's own catalog lists models of the same name under other providers; this one is the fake provider's.
      await page
        .getByRole("group", { name: "fake" })
        .getByRole("option", { name: /^Claude Fable 5\s*claude-fable-5$/ })
        .click();
      await expect(model).toHaveAccessibleName("Model: Claude Fable 5");

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a chat opened in the middle of a turn shows Stop, and Enter steers it, also when the page never saw the turn start",
    async ({ realApp }, testInfo) => {
      testInfo.setTimeout(240_000);
      const first = await realApp.open({ path: "/" });
      await startNewChat(first);
      await expect(box(first)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box(first).fill("slow_tool 30");
      await box(first).press("Enter");
      await expect(first.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: 60_000 });

      // Another page opens the chat while the tool runs and never gets the turn's start, as after a reload late in a
      // long turn, when the start is no longer among the events the server replays.
      const second = await realApp.open({
        path: "/",
        beforeLoad: (page) =>
          page.routeWebSocket(/\/ws/, (ws) => {
            const server = ws.connectToServer();
            ws.onMessage((message) => server.send(message));
            server.onMessage((message) => {
              if (!String(message).includes('"type":"agent_start"')) ws.send(message);
            });
          }),
      });
      await chats(second)
        .getByRole("button", { name: /^slow_tool 30/ })
        .click();
      await expect(box(second)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await expect(second.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: 30_000 });
      await box(second).fill("steer from the other page");
      await box(second).press("Enter");
      await expect(
        second.getByRole("region", { name: "Transcript" }).getByText("steer from the other page"),
      ).toBeVisible({ timeout: 90_000 });

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a page that misses a turn's start and end in a reconnect still shows Stop during the turn and Send after it",
    async ({ realApp }, testInfo) => {
      testInfo.setTimeout(240_000);
      // The server keeps a chat's last 256 events, so a page that comes back after more than that misses them, and the
      // client reports the gap. Once `lose` is set, this page's socket loses every turn's start and end.
      let lose = false;
      const page = await realApp.open({
        path: "/",
        beforeLoad: (opened) =>
          opened.routeWebSocket(/\/ws/, (ws) => {
            const server = ws.connectToServer();
            ws.onMessage((message) => server.send(message));
            server.onMessage((message) => {
              if (!(lose && /"type":"agent_(start|end)"/.test(String(message)))) ws.send(message);
            });
          }),
      });
      const stop = page.getByRole("button", { name: "Stop" });
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box(page).fill("slow_tool 3");
      await box(page).press("Enter");
      await expect(stop).toBeVisible({ timeout: 60_000 });
      await expect(stop).toBeHidden({ timeout: 60_000 });

      lose = true;
      await box(page).fill("slow_tool 15");
      await box(page).press("Enter");
      await expect(stop).toBeVisible({ timeout: 10_000 });
      await expect(stop).toBeHidden({ timeout: 60_000 });
      await expect(page.getByRole("button", { name: "Send" })).toBeVisible();

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "keeps text typed in a new chat across a reload and a server restart",
    async ({ realApp }, testInfo) => {
      testInfo.setTimeout(300_000);
      // A restart refuses the open page's connection and expires its link; the page reports both.
      realApp.allowProblem(/WebSocket|401|403|expired/i);
      const page = await realApp.open({ path: "/" });
      const context = page.context();

      // Some text right after the click, before the box says "Write a message", and more once it does.
      await startNewChat(page);
      await box(page).fill("half a thought");
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box(page).fill("half a thought, finished");
      // The app's copy is written once typing pauses.
      await page.waitForTimeout(1_500);

      // The page comes back to it with its text.
      await page.reload();
      await expect(box(page)).toHaveValue("half a thought, finished", { timeout: 60_000 });

      // A restart: a page of the same browser profile, so its local copy is still there.
      await page.close();
      await realApp.restartServer();
      const again = await realApp.open({ path: "/", context });
      await expect(box(again)).toHaveValue("half a thought, finished", { timeout: 60_000 });

      // Sent, the text does not come back.
      await expect(box(again)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box(again).press("Enter");
      await expect(again.getByText("pong", { exact: true })).toBeVisible({ timeout: 90_000 });
      await again.waitForTimeout(1_500);
      await again.reload();
      await expect(again.getByText("pong", { exact: true })).toBeVisible({ timeout: 60_000 });
      await again.waitForTimeout(1_500);
      await expect(box(again)).toHaveValue("");

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "New chat's unsent text is kept once, over a reload, and nothing of it is left once it is sent or taken out",
    async ({ realApp }, testInfo) => {
      testInfo.setTimeout(240_000);
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await box(page).fill("say it later");
      await page.waitForTimeout(1_500);
      const kept = await newChatKeys(page);
      expect(kept).toHaveLength(1);
      await page.reload();
      await expect(box(page)).toHaveValue("say it later", { timeout: 60_000 });
      await startNewChat(page);
      await expect(box(page)).toHaveValue("say it later");
      expect(await newChatKeys(page)).toEqual(kept);

      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box(page).press("Enter");
      await expect(page.getByText("pong", { exact: true })).toBeVisible({ timeout: 90_000 });
      await startNewChat(page);
      await expect(box(page)).toHaveValue("");
      await expect.poll(() => newChatKeys(page)).toEqual([]);

      await box(page).fill("changed my mind");
      await page.waitForTimeout(1_500);
      expect(await newChatKeys(page)).toHaveLength(1);
      await box(page).fill("");
      await expect.poll(() => newChatKeys(page)).toEqual([]);

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "keeps typed text after the tab crashes, before the app's copy is written",
    async ({ realApp, browserName }, testInfo) => {
      realTest.skip(
        browserName !== "chromium",
        "a tab is crashed through Chromium's DevTools protocol",
      );
      testInfo.setTimeout(240_000);
      const page = await realApp.open({ path: "/" });
      const context = page.context();
      await startNewChat(page);
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box(page).fill("typed just before a crash");
      // The app's copy is written 0.8 s after typing pauses; a crash before then leaves only this browser's copy.
      await page.waitForTimeout(200);
      const devtools = await context.newCDPSession(page);
      // Chromium never answers `Page.crash`: the page dies first. Its crash event says it has.
      const crashed = page.waitForEvent("crash");
      void devtools.send("Page.crash").catch(() => undefined);
      await crashed;
      const again = await realApp.open({ path: "/", context });
      await expect(box(again)).toHaveValue("typed just before a crash", { timeout: 60_000 });
    },
  );
});
