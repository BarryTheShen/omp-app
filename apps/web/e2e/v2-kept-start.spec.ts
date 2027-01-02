import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, realTest } from "./real-omp";
import { LateAnswers } from "./slow-link";

/**
 * The page without its link (`apps/ui`): a reload shows what this browser kept before the server answers, and what is
 * sent meanwhile, or was on its way when the page ended, goes once the link is there, one time.
 */
realTest.describe("new UI before its link is up", () => {
  realTest.setTimeout(180_000);
  realTest.use({ seedSessions: 2 });

  interface Link {
    /**
     * Nothing gets through either way: an open link dies without closing, for good, and one opened meanwhile never
     * answers.
     */
    dead: boolean;
    /** The server turns every new link away: this device is not paired (any more). */
    unpaired: boolean;
  }

  /** The page's link, which a test cuts. */
  async function linkOf(page: Page): Promise<Link> {
    const link: Link = { dead: false, unpaired: false };
    await page.routeWebSocket(/\/ws/, (ws) => {
      if (link.unpaired) {
        void ws.close({ code: 4401, reason: "not paired" });
        return;
      }
      if (link.dead) return;
      let died = false;
      const works = () => {
        died = died || link.dead;
        return !died;
      };
      const server = ws.connectToServer();
      ws.onMessage((message) => {
        if (works()) server.send(message);
      });
      server.onMessage((message) => {
        if (works()) ws.send(message);
      });
    });
    return link;
  }

  const chats = (page: Page) => page.getByRole("navigation", { name: "Chats" });
  const transcript = (page: Page) => page.getByRole("region", { name: "Transcript" });
  const box = (page: Page) => page.getByRole("textbox", { name: "Message" });
  const live = async (page: Page, timeout = 60_000) =>
    await expect(box(page)).toHaveAttribute("data-live", "true", { timeout });
  const send = async (page: Page, text: string) => {
    await box(page).fill(text);
    await box(page).press("Enter");
    // The box is free and the message there from the press on.
    await expect(box(page)).toHaveValue("", { timeout: 1_000 });
  };
  const said = (page: Page, text: string) => transcript(page).getByText(text, { exact: true });

  async function openSeeded(page: Page): Promise<void> {
    await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
    await expect(transcript(page).getByText("Seeded chat 1")).toBeVisible({ timeout: 60_000 });
    await live(page);
  }

  realTest(
    "a reload shows the kept chats and messages while no server answers; a message sent then goes once it does",
    async ({ realApp }) => {
      let link!: Link;
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (target) => {
          link = await linkOf(target);
        },
      });
      await openSeeded(page);

      link.dead = true;
      await page.reload();
      await expect(chats(page).getByRole("button", { name: "Seeded chat 2" })).toBeVisible({
        timeout: 3_000,
      });
      await expect(transcript(page).getByText("Seeded chat 1")).toBeVisible({ timeout: 3_000 });
      await send(page, "hello");
      await expect(said(page, "hello")).toBeVisible({ timeout: 1_000 });
      // Under the message, where the reply will be, and over the box.
      await expect(page.getByText(/^Sending/)).toHaveCount(2, { timeout: 3_000 });
      await expect(page.getByText("Connecting to the server…")).toBeVisible({ timeout: 10_000 });

      link.dead = false;
      await expect(said(page, "pong")).toBeVisible({ timeout: 60_000 });
      await expect(said(page, "hello")).toHaveCount(1);
      await expect(page.getByText(/^Sending/)).toHaveCount(0);
      await expect(page.getByText("Connecting to the server…")).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a message on its way when the page is reloaded is still sent, once",
    async ({ realApp }) => {
      let link!: Link;
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (target) => {
          link = await linkOf(target);
        },
      });
      await openSeeded(page);

      link.dead = true;
      await send(page, "hello");
      await expect(said(page, "hello")).toBeVisible({ timeout: 1_000 });
      link.dead = false;
      await page.reload();
      await expect(said(page, "pong")).toBeVisible({ timeout: 60_000 });
      await expect(said(page, "hello")).toHaveCount(1);

      // The server has it: the next reload sends nothing again.
      await page.reload();
      await live(page);
      await page.waitForTimeout(1_500);
      await expect(said(page, "hello")).toHaveCount(1);
      await expect(said(page, "pong")).toHaveCount(1);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a page that ended mid-reply is opened again as it was, before a server answers: what was sent, the reply so far, what waits",
    async ({ realApp }) => {
      let link!: Link;
      const beforeLoad = async (target: Page) => {
        link = await linkOf(target);
      };
      const page = await realApp.open({ path: "/", beforeLoad });
      const queued = (on: Page) => on.getByRole("list", { name: "Queued messages" });
      const stop = (on: Page) => on.getByRole("button", { name: "Stop", exact: true });
      const lastLine = async (on: Page) =>
        [...(await transcript(on).innerText()).matchAll(/Steady line (\d+):/g)]
          .map((line) => Number(line[1]))
          .at(-1) ?? -1;
      await openSeeded(page);
      await send(page, "stream_steady");
      await expect(transcript(page).getByText(/Steady line 5:/)).toBeVisible({ timeout: 60_000 });
      await box(page).fill("for later");
      await box(page).press("Control+Enter");
      await expect(queued(page)).toContainText("for later");
      await expect(queued(page).getByText("Sending…")).toHaveCount(0, { timeout: 10_000 });
      // The server has it, and the page writes that down for the next opening: a page that goes some 20 ms later takes
      // that with it, and shows the message again only once the link is back.
      await page.waitForTimeout(500);

      link.dead = true;
      const before = await lastLine(page);
      await page.reload();
      await expect(said(page, "stream_steady")).toBeVisible({ timeout: 3_000 });
      await expect(transcript(page)).toContainText("Steady line 5:", { timeout: 3_000 });
      const kept = await lastLine(page);
      expect(kept).toBeGreaterThanOrEqual(before);
      await expect(transcript(page).getByText("Seeded chat 1")).toHaveCount(1);
      await expect(queued(page)).toContainText("for later");
      await expect(stop(page)).toBeVisible();
      await expect(transcript(page).getByText("thinking…")).toBeVisible();

      // The server's answers take its place: nothing said goes from the screen for a moment, and nothing comes twice.
      await page.evaluate(() => {
        const seen = { least: Number.POSITIVE_INFINITY, most: 0 };
        (window as unknown as { seen: typeof seen }).seen = seen;
        const look = (): void => {
          const text =
            document.querySelector("section[aria-label='Transcript']")?.textContent ?? "";
          const lines = text.match(/Steady line \d+:/g)?.length ?? 0;
          const sent = text.split("stream_steady").length - 1;
          seen.least = Math.min(seen.least, sent === 0 ? 0 : lines);
          seen.most = Math.max(seen.most, sent);
          requestAnimationFrame(look);
        };
        look();
      });
      link.dead = false;
      await expect(box(page)).toHaveAttribute("data-live", "true", { timeout: 60_000 });
      await expect.poll(() => lastLine(page), { timeout: 60_000 }).toBeGreaterThan(kept + 5);
      const seen = await page.evaluate(
        () => (window as unknown as { seen: { least: number; most: number } }).seen,
      );
      expect(seen).toEqual({ least: kept + 1, most: 1 });
      await expect(said(page, "stream_steady")).toHaveCount(1);
      await expect(queued(page).getByText("for later")).toHaveCount(1);

      // Ended without a word, as by a crash: what the server had is there all the same.
      await stop(page).click();
      await expect(stop(page)).toHaveCount(0, { timeout: 60_000 });
      await send(page, "stream_steady once more");
      await expect(transcript(page).getByText(/Steady line 1:/)).toHaveCount(2, {
        timeout: 60_000,
      });
      const context = page.context();
      await page.close();
      const again = await realApp.open({
        path: "/",
        context,
        beforeLoad: async (target) => {
          await beforeLoad(target);
          link.dead = true;
        },
      });
      await expect(said(again, "stream_steady once more")).toHaveCount(1, { timeout: 10_000 });
      await expect(stop(again)).toBeVisible();
      link.dead = false;
      await expect(box(again)).toHaveAttribute("data-live", "true", { timeout: 60_000 });
      await expect(said(again, "stream_steady once more")).toHaveCount(1);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest.describe("with a turn that omp is slow to start", () => {
    // No turn begins while the file is there: omp has the message, and nobody heard of it yet.
    realTest.use({
      // Without it the fake provider's setup turns off omp's own discovery, which loads the agent folder's extensions.
      serverEnv: { FAKE_OPENAI_ENABLE_RULES: "1" },
      seedExtensions: {
        "slow-start.ts": `import { existsSync } from "node:fs";
export default function slowStart(pi) {
  pi.on("before_agent_start", async () => {
    while (existsSync(process.env.PI_CODING_AGENT_DIR + "/hold-turn")) await Bun.sleep(100);
  });
}
`,
      },
    });

    realTest(
      "a message sent after a stopped reply is there once when the page ended before its turn, not in the box",
      async ({ realApp }) => {
        const page = await realApp.open({ path: "/" });
        const stop = page.getByRole("button", { name: "Stop", exact: true });
        await openSeeded(page);
        await send(page, "stream_steady");
        await expect(transcript(page).getByText(/Steady line 1:/)).toBeVisible({ timeout: 60_000 });
        await stop.click();
        await expect(stop).toHaveCount(0, { timeout: 60_000 });

        const hold = join(realApp.agentDir, "hold-turn");
        await writeFile(hold, "");
        await send(page, "hello");
        // The server has it once this browser keeps it as one to be shown.
        const kept = () =>
          page.evaluate(async () => {
            const opened = await new Promise<IDBDatabase>((resolve, reject) => {
              const asked = indexedDB.open("omp-app-ui-windows");
              asked.onsuccess = () => resolve(asked.result);
              asked.onerror = () => reject(asked.error);
            });
            const all = await new Promise<unknown[]>((resolve) => {
              const asked = opened.transaction("windows").objectStore("windows").getAll();
              asked.onsuccess = () => resolve(asked.result);
            });
            opened.close();
            return all.some(
              (each) => (each as { pending?: { text: string } | null }).pending?.text === "hello",
            );
          });
        await expect.poll(kept, { timeout: 30_000 }).toBe(true);
        const context = page.context();
        await page.close();

        const again = await realApp.open({ path: "/", context });
        await expect(said(again, "hello")).toBeVisible({ timeout: 10_000 });
        await live(again);
        // Time for all that the open asks for: the results told again, the chat's state, the file.
        await again.waitForTimeout(3_000);
        await expect(said(again, "hello")).toHaveCount(1);
        await expect(box(again)).toHaveValue("");
        await expect(again.getByRole("button", { name: "Stop", exact: true })).toBeVisible();

        await rm(hold);
        await expect(said(again, "pong")).toBeVisible({ timeout: 60_000 });
        await expect(said(again, "hello")).toHaveCount(1);
        await expect(box(again)).toHaveValue("");
        expect(realApp.problems).toEqual([]);
      },
    );
  });

  for (const [name, method] of [
    ["Edit queued message", "remove_queued_message"],
    ["Stop", "abort_and_restore_queue"],
  ] as const)
    realTest(
      `the words "${name}" takes out of the queue are in the box, once, when the page ended before the answer`,
      async ({ realApp }) => {
        const late = new LateAnswers();
        const page = await realApp.open({ path: "/", beforeLoad: late.attach });
        await openSeeded(page);
        await send(page, "stream_steady");
        await expect(transcript(page).getByText(/Steady line 1:/)).toBeVisible({ timeout: 60_000 });
        await box(page).fill("after this, the docs");
        await box(page).press("Control+Enter");
        const queued = (of: Page) => of.getByRole("list", { name: "Queued messages" });
        await expect(queued(page).getByText("after this, the docs")).toBeVisible({
          timeout: 30_000,
        });

        late.hold(({ args }) => args.method === method);
        await page.getByRole("button", { name, exact: true }).click();
        await expect.poll(() => late.waiting, { timeout: 30_000 }).toBe(1);
        const context = page.context();
        await page.close();

        const again = await realApp.open({ path: "/", context });
        await expect(box(again)).toHaveValue("after this, the docs", { timeout: 60_000 });
        await live(again);
        await again.waitForTimeout(3_000);
        await expect(box(again)).toHaveValue("after this, the docs");
        await expect(queued(again)).toHaveCount(0);
        await expect(said(again, "after this, the docs")).toHaveCount(0);

        // Nor does it come back at the next start.
        await again.reload();
        await live(again);
        await again.waitForTimeout(3_000);
        await expect(box(again)).toHaveValue("after this, the docs");
        expect(realApp.problems).toEqual([]);
      },
    );

  realTest(
    "a message on its way in a chat that is not shown after the reload is sent all the same",
    async ({ realApp }) => {
      let link!: Link;
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (target) => {
          link = await linkOf(target);
        },
      });
      await openSeeded(page);
      link.dead = true;
      await send(page, "hello");
      await page.waitForTimeout(500);
      // The page ends on it, and the next one opens on another chat, over a minute later.
      await page.evaluate(async () => {
        localStorage.setItem("omp-app-test:closed", "1");
        const opened = await new Promise<IDBDatabase>((resolve, reject) => {
          const asked = indexedDB.open("omp-app-ui");
          asked.onsuccess = () => resolve(asked.result);
          asked.onerror = () => reject(asked.error);
        });
        const drafts = opened.transaction("drafts", "readwrite").objectStore("drafts");
        const kept = await new Promise<string>((resolve) => {
          const asked = drafts.get("chat-outbox");
          asked.onsuccess = () => resolve(asked.result as string);
        });
        const earlier = JSON.parse(kept, (key, value) => (key === "at" ? value - 120_000 : value));
        drafts.put(JSON.stringify(earlier), "chat-outbox");
        // The next page begins at New chat.
        for (const storage of [localStorage, sessionStorage])
          storage.removeItem("omp-app.ui.place");
        history.replaceState(null, "");
      });
      link.dead = false;
      await page.reload();
      await expect(chats(page).getByRole("button", { name: "Seeded chat 2" })).toBeVisible();
      await chats(page).getByRole("button", { name: "Seeded chat 2" }).click();
      await live(page);
      // Sent behind the scenes; the chat, opened after that, has it with its answer.
      await page.waitForTimeout(12_000);
      await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
      await expect(said(page, "pong")).toBeVisible({ timeout: 30_000 });
      await expect(said(page, "hello")).toHaveCount(1);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a message into a running reply shows in the queue while nothing gets through, and joins the reply once it does",
    async ({ realApp }) => {
      let link!: Link;
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (target) => {
          link = await linkOf(target);
        },
      });
      await openSeeded(page);
      await send(page, "stream_steady");
      await expect(transcript(page).getByText(/Steady line 3\b/)).toBeVisible({ timeout: 60_000 });

      link.dead = true;
      await send(page, "count_reply also");
      const queued = page.getByRole("list", { name: "Queued messages" });
      await expect(queued.getByText("count_reply also")).toBeVisible({ timeout: 1_000 });
      await expect(queued.getByText("Sending…")).toBeVisible({ timeout: 3_000 });
      link.dead = false;
      // The page finds its link dead and opens another; the message is there once, whichever way omp takes it in.
      await expect(queued.getByText("Sending…")).toHaveCount(0, { timeout: 60_000 });
      await expect(transcript(page).getByText(/count-\d+ also/)).toBeVisible({ timeout: 90_000 });
      await expect(said(page, "count_reply also")).toHaveCount(1);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a browser the server no longer knows shows the pairing page in place of what it kept, from then on at once",
    async ({ realApp }) => {
      let link!: Link;
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (target) => {
          link = await linkOf(target);
        },
      });
      await openSeeded(page);
      link.unpaired = true;
      await page.reload();
      await expect(chats(page)).toHaveCount(0, { timeout: 10_000 });
      await expect(page.getByText(/pair/i).first()).toBeVisible();
      await page.reload();
      await expect(page.getByText(/pair/i).first()).toBeVisible();
      await expect(chats(page)).toHaveCount(0);
      await expect(page.getByText("Seeded chat 1")).toHaveCount(0);
    },
  );
});
