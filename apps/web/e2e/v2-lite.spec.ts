import { createServer } from "node:http";
import { expect, type Page } from "@playwright/test";
import { chatRow } from "./middle";
import { realTest } from "./real-omp";

/**
 * The lite view (#2843): one chat and its message box at `/lite`, for another app's side panel. A whole turn works in
 * it at a narrow panel's size, it switches between the folder's recent chats, its theme follows the framing page's
 * `?theme=` without keeping it, only a page `OMP_APP_FRAME_ANCESTORS` names (beside the browser extensions' and VS Code's
 * panels) may frame it, and "Open in the full app" opens the chat there.
 */

/**
 * The notes app's port: a loopback server the test starts, as a notes app on the same computer serves its own page (a
 * page the browser counts as public may not frame a loopback one at all, by Local Network Access). Picked once per
 * worker, before the app starts: the app reads the pages it allows at its start.
 */
const NOTES_PORT = 20_000 + Math.floor(Math.random() * 12_000);
/** The page allowed to frame the lite view. */
const NOTES_APP = `http://127.0.0.1:${NOTES_PORT}`;
/** The same server under another name: a page no one named. */
const OTHER_APP = `http://localhost:${NOTES_PORT}`;

const box = (page: Page) => page.getByRole("textbox", { name: "Message" });

