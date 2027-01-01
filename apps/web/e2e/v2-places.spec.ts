import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { chatList, chatRow, messageBox, transcript, welcome } from "./middle";
import { expect, realTest, sendPrompt, startNewChat } from "./real-omp";
import { definePlaces } from "./v2-places-checks";

definePlaces("Chromium");

const live = (page: Page) =>
  expect(messageBox(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });

/** New chat, a file over the chat, the side panel beside it, and what an earlier version left (`apps/ui/src/place`). */
realTest.describe("new UI places", () => {
  realTest.setTimeout(240_000);

  realTest(
    "New chat is one chat until its first message goes; then that is a chat of its own, and New chat is empty again",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const box = messageBox(page);
      await live(page);
      await box.fill("written, not sent");
      await startNewChat(page);
      await expect(box).toHaveValue("written, not sent");

      await sendPrompt(box, "Say it once");
      await expect(transcript(page).getByText("pong")).toBeVisible({ timeout: 120_000 });
      await expect(chatRow(page, "Say it once")).toHaveAttribute("aria-current", "true", {
        timeout: 60_000,
      });
      await startNewChat(page);
      await expect(welcome(page)).toBeVisible();
      await expect(box).toBeFocused();
      await expect(box).toHaveValue("");

      await page.goBack();
      await expect(transcript(page).getByText("pong")).toBeVisible();
      await page.reload();
      await expect(transcript(page).getByText("pong")).toBeVisible({ timeout: 120_000 });
      await expect(chatRow(page, "Say it once")).toHaveAttribute("aria-current", "true");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a new chat begun while the one before still opens: each keeps its own message and answer",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      const box = messageBox(page);
      await expect(box).toBeFocused({ timeout: 120_000 });
      // Not live yet, maybe: the message waits in its chat, and New chat is another by the next press.
      await box.fill("count_reply first");
      await box.press("Enter");
      await startNewChat(page);
      await expect(box).toHaveValue("");
      await expect(welcome(page)).toBeVisible();
      await box.fill("count_reply second");
      await box.press("Enter");
      await expect(transcript(page).getByText(/count-\d+ second/)).toBeVisible({
        timeout: 120_000,
      });
      await expect(transcript(page).getByText(/count_reply first/)).toHaveCount(0);

      await page.goBack();
      await expect(transcript(page).getByText(/count-\d+ first/)).toBeVisible({ timeout: 120_000 });
      await expect(transcript(page).getByText(/count_reply second/)).toHaveCount(0);
      await page.goForward();
      await expect(transcript(page).getByText(/count-\d+ second/)).toBeVisible();
      for (const title of ["count_reply first", "count_reply second"])
        await expect(chatRow(page, title)).toHaveCount(1, { timeout: 60_000 });
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest.describe("with saved chats", () => {
    realTest.use({ seedSessions: 3 });

    realTest(
      "a file lies over the chat: Esc gives the chat back as it was, and edits not saved are asked about on every way out, and kept",
      async ({ realApp }) => {
        await writeFile(join(realApp.folder, "notes.md"), "# Notes\n");
        const page = await realApp.open({ path: "/" });
        const box = messageBox(page);
        await chatRow(page, "Seeded chat 1").click();
        await expect(transcript(page).getByText("Seeded chat 1")).toBeVisible({ timeout: 60_000 });
        await box.fill("kept under the file");
        await page.getByRole("button", { name: "Files", exact: true }).click();
        await page
          .getByRole("tree", { name: "Files" })
          .getByRole("treeitem", { name: "notes.md", exact: true })
          .click();
        const wide = page.getByRole("button", { name: "Open in a large window" });
        const file = page.locator("[data-middle]").getByRole("region", { name: "File notes.md" });
        const editor = file.locator(".cm-content");
        await wide.click();
        await expect(file.getByRole("heading", { name: "Notes" })).toBeVisible();
        await expect(box).toHaveCount(0);
        await page.keyboard.press("Escape");
        await expect(file).toHaveCount(0);
        await expect(box).toHaveValue("kept under the file");
        await expect(box).toBeFocused();

        await wide.click();
        await file.getByRole("button", { name: "Edit" }).click();
        await expect(editor).toHaveAttribute("contenteditable", "true");
        await editor.click();
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("Not saved yet");
        const asks = page.getByRole("dialog", { name: "Close without saving?" });
        await page.goBack();
        await expect(asks).toBeVisible();
        await asks.getByRole("button", { name: "Keep editing" }).click();
        await expect(asks).toHaveCount(0);
        await expect(editor).toContainText("Not saved yet");
        await chatRow(page, "Seeded chat 2").click();
        await asks.getByRole("button", { name: "Close", exact: true }).first().click();
        await expect(transcript(page).getByText("Seeded chat 2")).toBeVisible({ timeout: 60_000 });
        await expect(file).toHaveCount(0);

        // Back is the file again, with the edits; its × leaves it for the chat under it.
        await page.goBack();
        await expect(file.getByText("Restored unsaved edits.")).toBeVisible({ timeout: 30_000 });
        await expect(file.getByRole("region", { name: "Rendered" })).toHaveText("Not saved yet");
        await file.getByRole("button", { name: "Close the file" }).click();
        await asks.getByRole("button", { name: "Close", exact: true }).first().click();
        await expect(file).toHaveCount(0);
        await expect(chatRow(page, "Seeded chat 1")).toHaveAttribute("aria-current", "true");
        await expect(box).toHaveValue("kept under the file");
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "the side panel stays beside what is shown; its edge drags it wider, and a reload keeps that",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        const rail = page.getByRole("navigation", { name: "Side panel" });
        const usage = rail.getByRole("button", { name: "Usage" });
        const panel = page.getByRole("complementary", { name: "Side panel" });
        const width = async () => Math.round((await panel.boundingBox())?.width ?? 0);
        await chatRow(page, "Seeded chat 1").click();
        await usage.click();
        await expect(panel.getByRole("tabpanel", { name: "Usage" })).toBeVisible();
        const own = await width();
        expect(own).toBeGreaterThan(280);
        expect(own).toBeLessThan(400);

        const edge = await page
          .getByRole("separator", { name: "Resize the side panel" })
          .boundingBox();
        if (edge === null) throw new Error("The side panel has no edge.");
        const from = { x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 };
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(from.x - 120, from.y, { steps: 8 });
        await page.mouse.up();
        await expect.poll(width).toBe(own + 120);

        // Another chat, and the dashboard, have it beside them as it is.
        await chatRow(page, "Seeded chat 2").click();
        await expect(transcript(page).getByText("Seeded chat 2")).toBeVisible({ timeout: 60_000 });
        expect(await width()).toBe(own + 120);
        await page.keyboard.press("Control+Shift+D");
        await expect(
          page.locator('[data-tour="dashboard"]').getByRole("heading", { name: "Dashboard" }),
        ).toBeVisible({ timeout: 30_000 });
        expect(await width()).toBe(own + 120);

        await page.reload();
        await expect(panel.getByRole("tabpanel", { name: "Usage" })).toBeVisible({
          timeout: 120_000,
        });
        await expect(usage).toHaveAttribute("aria-pressed", "true");
        await expect.poll(width).toBe(own + 120);
        await usage.click();
        await expect(panel).toHaveCount(0);
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "what a version with workspaces left: the chat it showed, its other chats a step back each, and what was typed in its new chats",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await expect(chatRow(page, "Seeded chat 1")).toBeVisible({ timeout: 120_000 });
        await page.evaluate(
          async ({ folder }) => {
            const saved = (n: number) => ({
              target: {
                kind: "existing",
                threadId: `01a00000-0000-7000-8000-${String(n - 1).padStart(12, "0")}`,
                sessionFile: null,
              },
              folder,
            });
            const begun = (key: string) => ({ target: { kind: "new", folder }, chat: key, folder });
            // A workspace as it was kept: a window for each pane, the first in front.
            const workspace = (id: string, usedAt: number, panes: readonly object[]) => ({
              id,
              title: null,
              usedAt,
              layout: {
                grid: {
                  root: {
                    type: "branch",
                    data: panes.map((_, at) => ({
                      type: "leaf",
                      data: { id: `g${at}`, views: [`p${at}`], activeView: `p${at}` },
                    })),
                  },
                },
                panels: Object.fromEntries(
                  panes.map((params, at) => [
                    `p${at}`,
                    { id: `p${at}`, contentComponent: "chat", params },
                  ]),
                ),
                activeGroup: "g0",
              },
            });
            const left = JSON.stringify({
              active: "shown",
              tabs: [
                workspace("older", 1, [saved(3)]),
                workspace("shown", 3, [saved(1), begun("typed-in")]),
                workspace("newer", 2, [saved(2)]),
              ],
            });
            for (const storage of [localStorage, sessionStorage]) {
              storage.removeItem("omp-app.ui.place");
              storage.setItem("omp-app.ui.workspace", left);
            }
            history.replaceState(null, "");
            const { promise, resolve, reject } = Promise.withResolvers<void>();
            const opening = indexedDB.open("omp-app-ui");
            opening.onerror = () => reject(opening.error);
            opening.onsuccess = () => {
              const writing = opening.result.transaction("drafts", "readwrite");
              writing
                .objectStore("drafts")
                .put(
                  JSON.stringify({ v: 2, text: "typed before the update", unsent: false }),
                  "new-chat:typed-in",
                );
              writing.oncomplete = () => {
                opening.result.close();
                resolve();
              };
              writing.onerror = () => reject(writing.error);
            };
            await promise;
          },
          { folder: realApp.folder },
        );
        await page.reload();
        const shown = async (title: string) => {
          await expect(chatRow(page, title)).toHaveAttribute("aria-current", "true", {
            timeout: 120_000,
          });
          await expect(transcript(page).getByText(title)).toBeVisible({ timeout: 60_000 });
        };
        await shown("Seeded chat 1");
        await page.goBack();
        await shown("Seeded chat 2");
        await page.goBack();
        await shown("Seeded chat 3");
        await startNewChat(page);
        await expect(messageBox(page)).toHaveValue("typed before the update");
        // What it left stays as it was, so that version still starts from it.
        expect(await page.evaluate(() => localStorage.getItem("omp-app.ui.workspace"))).toContain(
          "typed-in",
        );
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "two windows of the browser each keep their own chat over a reload; another one begins with what was shown last",
      async ({ realApp, browser }) => {
        const context = await browser.newContext();
        const first = await realApp.open({ path: "/", context });
        const second = await realApp.open({ path: "/", context });
        const shown = (page: Page, title: string) =>
          expect(chatRow(page, title)).toHaveAttribute("aria-current", "true", {
            timeout: 120_000,
          });
        await chatRow(first, "Seeded chat 1").click();
        await shown(first, "Seeded chat 1");
        await chatRow(second, "Seeded chat 2").click();
        await shown(second, "Seeded chat 2");
        await first.reload();
        await shown(first, "Seeded chat 1");
        await second.reload();
        await shown(second, "Seeded chat 2");
        // It has no way back: nothing was shown in it before.
        const third = await realApp.open({ path: "/", context });
        await shown(third, "Seeded chat 2");
        await startNewChat(third);
        await expect(welcome(third)).toBeVisible();
        await third.goBack();
        await shown(third, "Seeded chat 2");
        await context.close();
        expect(realApp.problems).toEqual([]);
      },
    );
  });

  realTest.describe("on a phone", () => {
    realTest.use({ seedSessions: 2 });
    const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true };

    realTest(
      "it shows the list or one chat, and back goes from the chat to the list it came from",
      async ({ realApp, browser }) => {
        const context = await browser.newContext(PHONE);
        const page = await realApp.open({ path: "/", context });
        const box = messageBox(page);
        await expect(chatList(page)).toBeHidden();
        await live(page);
        await page.getByRole("button", { name: "Chats", exact: true }).click();
        await expect(box).toHaveCount(0);
        await chatRow(page, "Seeded chat 1").click();
        await expect(chatList(page)).toBeHidden();
        await expect(transcript(page).getByText("Seeded chat 1")).toBeVisible({ timeout: 60_000 });
        await page.goBack();
        await expect(chatRow(page, "Seeded chat 1")).toBeVisible();
        await expect(box).toHaveCount(0);
        await chatRow(page, "Seeded chat 2").click();
        await expect(transcript(page).getByText("Seeded chat 2")).toBeVisible({ timeout: 60_000 });
        await expect(box).toHaveCount(1);
        await context.close();
        expect(realApp.problems).toEqual([]);
      },
    );

    realTest(
      "it opens on New chat with the list a tap away, and on New chat again when opened again over an hour later",
      async ({ realApp, browser }) => {
        const context = await browser.newContext(PHONE);
        const page = await realApp.open({ path: "/", context });
        await expect(chatList(page)).toBeHidden();
        await live(page);
        await expect(welcome(page)).toBeVisible();
        await page.getByRole("button", { name: "Chats", exact: true }).click();
        await chatRow(page, "Seeded chat 1").click();
        await expect(transcript(page).getByText("Seeded chat 1")).toBeVisible({ timeout: 60_000 });

        // Within the hour it stays in its chat.
        await page.reload();
        await expect(transcript(page).getByText("Seeded chat 1")).toBeVisible({ timeout: 120_000 });
        await expect(chatList(page)).toBeHidden();

        // Opened again over an hour after it was last up, it starts on New chat (#2819); the chat is in the list.
        await context.addInitScript(() =>
          localStorage.setItem("omp-app:last-up", String(Date.now() - 2 * 60 * 60 * 1000)),
        );
        await page.reload();
        await live(page);
        await expect(welcome(page)).toBeVisible();
        await page.getByRole("button", { name: "Chats", exact: true }).click();
        await expect(chatRow(page, "Seeded chat 1")).toBeVisible();
        await context.close();
        expect(realApp.problems).toEqual([]);
      },
    );
  });

  realTest.describe("with a long chat", () => {
    realTest.use({ seedEntries: { entries: longChat(400) } });

    /** How many rows of the transcript shown are on screen; -1 while none is shown. */
    const rowsInView = (page: Page): Promise<number> =>
      page.evaluate(() => {
        const root = document.querySelector<HTMLElement>(
          "[data-middle] > :not([data-hidden]) section[aria-label='Transcript']",
        );
        if (root === null) return -1;
        const frame = root.getBoundingClientRect();
        return [...root.querySelectorAll<HTMLElement>(".tl-item")]
          .map((element) => element.getBoundingClientRect())
          .filter((rect) => rect.bottom > frame.top && rect.top < frame.bottom).length;
      });

    realTest(
      "going to and fro quickly while a chat streams leaves it drawn, and one read further up comes back where it was (#2832)",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        await page.setViewportSize({ width: 1280, height: 860 });
        await live(page);
        // Something in New chat's box, so that it stays drawn under the chat.
        await messageBox(page).fill("begun");
        await chatRow(page, "to and fro question 1").click();
        await live(page);
        await expect(page.getByText(/to and fro answer 400:/)).toBeVisible({ timeout: 60_000 });
        await sendPrompt(messageBox(page), "stream_steady");
        await expect(page.getByText(/Steady line 1:/)).toBeVisible({ timeout: 60_000 });
        const blank: number[] = [];
        for (let round = 0; round < 30; round += 1) {
          await page.evaluate(async () => {
            const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
            const at = (): number => history.state.omp.n;
            const chat = at();
            // The browser drops a step that meets the one before on its way: one more back would then leave the page.
            for (const step of [-1, 1, -1, 1]) {
              if (at() + step >= chat - 1) history.go(step);
              await pause(40);
            }
            for (; at() < chat; await pause(100)) history.go(1);
          });
          await page.waitForTimeout(300);
          if ((await rowsInView(page)) <= 0) blank.push(round);
        }
        expect(blank).toEqual([]);
        await messageBox(page).press("Escape");

        // Read further up: away and back, the same rows stand at the same places.
        const top = () =>
          page.evaluate(() => {
            const root = document.querySelector<HTMLElement>(
              "[data-middle] > :not([data-hidden]) section[aria-label='Transcript']",
            );
            const frame = root?.getBoundingClientRect();
            const row = [...(root?.querySelectorAll<HTMLElement>(".tl-item") ?? [])].find(
              (element) => element.getBoundingClientRect().bottom > (frame?.top ?? 0) + 1,
            );
            return row === undefined || frame === undefined
              ? null
              : `${row.innerText.slice(0, 40)} ${Math.round(row.getBoundingClientRect().top - frame.top)}`;
          });
        await transcript(page).hover();
        await page.mouse.wheel(0, -6_000);
        await page.waitForTimeout(1_500);
        const read = await top();
        expect(read).not.toBeNull();
        await page.goBack();
        await expect(welcome(page)).toBeVisible();
        await page.goForward();
        await expect(welcome(page)).toBeHidden();
        await expect.poll(top).toBe(read);
        expect(realApp.problems).toEqual([]);
      },
    );
  });
});

/** A saved chat of `turns` questions and answers, long enough that its list draws only the rows near the view. */
function longChat(turns: number): Record<string, unknown>[] {
  const answer = "Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(18);
  const base = Date.UTC(2026, 9, 20);
  return Array.from({ length: turns }, (_, index) => {
    const turn = index + 1;
    const asked = base + turn * 2000;
    const usage = { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 30 };
    return [
      {
        type: "message",
        timestamp: new Date(asked).toISOString(),
        message: { role: "user", content: `to and fro question ${turn}`, timestamp: asked },
      },
      {
        type: "message",
        timestamp: new Date(asked + 1000).toISOString(),
        message: {
          role: "assistant",
          content: [{ type: "text", text: `to and fro answer ${turn}: ${answer}` }],
          api: "openai-completions",
          provider: "fake",
          model: "fake-model",
          usage: { ...usage, cost: { total: 0 } },
          stopReason: "stop",
          timestamp: asked + 1000,
        },
      },
    ];
  }).flat();
}
