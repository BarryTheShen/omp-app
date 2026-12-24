import { readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Page } from "@playwright/test";
import {
  SIGNED_OUT_TURN,
  STAND_IN_EXTENSION,
  withStandIn,
} from "../../../packages/server/test/fake-provider/stand-in-sign-in";
import { enableNativeSkills, expect, realTest, screenshots } from "./real-omp";

/**
 * A chat whose provider is signed out, opened on another device than the server's (Claude's sign-in ends a month after
 * it was made): it opens and says so, Sign in shows the provider's page from the server's own browser in the app, and the
 * turn that had stopped goes on by itself. On real omp, whose sign-in ends on its own computer.
 */

const said = (role: "user" | "assistant", rest: object) => ({
  type: "message",
  message: { role, timestamp: Date.UTC(2026, 9, 3), ...rest },
});

realTest.use({
  // The chat's own model, not the harness's.
  defaultModel: false,
  seedExtensions: { "sign-in.ts": STAND_IN_EXTENSION },
  serverEnv: { OMP_APP_BROWSER_PORT: "0", OMP_APP_BROWSER_NO_SANDBOX: "1" },
  seedEntries: {
    entries: [
      { type: "model_change", model: SIGNED_OUT_TURN.model },
      said("user", { content: [{ type: "text", text: "Say hello" }] }),
      said("assistant", {
        content: [],
        api: "openai-completions",
        provider: "stand-in",
        model: "fake-model",
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "error",
        errorMessage: SIGNED_OUT_TURN.error,
      }),
    ],
  },
});

/** What the fake model answers to anything it has no other answer for. */
const REPLY = "pong";

/** The app's address as another device has it: not the server's own computer's name for itself. */
const AWAY = "away.localhost";

/** Everything the page asks at `AWAY` goes to the app's server under its own address, as a proxy in front would send it. */
async function throughAway(page: Page): Promise<void> {
  const local = (address: string): string => address.replace(AWAY, "127.0.0.1");
  await page.route(
    (url) => url.hostname === AWAY,
    (route) => route.continue({ url: local(route.request().url()) }),
  );
  await page.routeWebSocket(
    (url) => url.hostname === AWAY,
    (here) => {
      const address = new URL(local(here.url()));
      const there = new WebSocket(address, {
        headers: { origin: `http://${address.host}` },
      } as unknown as string[]);
      const early: (string | Uint8Array<ArrayBuffer>)[] = [];
      here.onMessage((message) => {
        const sent = typeof message === "string" ? message : new Uint8Array(message);
        if (there.readyState === WebSocket.OPEN) there.send(sent);
        else early.push(sent);
      });
      here.onClose((code, reason) => there.close(code, reason));
      there.binaryType = "arraybuffer";
      there.onopen = () => {
        for (const message of early.splice(0)) there.send(message);
      };
      there.onmessage = ({ data }) =>
        here.send(typeof data === "string" ? data : Buffer.from(data as ArrayBuffer));
      there.onclose = ({ code, reason }) => void here.close({ code, reason });
    },
  );
}

