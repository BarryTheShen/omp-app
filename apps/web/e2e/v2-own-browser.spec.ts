import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { APP_ROOT, expect, realTest, screenshots, sendPrompt, startNewChat } from "./real-omp";

/**
 * A chat in the person's own browser, as the person sees it in the app: the request, in the chat and on the card in the
 * Browser panel, then the chat's tab live, Take over and Continue, and the access taken back. The browser is real: a Chrome
 * with omp's extension (`packages/server/test/e2e/persons-browser.ts`) at the relay's usual port, so one test at a time.
 */

const PERSONS_BROWSER = resolve(APP_ROOT, "packages/server/test/e2e/persons-browser.ts");
const RELAY_PORT = 9224;

const PAGE = `<!doctype html><title>Rules</title>
<body style="font: 20px sans-serif; padding: 40px; background: #f4f6fa">
<h1>Mail rules</h1><label>Rule name <input style="font: inherit" size="30"></label><button>Save</button>`;

realTest.describe("new UI: a chat in your own browser", () => {
  realTest.setTimeout(240_000);
  let folder: string;
  let site: Server;
  let browser: ChildProcess | null = null;

  realTest.beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "omp-app-persons-browser-"));
    site = createServer((_request, response) => {
      response.setHeader("content-type", "text/html");
      response.end(PAGE);
    });
    await new Promise<void>((listens) => site.listen(0, "127.0.0.1", listens));
  });
  realTest.afterEach(async ({ realApp }, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) {
      mkdirSync(screenshots, { recursive: true });
      const file = `own-browser-server-${testInfo.repeatEachIndex}.log`;
      writeFileSync(join(screenshots, file), realApp.log());
    }
    const closed = browser && new Promise((done) => browser?.once("exit", done));
    browser?.stdin?.end();
    await closed;
    browser = null;
    site.close();
    await rm(folder, { recursive: true, force: true });
  });

  /** The person opens their browser, on the computer the app runs on. */
  async function openBrowser(appHome: string): Promise<void> {
    const child = spawn("bun", [PERSONS_BROWSER, folder, String(RELAY_PORT), appHome], {
      stdio: ["pipe", "pipe", "inherit"],
    });
    browser = child;
    await new Promise<void>((ready, failed) => {
      createInterface({ input: child.stdout }).on("line", (line) => line === "READY" && ready());
      child.once("exit", (code) => failed(new Error(`The browser did not start (${code}).`)));
    });
  }

  realTest(
    "it asks once, works in a tab that is shown live, gives way to the person, and loses its access when they say so",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      await page.getByRole("button", { name: "Browser", exact: true }).click();
      const panel = page
        .getByRole("complementary", { name: "Side panel" })
        .getByRole("region", { name: "Browser", exact: true });
      await panel.getByRole("button", { name: "Your own browser" }).click();
      const section = panel.getByRole("region", { name: "Your own browser" });
      await expect(section).toContainText("Waiting for your browser", { timeout: 30_000 });
      await openBrowser(join(realApp.agentDir, "../home"));
      await expect(section).toContainText("Each chat requests access before it uses the browser.", {
        timeout: 60_000,
      });

      const box = page.getByRole("textbox", { name: "Message" }).first();
      const address = `http://127.0.0.1:${(site.address() as AddressInfo).port}/rules`;
      const code = [
        `const tab = await browser.open({ name: "mail", url: ${JSON.stringify(address)} });`,
        `await tab.fill("input", "Internship replies");`,
        "for (let turn = 0; turn < 12; turn += 1) { await tab.title(); await Bun.sleep(1000); }",
        `return await tab.evaluate(() => document.querySelector("input").value);`,
      ].join(" ");
      // Its first message names the chat, on the card too.
      await sendPrompt(box, "look at my mail rules");
      await expect(page.getByText("pong", { exact: true })).toBeVisible({ timeout: 60_000 });
      await sendPrompt(
        box,
        `call_tool eval ${JSON.stringify({ language: "js", code, timeout: 90 })}`,
      );

      // The same request in the chat and on the card; answered on the card, it goes from the chat too.
      const card = section
        .getByRole("list", { name: "Chats in your browser" })
        .getByRole("listitem");
      await expect(card.getByRole("heading")).toHaveText(
        "“look at my mail rules” requests access to your browser",
        {
          timeout: 60_000,
        },
      );
      const request = page.getByText("This chat requests access to your browser");
      await expect(request).toBeVisible();
      await page.screenshot({ path: join(screenshots, "own-browser-asks.png") });
      await card.getByRole("button", { name: "Allow", exact: true }).click();
      await expect(request).toHaveCount(0);

      await expect(card.getByRole("img", { name: "Current page" })).toBeVisible({
        timeout: 60_000,
      });
      await expect(card).toContainText("Allowed for this task");
      await expect(card).toContainText("Rules");
      await expect(card).toContainText("Typing in “Rule name”");
      await page.screenshot({ path: join(screenshots, "own-browser-works.png") });

      await card.getByRole("button", { name: "Take over" }).click();
      await expect(card).toContainText("You have taken over.");
      await page.screenshot({ path: join(screenshots, "own-browser-taken.png") });
      await card.getByRole("button", { name: "Continue" }).click();
      await expect(card.getByRole("button", { name: "Take over" })).toBeVisible();

      // Its turn is over: what it entered is there, its tab stays listed, and it may come back.
      await expect(page.getByText("pong", { exact: true })).toHaveCount(2, { timeout: 60_000 });
      await page.getByRole("button", { name: /^eval const tab/ }).click();
      await expect(page.getByText(/^"?Internship replies"?$/)).toBeVisible();
      await expect(card.getByRole("button", { name: "Take over" })).toHaveCount(0);
      await card.getByRole("button", { name: "1 tab open" }).click();
      await expect(card.getByRole("button", { name: /Rules/ })).toBeVisible();
      await page.screenshot({ path: join(screenshots, "own-browser-rests.png") });

      // On a phone the card stands among the chat's details; there the access ends.
      await page.setViewportSize({ width: 390, height: 844 });
      const details = page.getByRole("region", { name: "Chat details" });
      const end = details.getByRole("button", { name: "End access" });
      await expect(end).toBeVisible();
      expect((await end.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await page.screenshot({ path: join(screenshots, "own-browser-rests-narrow.png") });
      await end.click();
      await expect(end).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );
});