async function send(page: Page, text: string): Promise<void> {
  await box(page).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

realTest.describe("new UI lite view, with no model to ask", () => {
  realTest.use({ noModel: true, seedSessions: 1 });

  realTest(
    "a first message omp refused is in New chat's box again after a look at another chat",
    async ({ realApp }) => {
      realApp.allowProblem(/./);
      const page = await realApp.open({ path: "/lite" });
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(page, "nobody to ask");
      await expect(page.getByText(/No model/).first()).toBeVisible({ timeout: 60_000 });
      await expect(box(page)).toHaveValue("nobody to ask");
      await page.getByTitle("Recent chats").click();
      await page.getByRole("option", { name: /Seeded chat 1/ }).click();
      await expect(box(page)).toHaveValue("");
      await page.getByRole("button", { name: "New chat" }).click();
      await expect(box(page)).toHaveValue("nobody to ask", { timeout: 30_000 });
    },
  );
});

realTest.describe("new UI lite view", () => {
  realTest(
    "text typed in a new chat is there again after a reload, and gone from the next new chat once sent",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/lite" });
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box(page).fill("half a thought");
      // Kept a moment after the last key.
      await page.waitForTimeout(1_500);
      await page.reload();
      await expect(box(page)).toHaveValue("half a thought", { timeout: 30_000 });
      await send(page, "hello");
      await expect(page.getByRole("heading", { name: "hello" })).toBeVisible({ timeout: 60_000 });
      await page.getByRole("button", { name: "New chat" }).click();
      await expect(page.getByRole("heading", { name: "New chat" })).toBeVisible();
      await page.waitForTimeout(1_000);
      await expect(box(page)).toHaveValue("");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a narrow panel shows one chat and its box; a tool call, a question and Stop work, and recent chats switch",
    async ({ realApp, browser }) => {
      const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
      const page = await realApp.open({ path: "/lite", context });
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      // None of the full app's frame: no chat list or its button; the way to the full app instead.
      await expect(page.getByRole("link", { name: "Open in the full app" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Chats", exact: true })).toHaveCount(0);
      await expect(page.getByRole("navigation", { name: "Chats" })).toHaveCount(0);
      await expect(page.getByRole("heading", { name: "New chat" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        360,
      );

      // A tool call, then the reply; the header names the chat by its first message.
      await send(page, "run_bash");
      await expect(page.getByText("tool said: fixture-tool")).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole("heading", { name: "run_bash" })).toBeVisible();

      // A question, answered.
      await send(page, "ask_user");
      const asked = page.getByRole("dialog", { name: "The chat's questions", exact: true });
      await expect(asked).toBeVisible({ timeout: 60_000 });
      await asked.getByRole("radio", { name: "Postgres" }).click();
      await asked.getByRole("button", { name: "Submit" }).click();
      await expect(asked).toBeHidden();
      await expect(page.getByText(/tool said: .*Postgres/)).toBeVisible({ timeout: 60_000 });

      // A slow step, stopped.
      await send(page, "slow_tool 30");
      const stop = page.getByRole("button", { name: "Stop" });
      await expect(stop).toBeVisible({ timeout: 60_000 });
      await stop.click();
      await expect(stop).toBeHidden({ timeout: 60_000 });
      await expect(page.getByText("tool said: slow-tool-done")).toHaveCount(0);

      // New chat starts an empty one; the chat left is in the recent chats, a search finds it by its title, and it comes
      // back as it was.
      await page.getByRole("button", { name: "New chat" }).click();
      await expect(page.getByRole("heading", { name: "New chat" })).toBeVisible();
      await expect(page.getByText("tool said: fixture-tool")).toHaveCount(0);
      await page.getByRole("heading", { name: "New chat" }).getByRole("button").click();
      await expect(page.getByRole("option", { name: "run_bash" })).toBeVisible();
      const find = page.getByRole("combobox", { name: "Search chats" });
      await find.fill("no such chat");
      await expect(page.getByText('No chat title contains "no such chat".')).toBeVisible();
      await expect(page.getByRole("option")).toHaveCount(0);
      await find.fill("RUN_b");
      await page.getByRole("option", { name: "run_bash" }).click();
      await expect(page.getByRole("heading", { name: "run_bash" })).toBeVisible();
      await expect(page.getByText("tool said: fixture-tool")).toBeVisible({ timeout: 60_000 });
      await context.close();
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "in a narrow panel the message box keeps one row: the chips shorten, and Send stays at the row's end",
    async ({ realApp, browser }) => {
      const context = await browser.newContext({ viewport: { width: 420, height: 700 } });
      const page = await realApp.open({ path: "/lite", context });
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      const sendButton = page.getByRole("button", { name: "Send", exact: true });
      const modelButton = page.getByRole("button", { name: /^Model: Fake Model/ });
      const thinking = page.getByRole("button", { name: /^Thinking: / });
      // The bar shows Plan only while it is on: on by Alt+Shift+P, once the chat knows plan mode.
      const plan = page.getByRole("button", { name: "Plan", exact: true, pressed: true });
      await expect(async () => {
        if ((await plan.count()) === 0) await box(page).press("Alt+Shift+KeyP");
        await expect(plan).toBeVisible({ timeout: 2_000 });
      }).toPass({ timeout: 30_000 });
      const middle = async (button: typeof sendButton): Promise<number> => {
        const at = await button.boundingBox();
        if (at === null) throw new Error("not shown");
        return at.y + at.height / 2;
      };
      for (const width of [420, 340, 300]) {
        await page.setViewportSize({ width, height: 700 });
        // Send is on the model's row, and nothing in the row runs past the box.
        await expect
          .poll(async () => Math.abs((await middle(sendButton)) - (await middle(modelButton))))
          .toBeLessThanOrEqual(2);
        const row = await sendButton.evaluate((button) => {
          const parent = button.parentElement;
          return parent === null ? null : { overflow: parent.scrollWidth - parent.clientWidth };
        });
        expect(row?.overflow).toBeLessThanOrEqual(1);
        // Below 22rem the thinking level and Plan are their icons alone; their names stay for screen readers.
        const narrow = width < 352;
        for (const chip of [thinking, plan]) {
          await expect(chip).toBeVisible();
          const at = await chip.boundingBox();
          if (at === null) throw new Error("not shown");
          if (narrow) expect(at.width).toBeLessThanOrEqual(40);
          else expect(at.width).toBeGreaterThan(40);
        }
      }
      await context.close();
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "the theme is the one the framing page asks for, and the full app's choice stays as it was",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/lite" });
      await page.evaluate(() => localStorage.setItem("omp-app.ui.theme", "tern-dark"));
      const origin = new URL(page.url()).origin;
      await page.goto(`${origin}/lite?theme=light`);
      await expect(page.locator("[data-app-root='true']")).toBeVisible();
      await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
      await page.goto(`${origin}/lite?theme=dark`);
      await expect(page.locator("[data-app-root='true']")).toBeVisible();
      await expect(page.locator("html")).toHaveClass(/\bdark\b/);
      expect(await page.evaluate(() => localStorage.getItem("omp-app.ui.theme"))).toBe("tern-dark");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "Open in the full app opens the chat there, in front, and leaves the address clean",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/lite" });
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(page, "count_reply linked");
      await expect(page.getByText(/count-\d+ linked/)).toBeVisible({ timeout: 60_000 });
      const link = page.getByRole("link", { name: "Open in the full app" });
      await expect(link).toHaveAttribute("href", /^\/#chat=/);
      await expect(link).toHaveAttribute("target", "_blank");
      // This tab goes there: a new tab signs in with the device's pairing, which this run's browser does not have.
      await page.goto(new URL((await link.getAttribute("href")) ?? "", page.url()).toString());
      const chats = page.getByRole("navigation", { name: "Chats" });
      await expect(chats).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("[data-chat-pane]").getByText(/count-\d+ linked/)).toBeVisible({
        timeout: 60_000,
      });
      await expect(chatRow(page, "count_reply linked")).toHaveAttribute("aria-current", "true");
      expect(new URL(page.url()).hash).not.toContain("chat=");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "Open in the desktop app hands the chat's link to the system and stays the arrow's choice; the window's script opens the chat in front",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/lite" });
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(page, "count_reply handed");
      await expect(page.getByText(/count-\d+ handed/)).toBeVisible({ timeout: 60_000 });
      // A browser tab until the panel chooses; the menu opens it in the desktop app, through its link, and keeps that.
      await expect(page.getByRole("link", { name: "Open in the full app" })).toBeVisible();
      await page.getByRole("button", { name: "Where the full app opens" }).click();
      await page.getByRole("menuitem", { name: "Open in the desktop app" }).click();
      const desktop = page.getByRole("link", { name: "Open in the desktop app" });
      const origin = new URL(page.url()).origin;
      const server = encodeURIComponent(origin).replaceAll(".", "\\.");
      const href = new RegExp(`^omp-app://chat/([0-9a-f-]{36})\\?server=${server}$`);
      await expect(desktop).toHaveAttribute("href", href);
      await expect(desktop).not.toHaveAttribute("target");
      const chat = href.exec((await desktop.getAttribute("href")) ?? "")?.[1] ?? "";
      // The system took the link: the panel stays where it is.
      expect(new URL(page.url()).pathname).toBe("/lite");
      // Loaded again, the panel keeps the choice and the chat it showed.
      await page.reload();
      await expect(page.getByText(/count-\d+ handed/)).toBeVisible({ timeout: 60_000 });
      await expect(desktop).toHaveAttribute("href", href);
      // A panel on a new chat: its link names the server alone until the chat has an id. (Opened by its address: after
      // the menu's omp-app:// navigation the test's browser takes no more clicks in this tab.)
      const fresh = new URL(page.url());
      fresh.searchParams.delete("chat");
      await page.goto(fresh.toString());
      await expect(page.getByRole("heading", { name: "New chat" })).toBeVisible({
        timeout: 60_000,
      });
      await expect(desktop).toHaveAttribute(
        "href",
        new RegExp(`^omp-app://open\\?server=${server}$`),
      );

      // The desktop window shows the full app; for the link it runs this script in the page (`chat_link.rs`).
      await page.goto(new URL("/", page.url()).toString());
      const chats = page.getByRole("navigation", { name: "Chats" });
      await expect(chats).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("[data-chat-pane]").getByText(/count-\d+ handed/)).toHaveCount(0);
      await page.evaluate(
        (id) => window.dispatchEvent(new CustomEvent("omp-app:open-chat", { detail: id })),
        chat,
      );
      await expect(page.locator("[data-chat-pane]").getByText(/count-\d+ handed/)).toBeVisible({
        timeout: 60_000,
      });
      await expect(chatRow(page, "count_reply handed")).toHaveAttribute("aria-current", "true");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest.describe("framed by another app", () => {
    realTest.use({ serverEnv: { OMP_APP_FRAME_ANCESTORS: NOTES_APP } });

    realTest(
      "a page OMP_APP_FRAME_ANCESTORS names frames the lite view and chats in it; another page's frame is refused",
      async ({ realApp, browser }) => {
        const app = new URL((await realApp.open({ path: "/lite" })).url()).origin;
        // A side panel that frames the lite view, signed in with the launch link, under both of the server's names.
        const notesServer = createServer((_request, response) => {
          response.writeHead(200, { "Content-Type": "text/html" });
          response.end(
            `<!doctype html><title>notes</title><iframe title="omp" style="width:360px;height:700px;border:0" src="${app}/lite#token=${encodeURIComponent(realApp.token)}"></iframe>`,
          );
        });
        await new Promise<void>((resolve, reject) => {
          notesServer.once("error", reject);
          notesServer.listen(NOTES_PORT, "127.0.0.1", resolve);
        });
        const context = await browser.newContext();
        try {
          const notes = await context.newPage();
          await notes.goto(`${NOTES_APP}/notes`);
          const framed = notes.frameLocator('iframe[title="omp"]');
          await expect(framed.getByRole("textbox", { name: "Message" })).toHaveAttribute(
            "data-live",
            "true",
            { timeout: 120_000 },
          );
          await expect(framed.getByRole("link", { name: "Open in the full app" })).toBeVisible();
          await framed.getByRole("textbox", { name: "Message" }).fill("count_reply framed");
          await framed.getByRole("button", { name: "Send", exact: true }).click();
          await expect(framed.getByText(/count-\d+ framed/)).toBeVisible({ timeout: 60_000 });

          // A page no one named: the browser refuses the frame. The page's load waits for its frame, and the app's
          // page has its root from the start, so a frame that loaded the app would have it by now.
          await notes.goto(`${OTHER_APP}/notes`);
          await expect(notes.locator('iframe[title="omp"]')).toBeAttached();
          await expect(notes.frameLocator('iframe[title="omp"]').locator("#root")).toHaveCount(0);
        } finally {
          await context.close();
          notesServer.close();
        }
        expect(realApp.problems).toEqual([]);
      },
    );
  });

  realTest(
    "a new chat whose omp stopped before anything was sent still sends: a new chat starts in its place",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/lite" });
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      // The empty chat's omp stops, as when the server let go of a chat no page held while the computer slept: an
      // empty chat leaves no file to go on from.
      const started = [
        ...realApp.log().matchAll(/omp\.process thread=(\S+) status=running pid=(\d+)/g),
      ].at(-1);
      expect(started).toBeDefined();
      const [, thread = "", pid = "0"] = started ?? [];
      process.kill(Number(pid), "SIGKILL");
      await expect
        .poll(
          () =>
            new RegExp(`omp\\.process thread=${thread} status=(exited|error|stopped)`).test(
              realApp.log(),
            ),
          { timeout: 30_000 },
        )
        .toBe(true);

      // What the box sends reaches a chat: the reply comes, and nothing says it was not sent.
      await send(page, "hello");
      await expect(page.getByText("pong", { exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText(/^Could not send/)).toHaveCount(0);
      await expect(box(page)).toHaveValue("");
    },
  );

  realTest(
    "loading the page again shows the chat it showed, not the one its address named when the panel was built",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/lite" });
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await send(page, "hello");
      await expect(page.getByText("pong", { exact: true })).toBeVisible({ timeout: 60_000 });
      const link = await page
        .getByRole("link", { name: "Open in the full app" })
        .getAttribute("href");
      const first = decodeURIComponent(link?.split("#chat=")[1] ?? "");
      expect(first).not.toBe("");

      // The panel as a host builds it: its address names the chat it opens first.
      const built = new URL(page.url());
      built.searchParams.set("chat", first);
      await page.goto(built.toString());
      await expect(page.getByText("pong", { exact: true })).toBeVisible({ timeout: 60_000 });

      // Another chat, then the page loaded again (as the update's Reload does): the chat shown comes back.
      await page.getByRole("button", { name: "New chat" }).click();
      await send(page, "count_reply second");
      await expect(page.getByText(/count-\d+ second/)).toBeVisible({ timeout: 60_000 });
      await page.reload();
      await expect(page.getByText(/count-\d+ second/)).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText("pong", { exact: true })).toHaveCount(0);

      // A new chat with nothing in it yet: loading again starts a new chat.
      await page.getByRole("button", { name: "New chat" }).click();
      await expect(page.getByRole("heading", { name: "New chat" })).toBeVisible();
      await page.reload();
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await expect(page.getByRole("heading", { name: "New chat" })).toBeVisible();
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a chat the address names that the server no longer has is replaced by a new chat, with no error shown",
    async ({ realApp }) => {
      // As a host's panel loads again for a tab whose empty chat the server let go of (`?chat=` names it).
      const page = await realApp.open({
        path: "/lite",
        search: "?embed=1&chat=01a1ffff-0000-7000-8000-000000000000",
      });
      // The address stops naming the chat that is gone once a new one is in its place: loading again starts a new chat too.
      await expect
        .poll(() => new URL(page.url()).searchParams.get("chat"), { timeout: 90_000 })
        .toBeNull();
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await expect(page.getByRole("heading", { name: "New chat" })).toBeVisible();
      await expect(
        page.getByRole("alert").filter({ hasText: "Could not open this chat" }),
      ).toHaveCount(0);
      // The chat works.
      await send(page, "hello");
      await expect(page.getByText("pong", { exact: true })).toBeVisible({ timeout: 60_000 });
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a chat opened by its id that nothing was written in, whose omp then stopped, still sends: a new chat starts in its place",
    async ({ realApp }) => {
      const first = await realApp.open({ path: "/lite" });
      await expect(box(first)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      const link = await first
        .getByRole("link", { name: "Open in the full app" })
        .getAttribute("href");
      const asked = decodeURIComponent(link?.split("#chat=")[1] ?? "");
      expect(asked).not.toBe("");
      await first.close();

      // The panel as a host builds it for a tab that showed this chat before anything was written in it: the server
      // still has the chat, with nothing in it.
      const page = await realApp.open({
        path: "/lite",
        search: `?chat=${encodeURIComponent(asked)}`,
      });
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await expect(page.getByRole("alert")).toHaveCount(0);
      const started = [
        ...realApp.log().matchAll(/omp\.process thread=(\S+) status=running pid=(\d+)/g),
      ].at(-1);
      expect(started).toBeDefined();
      const [, thread = "", pid = "0"] = started ?? [];
      process.kill(Number(pid), "SIGKILL");
      await expect
        .poll(
          () =>
            new RegExp(`omp\\.process thread=${thread} status=(exited|error|stopped)`).test(
              realApp.log(),
            ),
          { timeout: 30_000 },
        )
        .toBe(true);

      // What the box sends reaches a chat, started in the stopped one's place: the reply comes, and nothing says it was
      // not sent or that the chat could not open.
      await send(page, "hello");
      await expect(page.getByText("pong", { exact: true })).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText(/^Could not send/)).toHaveCount(0);
      await expect(box(page)).toHaveValue("");
      expect(new URL(page.url()).searchParams.get("chat")).not.toBe(asked);
    },
  );

  realTest(
    "text typed in a chat the server lost, just before its tab was left, is in the box of the new chat that replaces it",
    async ({ realApp }) => {
      const first = await realApp.open({ path: "/lite" });
      await expect(box(first)).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      const gone = "01a1ffff-0000-7000-8000-00000000d0d0";
      // This browser's copy of the unsent text of a chat the server does not have, as typing there just before leaving
      // its tab leaves it (the server's copy comes 0.8 s after the last key, which the page may not outlive): not written
      // to the server yet (`unsent`), so it wins over the server's empty copy.
      await first.evaluate(
        (id) =>
          new Promise<void>((resolve, reject) => {
            const opening = indexedDB.open("omp-app-ui");
            opening.onerror = () => reject(opening.error);
            opening.onsuccess = () => {
              const db = opening.result;
              const writing = db.transaction("drafts", "readwrite");
              writing
                .objectStore("drafts")
                .put(
                  JSON.stringify({ v: 2, text: "words typed just before leaving", unsent: true }),
                  id,
                );
              writing.oncomplete = () => {
                db.close();
                resolve();
              };
              writing.onerror = () => reject(writing.error);
            };
          }),
        gone,
      );
      await first.goto(`${new URL(first.url()).origin}/lite?chat=${gone}`);
      await expect
        .poll(() => new URL(first.url()).searchParams.get("chat"), { timeout: 90_000 })
        .toBeNull();
      await expect(box(first)).toHaveValue("words typed just before leaving", { timeout: 60_000 });
      await expect(
        first.getByRole("alert").filter({ hasText: "Could not open this chat" }),
      ).toHaveCount(0);
    },
  );
});
