import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page, WebSocketRoute } from "@playwright/test";
import { chatRow } from "./middle";
import { codeToType, expect, type RealApp, realTest, startNewChat } from "./real-omp";

/**
 * Sending over a slow link (a cross-border link: round trips near a second, stalls of tens of seconds): what was sent
 * leaves the box and shows in the chat at once, not when the server's answer comes; one the link loses comes back to
 * the box.
 */

/** Whether a frame from the page sends a message (the chat host's `prompt`). */
function isPrompt(frame: string | Buffer): boolean {
  if (typeof frame !== "string") return false;
  try {
    const parsed = JSON.parse(frame) as {
      readonly method?: string;
      readonly args?: { readonly method?: string };
    };
    return parsed.method === "request" && parsed.args?.method === "prompt";
  } catch {
    return false;
  }
}

/** How many lines of the chats' files hold all of `parts`. */
function linesWith({ agentDir }: RealApp, ...parts: readonly string[]): number {
  const sessions = join(agentDir, "sessions");
  return readdirSync(sessions, { recursive: true })
    .map(String)
    .filter((name) => name.endsWith(".jsonl"))
    .flatMap((name) => readFileSync(join(sessions, name), "utf8").split("\n"))
    .filter((line) => parts.every((part) => line.includes(part))).length;
}

/** How often `words` were said, by the chats' files. */
const saidIn = (app: RealApp, words: string): number => linesWith(app, '"role":"user"', words);