realTest.describe("new UI: a chat whose provider is signed out", () => {
  realTest.setTimeout(240_000);
  realTest.beforeEach(async ({ realApp }) => {
    await enableNativeSkills(realApp.agentDir);
    const models = join(realApp.agentDir, "models.yml");
    await writeFile(models, withStandIn(await readFile(models, "utf8")));
  });

  for (const [device, viewport] of [
    ["a computer", { width: 1280, height: 800 }],
    ["a phone", { width: 390, height: 844 }],
  ] as const)
    realTest(
      `on ${device} it opens, Sign in shows the provider's page live, and the stopped turn goes on`,
      async ({ realApp, browser }) => {
        const context = await browser.newContext({ viewport, hasTouch: device === "a phone" });
        const page = await realApp.open({
          path: "/",
          host: AWAY,
          context,
          beforeLoad: throughAway,
        });
        if (device === "a phone")
          await page.getByRole("button", { name: "Chats", exact: true }).tap();
        await page
          .getByRole("navigation", { name: "Chats" })
          .getByRole("button", { name: /^Say hello/ })
          .click();
        await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute(
          "data-live",
          "true",
          { timeout: 60_000 },
        );
        const row = page.getByRole("alert").filter({ hasText: "stand-in is signed out" });
        await expect(row).toHaveCount(1);
        await page.screenshot({ path: join(screenshots, `signed-out-${viewport.width}.png`) });
        await row.getByRole("button", { name: "Sign in", exact: true }).click();

        const card = page.getByRole("dialog", { name: "Sign in to Stand-in" });
        await expect(card.getByRole("button", { name: "Sign in here" })).toBeVisible({
          timeout: 60_000,
        });
        await expect(card.getByRole("button", { name: "Cancel" })).toBeVisible();
        await page.screenshot({ path: join(screenshots, `sign-in-card-${viewport.width}.png`) });
        // The other way is one press away: the page for this device's browser, and the box its address goes in.
        await card.getByRole("button", { name: "Use this device's browser instead" }).click();
        await expect(card.getByRole("link", { name: "Open the sign-in page" })).toBeVisible();
        await expect(card.getByRole("textbox", { name: "Your answer" })).toBeVisible();

        await card.getByRole("button", { name: "Sign in here" }).click();
        const live = page.getByRole("application", { name: "Page: Approve" });
        await expect(live.locator("img")).toBeVisible({ timeout: 60_000 });
        await expect(page.getByText(/^127\.0\.0\.1:\d+$/)).toBeVisible();
        await page.screenshot({ path: join(screenshots, `sign-in-here-${viewport.width}.png`) });
        // Typed into the page through the field under it, as a phone does; Enter sends the page's form.
        const type = page.getByRole("textbox", { name: "Type into the page" });
        await type.fill("good-code");
        await type.press("Enter");

        await expect(page.getByText("Signed in to stand-in.")).toBeVisible({ timeout: 60_000 });
        await expect(live).toBeHidden();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        // omp tries the stopped turn again, and it is answered this time.
        await expect(
          page.getByText("The chat stopped here: stand-in is signed out."),
        ).toBeVisible();
        await expect(row).toHaveCount(0);
        await expect(page.getByRole("region", { name: "Transcript" })).toContainText(REPLY, {
          timeout: 60_000,
        });
        await page.screenshot({ path: join(screenshots, `signed-in-${viewport.width}.png`) });
        expect(realApp.problems).toEqual([]);
        await context.close();
      },
    );

  realTest(
    "signed in from one chat, another that stopped for it says so and has Go on",
    async ({ realApp }) => {
      // The same chat a second time, under its own id and words.
      const sessions = join(realApp.agentDir, "sessions");
      const [saved = ""] = (await readdir(sessions, { recursive: true })).filter((name) =>
        name.endsWith(".jsonl"),
      );
      const id = "01a33333-0000-7000-8000-000000000003";
      const second = id.replace(/3$/, "4");
      await writeFile(
        join(sessions, dirname(saved), `2026-10-03T00-00-01-000Z_${second}.jsonl`),
        (await readFile(join(sessions, saved), "utf8"))
          .replace(id, second)
          .replace("Say hello", "Wave hello"),
      );
      const page = await realApp.open();
      const chats = page.getByRole("navigation", { name: "Chats" });
      const transcript = page.getByRole("region", { name: "Transcript" });
      const row = transcript.getByRole("alert");
      await chats.getByRole("button", { name: /^Say hello/ }).click();
      await expect(row).toContainText("stand-in is signed out", { timeout: 60_000 });

      await chats.getByRole("button", { name: /^Wave hello/ }).click();
      await expect(transcript).toContainText("Wave hello", { timeout: 60_000 });
      await row.getByRole("button", { name: "Sign in", exact: true }).click();
      const card = page.getByRole("dialog", { name: "Sign in to Stand-in" });
      // On the server's own computer the page's address goes in the box, as before.
      const link = card.getByRole("link", { name: "Open the sign-in page" });
      const back = new URL((await link.getAttribute("href", { timeout: 60_000 })) ?? "");
      const answer = card.getByRole("textbox", { name: "Your answer" });
      await answer.fill(`${back.searchParams.get("redirect_uri")}?code=good-code`);
      await answer.press("Enter");
      await expect(transcript).toContainText(REPLY, { timeout: 60_000 });

      await chats.getByRole("button", { name: /^Say hello/ }).click();
      await expect(row).toContainText("This chat stopped while stand-in was signed out", {
        timeout: 20_000,
      });
      await expect(row.getByRole("button", { name: "Sign in" })).toHaveCount(0);
      await row.getByRole("button", { name: "Go on" }).click();
      await expect(transcript).toContainText(REPLY, { timeout: 60_000 });
      await expect(row).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );
});