realTest.describe("new UI: sending over a slow link", () => {
  realTest.setTimeout(180_000);

  realTest(
    "the message leaves the box and shows at once while the server's answer is still on its way",
    async ({ realApp }) => {
      /** How long each frame from the server takes to reach the page; the same for every frame, so none overtakes. */
      let delayMs = 0;
      const page = await realApp.open({
        path: "/",
        beforeLoad: (opened) =>
          opened.routeWebSocket(/\/ws/, (socket: WebSocketRoute) => {
            const server = socket.connectToServer();
            socket.onMessage((frame) => server.send(frame));
            server.onMessage((frame) => {
              if (delayMs === 0) socket.send(frame);
              else setTimeout(() => socket.send(frame), delayMs);
            });
          }),
      });
      await startNewChat(page);
      const box = page.getByRole("textbox", { name: "Message" }).first();
      const transcript = page.getByRole("region", { name: "Transcript" });
      const stop = page.getByRole("button", { name: "Stop", exact: true });
      // A chat open and idle, as when the owner writes into a chat he has open: its first message and reply over a
      // fast link (a new chat's first message waits for the chat to open, and says so in the box). The fake model
      // answers "pong".
      const pongs = transcript.getByText("pong", { exact: true });
      await box.fill("first over a fast link");
      await box.press("Enter");
      await expect(pongs).toHaveCount(1, { timeout: 90_000 });
      await expect(stop).toHaveCount(0, { timeout: 60_000 });
      await box.fill("sent over a slow link");
      delayMs = 4_000;
      await box.press("Enter");
      const sent = page
        .getByRole("region", { name: "Transcript" })
        .getByText("sent over a slow link", { exact: true });
      // Within a second, long before the answer (4 s away): the box is empty, the message is in the chat, and the
      // button says it is going.
      await expect(box).toHaveValue("", { timeout: 1_000 });
      await expect(sent).toBeVisible({ timeout: 1_000 });
      await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
      // omp's copy takes the early one's place: the message is there once, when the reply is done (every frame 4 s late).
      await expect(pongs).toHaveCount(2, { timeout: 90_000 });
      await expect(stop).toHaveCount(0, { timeout: 60_000 });
      await expect(sent).toHaveCount(1);
      await expect(box).toHaveValue("");
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "Alt+Up right after a message is queued takes it back once omp has it",
    async ({ realApp }) => {
      let delayMs = 0;
      const page = await realApp.open({
        path: "/",
        beforeLoad: (opened) =>
          opened.routeWebSocket(/\/ws/, (socket: WebSocketRoute) => {
            const server = socket.connectToServer();
            socket.onMessage((frame) => {
              if (delayMs === 0) server.send(frame);
              else setTimeout(() => server.send(frame), delayMs);
            });
            server.onMessage((frame) => socket.send(frame));
          }),
      });
      await startNewChat(page);
      const box = page.getByRole("textbox", { name: "Message" }).first();
      await box.fill("stream_steady");
      await box.press("Enter");
      await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeVisible({
        timeout: 90_000,
      });
      delayMs = 2_000;
      await box.fill("for later");
      await box.press("Control+Enter");
      const queued = page.getByRole("list", { name: "Queued messages" });
      await expect(queued).toContainText("for later");
      await expect(queued).toContainText("Sending…");
      await box.press("Alt+ArrowUp");
      await expect(box).toHaveValue("for later", { timeout: 20_000 });
      await expect(queued).toHaveCount(0);
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a message the link loses on its way is sent again on the next link, and runs once",
    async ({ realApp }) => {
      realApp.allowProblem(/WebSocket|The connection to the server was closed/i);
      let losePrompt = false;
      const page = await realApp.open({
        path: "/",
        beforeLoad: (opened) =>
          opened.routeWebSocket(/\/ws/, (socket: WebSocketRoute) => {
            const server = socket.connectToServer();
            socket.onMessage((frame) => {
              // The link dies with the message on it: the server never gets it.
              if (losePrompt && isPrompt(frame)) {
                losePrompt = false;
                void socket.close({ code: 1001, reason: "going away" });
                return;
              }
              server.send(frame);
            });
            server.onMessage((frame) => socket.send(frame));
          }),
      });
      await startNewChat(page);
      const box = page.getByRole("textbox", { name: "Message" }).first();
      const stop = page.getByRole("button", { name: "Stop", exact: true });
      await box.fill("first over a good link");
      await box.press("Enter");
      await expect(
        page.getByRole("region", { name: "Transcript" }).getByText("pong", { exact: true }),
      ).toHaveCount(1, { timeout: 90_000 });
      await expect(stop).toHaveCount(0, { timeout: 60_000 });
      await box.fill("lost on its way");
      losePrompt = true;
      await box.press("Enter");
      // The same send goes again on the next link (`host.send-once`): it runs once, and nothing comes back to the box.
      const transcript = page.getByRole("region", { name: "Transcript" });
      await expect(transcript.getByText("pong", { exact: true })).toHaveCount(2, {
        timeout: 90_000,
      });
      await expect(stop).toHaveCount(0, { timeout: 60_000 });
      await expect(transcript.getByText("lost on its way", { exact: true })).toHaveCount(1);
      await expect(box).toHaveValue("");
      await expect(page.getByText(/^Not sent:/)).toHaveCount(0);
    },
  );

  realTest(
    "one that arrived unheard is said once, also when the app is opened again only after a restart of the server",
    async ({ realApp }) => {
      realApp.allowProblem(/WebSocket|The connection to the server was closed/i);
      const WORDS = "arrived unheard";
      /** From then on the page hears nothing of the server, which hears the page. */
      let deaf = false;
      /** The request the words went with last, and whether the page heard its answer. */
      let sent: { readonly id: string; heard: boolean } | null = null;
      const heard = () => sent?.heard;
      const beforeLoad = (opened: Page) =>
        opened.routeWebSocket(/\/ws/, (socket: WebSocketRoute) => {
          const server = socket.connectToServer();
          socket.onMessage((frame) => {
            if (isPrompt(frame) && String(frame).includes(WORDS))
              sent = { id: (JSON.parse(String(frame)) as { id: string }).id, heard: false };
            server.send(frame);
          });
          server.onMessage((frame) => {
            if (deaf) return;
            socket.send(frame);
            if (sent !== null && String(frame).includes(`"id":"${sent.id}"`)) sent.heard = true;
          });
        });
      const page = await realApp.open({ path: "/", beforeLoad });
      const pongs = (on: Page) =>
        on.getByRole("region", { name: "Transcript" }).getByText("pong", { exact: true });
      const stop = (on: Page) => on.getByRole("button", { name: "Stop", exact: true });
      await startNewChat(page);
      const box = page.getByRole("textbox", { name: "Message" }).first();
      await box.fill("first over a good link");
      await box.press("Enter");
      await expect(pongs(page)).toHaveCount(1, { timeout: 90_000 });
      await expect(stop(page)).toHaveCount(0, { timeout: 60_000 });
      deaf = true;
      await box.fill(WORDS);
      await box.press("Enter");
      await expect.poll(() => saidIn(realApp, WORDS), { timeout: 60_000 }).toBe(1);
      // Its reply is whole, and the server knows it: one the restart cut off would be gone on with.
      await expect
        .poll(() => linesWith(realApp, '"role":"assistant"', '"stopReason":"stop"', "pong"), {
          timeout: 60_000,
        })
        .toBe(2);
      await expect
        .poll(() => readdirSync(join(realApp.appDataDir, "waiting-messages")))
        .toEqual([]);
      expect(heard()).toBe(false);
      const context = page.context();
      await page.close();
      deaf = false;
      sent = null;
      await realApp.restartServer();

      // This device still has it on its way, and sends it again as the chat is opened.
      const again = await realApp.open({ path: "/", context, beforeLoad });
      await chatRow(again, "first over a good link").click({ timeout: 60_000 });
      await expect.poll(heard, { timeout: 60_000 }).toBe(true);
      await expect(stop(again)).toHaveCount(0, { timeout: 60_000 });
      await expect(pongs(again)).toHaveCount(2);
      await expect(
        again.getByRole("region", { name: "Transcript" }).getByText(WORDS, { exact: true }),
      ).toHaveCount(1);
      expect(saidIn(realApp, WORDS)).toBe(1);
    },
  );

  realTest(
    "one sent into a reply that ended with the server goes to the chat as it is opened again",
    async ({ realApp }) => {
      realApp.allowProblem(/WebSocket|401|403|expired|ERR_CONNECTION/i);
      // A paired device, as a phone is: its page comes back by itself after a restart.
      const owner = await realApp.open({ path: "/" });
      const code = (await codeToType(owner)).replace("-", "");
      const page = await realApp.open({ path: "/", hash: `#pair=${code}` });
      await startNewChat(page);
      const box = page.getByRole("textbox", { name: "Message" }).first();
      const transcript = page.getByRole("region", { name: "Transcript" });
      const stop = page.getByRole("button", { name: "Stop", exact: true });
      await box.fill("first");
      await box.press("Enter");
      await expect(transcript.getByText("pong", { exact: true })).toHaveCount(1, {
        timeout: 90_000,
      });
      await expect(stop).toHaveCount(0, { timeout: 60_000 });
      await box.fill("stream_steady");
      await box.press("Enter");
      await expect(transcript).toContainText("Steady line 10:", { timeout: 60_000 });
      await realApp.restartServer();
      // The page still shows the reply as going on, and is not back at the server yet.
      await expect(stop).toBeVisible();
      await box.fill("sent into it");
      await box.press("Enter");
      await expect(transcript.getByText("sent into it", { exact: true })).toHaveCount(1, {
        timeout: 60_000,
      });
      await expect(stop).toHaveCount(0, { timeout: 60_000 });
      await expect(transcript).toContainText(/sent into it[\s\S]*pong/);
      await expect(box).toHaveValue("");
      await expect(page.getByText(/^Not sent:/)).toHaveCount(0);
      expect(saidIn(realApp, "sent into it")).toBe(1);
    },
  );
});
