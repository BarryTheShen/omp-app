import { createServer, type Server } from "node:http";
import type { WebSocketRoute } from "@playwright/test";
import { expect, realTest } from "./real-omp";

/** Ends the host page's server and its open connections, so a repeat of the test can take its port again. */
async function stop(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

/**
 * The embed protocol, on real omp: a page that frames the lite view (a browser extension's panel, an editor's webview)
 * says hello with its settings, what it has open and a tool. The panel greets as the host asks, shows what goes with each
 * message and lets you leave it out; the chat gets the host's tool, and the fake model's call of it reaches the host page,
 * whose answer reaches the chat.
 */
/** Below the ports Linux gives to connections: one of those may be taken already. */
const HOST_PORT = 20_000 + Math.floor(Math.random() * 12_000);
const HOST_APP = `http://127.0.0.1:${HOST_PORT}`;

/**
 * The host page: frames the panel, answers its `listening` with a hello, and answers each call of its tool. `vscode`:
 * the frame is sandboxed as VS Code's webview is (no window may open from it), and the page opens what the panel asks
 * it to open (`open`), keeps the address, and says so (`opened`). `chat`: the panel opens that chat (`?chat=`), as a
 * panel loaded again opens the chat it had.
 */
function hostPage(
  app: string,
  token: string,
  vscode = false,
  chat?: string,
  files = false,
): string {
  const script = `
const frame = document.querySelector("iframe");
const app = ${JSON.stringify(app)};
window.calls = [];
window.ready = [];
window.opens = [];
window.reveals = [];
window.log = [];
const send = (message) => frame.contentWindow.postMessage({ omp: "embed", v: 1, ...message }, app);
window.setContext = (context) => send({ type: "context", context });
window.sendEdits = (chat, pages) => send({ type: "edits", chat, pages });
window.addEventListener("message", (event) => {
  if (event.origin !== app || event.source !== frame.contentWindow) return;
  const message = event.data;
  if (message === null || typeof message !== "object" || message.omp !== "embed") return;
  if (message.type === "listening") {
    send({
      type: "hello",
      host: "testhost",
      settings: { greeting: "Hello from the host" },
      context: { kind: "page", title: "Host page title", uri: "https://example.com/doc", selection: "the selected words" },
      tools: [{ name: "page_title", description: "Says the title of the page the host shows", parameters: { type: "object", properties: {} } }],
      ${files ? 'files: { project: "demo", id: "0123456789abcdef" },' : ""}
    });
  }
  if (message.type === "ready") window.ready.push(message);
  if (message.type === "turn") window.log.push({ turn: message.working, sent: message.sent === true });
  if (message.type === "tool_call") {
    window.calls.push(message);
    window.log.push({ call: message.name });
    send({ type: "tool_result", callId: message.callId, result: { content: [{ type: "text", text: "host title: Host page title" }] } });
  }
  if (message.type === "open" && ${vscode}) {
    window.opens.push(message.url);
    send({ type: "opened", url: message.url });
  }
  if (message.type === "reveal") {
    window.reveals.push(message.uri);
    send({ type: "revealed", id: message.id, ok: true });
  }
});`;
  const sandbox = vscode
    ? ' sandbox="allow-scripts allow-same-origin allow-forms allow-downloads"'
    : "";
  const asked = chat === undefined ? "" : `?chat=${encodeURIComponent(chat)}`;
  return `<!doctype html><title>host</title><iframe title="omp"${sandbox} style="width:420px;height:760px;border:0" src="${app}/lite${asked}#token=${encodeURIComponent(token)}"></iframe><script>${script}</script>`;
}

realTest.describe("new UI lite view framed by a host that speaks the embed protocol", () => {
  realTest.setTimeout(240_000);
  realTest.use({ serverEnv: { OMP_APP_FRAME_ANCESTORS: HOST_APP } });

  realTest(
    "the host's greeting and what it has open show; its tool is the chat's and its answer comes back; what is open can be left out",
    async ({ realApp, browser }) => {
      const app = new URL((await realApp.open({ path: "/lite" })).url()).origin;
      const server = createServer((_request, response) => {
        response.writeHead(200, { "Content-Type": "text/html" });
        response.end(hostPage(app, realApp.token));
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(HOST_PORT, "127.0.0.1", resolve);
      });
      const context = await browser.newContext();
      try {
        const host = await context.newPage();
        await host.goto(`${HOST_APP}/doc`);
        const panel = host.frameLocator('iframe[title="omp"]');
        const box = panel.getByRole("textbox", { name: "Message" });
        await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await expect(panel.getByText("Hello from the host")).toBeVisible({ timeout: 30_000 });
        const sentWith = panel.getByRole("region", {
          name: "Sent with your messages, from testhost",
        });
        await expect(sentWith).toContainText("A selection on Host page title");
        // The chat took the host's tool, and said so.
        await expect
          .poll(() =>
            host.evaluate(
              () => (window as unknown as { ready: { tools: string[] }[] }).ready.at(-1)?.tools,
            ),
          )
          .toEqual(["page_title"]);

        await box.fill("call_tool page_title {}");
        await panel.getByRole("button", { name: "Send", exact: true }).click();
        await expect(panel.getByText("tool said: host title: Host page title")).toBeVisible({
          timeout: 60_000,
        });
        expect(
          await host.evaluate(() =>
            (window as unknown as { calls: { name: string }[] }).calls.map((call) => call.name),
          ),
        ).toEqual(["page_title"]);
        // The message shows what was typed, and what went with it as a tag over the message (outside its bubble), not
        // the block.
        const transcript = panel.getByRole("region", { name: "Transcript" });
        const typed = transcript.getByText("call_tool page_title {}");
        await expect(typed).toBeVisible();
        const tag = transcript.getByRole("list", { name: "Sent with what was open in testhost" });
        await expect(tag).toContainText("A selection on Host page title");
        await expect(transcript.getByText("<host-context", { exact: false })).toHaveCount(0);
        const bubble = typed.locator("xpath=ancestor::div[contains(@class,'tr-body')][1]");
        await expect(
          bubble.getByRole("list", { name: "Sent with what was open in testhost" }),
        ).toHaveCount(0);
        const [tagBox, bubbleBox] = [await tag.boundingBox(), await bubble.boundingBox()];
        expect(tagBox?.y ?? 0).toBeLessThan(bubbleBox?.y ?? 0);
        expect((tagBox?.y ?? 0) + (tagBox?.height ?? 0)).toBeLessThanOrEqual(
          (bubbleBox?.y ?? 0) + 1,
        );
        // At the bubble's right edge, as the bubble sits.
        expect(
          Math.abs(
            (tagBox?.x ?? 0) +
              (tagBox?.width ?? 0) -
              ((bubbleBox?.x ?? 0) + (bubbleBox?.width ?? 0)),
          ),
        ).toBeLessThan(12);

        // Left out, it goes with no message until the host says something else is open.
        await sentWith.getByRole("button", { name: "Don't send this" }).click();
        await expect(sentWith).toBeHidden();
        await box.fill("count_reply leftout");
        await panel.getByRole("button", { name: "Send", exact: true }).click();
        await expect(panel.getByText(/count-\d+ leftout/)).toBeVisible({ timeout: 60_000 });
        await expect(
          transcript.getByRole("list", { name: "Sent with what was open in testhost" }),
        ).toHaveCount(1);
        await host.evaluate(() =>
          (window as unknown as { setContext: (context: unknown) => void }).setContext({
            kind: "page",
            title: "Another page",
          }),
        );
        await expect(sentWith).toContainText("Looking at Another page");
      } finally {
        await context.close();
        await stop(server);
      }
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a reply's reference to a SiYuan block is a chip, and a click asks the host to show that block",
    async ({ realApp, browser }) => {
      const app = new URL((await realApp.open({ path: "/lite" })).url()).origin;
      const server = createServer((_request, response) => {
        response.writeHead(200, { "Content-Type": "text/html" });
        response.end(hostPage(app, realApp.token));
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(HOST_PORT, "127.0.0.1", resolve);
      });
      const context = await browser.newContext();
      try {
        const host = await context.newPage();
        await host.goto(`${HOST_APP}/doc`);
        const panel = host.frameLocator('iframe[title="omp"]');
        const box = panel.getByRole("textbox", { name: "Message" });
        await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await box.fill("siyuan_ref_probe");
        await panel.getByRole("button", { name: "Send", exact: true }).click();
        const chip = panel
          .getByRole("region", { name: "Transcript" })
          .getByRole("link", { name: "the plan's first paragraph" });
        await expect(chip).toBeVisible({ timeout: 60_000 });
        await chip.click();
        await expect
          .poll(() => host.evaluate(() => (window as unknown as { reveals: string[] }).reveals))
          .toEqual(["siyuan://blocks/20261105162647-ghq0f0w"]);
        // The host showed it: nothing opened in a new window as well.
        expect(context.pages()).toHaveLength(1);
      } finally {
        await context.close();
        await stop(server);
      }
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "in a panel whose host holds the project, a reply's link to a file goes to the host, at its line (#148)",
    async ({ realApp, browser }) => {
      const app = new URL((await realApp.open({ path: "/lite" })).url()).origin;
      const server = createServer((_request, response) => {
        response.writeHead(200, { "Content-Type": "text/html" });
        response.end(hostPage(app, realApp.token, false, undefined, true));
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(HOST_PORT, "127.0.0.1", resolve);
      });
      const context = await browser.newContext();
      try {
        const host = await context.newPage();
        await host.goto(`${HOST_APP}/doc`);
        const panel = host.frameLocator('iframe[title="omp"]');
        const box = panel.getByRole("textbox", { name: "Message" });
        await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await box.fill("file_ref_probe");
        await panel.getByRole("button", { name: "Send", exact: true }).click();
        const link = panel
          .getByRole("region", { name: "Transcript" })
          .getByRole("link", { name: "the check" });
        await expect(link).toBeVisible({ timeout: 60_000 });
        await link.click();
        await expect
          .poll(() => host.evaluate(() => (window as unknown as { reveals: string[] }).reveals))
          .toEqual(["file:src/check.ts:12"]);
        // The host showed it: the app's own file viewer stays closed.
        await expect(panel.getByRole("button", { name: "Chat", exact: true })).toHaveCount(0);
      } finally {
        await context.close();
        await stop(server);
      }
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "what the host says the last reply changed shows above the message box: Show edits lists it, Reveal asks the host to show it",
    async ({ realApp, browser }) => {
      const app = new URL((await realApp.open({ path: "/lite" })).url()).origin;
      const server = createServer((_request, response) => {
        response.writeHead(200, { "Content-Type": "text/html" });
        response.end(hostPage(app, realApp.token));
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(HOST_PORT, "127.0.0.1", resolve);
      });
      const context = await browser.newContext();
      try {
        const host = await context.newPage();
        await host.goto(`${HOST_APP}/doc`);
        const panel = host.frameLocator('iframe[title="omp"]');
        const box = panel.getByRole("textbox", { name: "Message" });
        await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await box.fill("hello");
        await panel.getByRole("button", { name: "Send", exact: true }).click();
        await expect(panel.getByText("pong")).toBeVisible({ timeout: 60_000 });
        const chat = await host.evaluate(
          () => (window as unknown as { ready: { chat: string }[] }).ready.at(-1)?.chat,
        );
        expect(chat).toBeTruthy();
        type Send = (chat: string, pages: unknown[]) => void;
        // Another chat's edits never show here.
        await host.evaluate(
          (pages) => (window as unknown as { sendEdits: Send }).sendEdits("another-chat", pages),
          [{ title: "Elsewhere", uri: "siyuan://blocks/20261105162647-aaaaaaa", blocks: [] }],
        );
        const card = panel.getByRole("region", { name: "What the last reply changed" });
        await host.evaluate(
          ({ chat, pages }) => (window as unknown as { sendEdits: Send }).sendEdits(chat, pages),
          {
            chat: chat as string,
            pages: [
              {
                title: "Plan",
                uri: "siyuan://blocks/20261105162647-ghq0f0w",
                blocks: [
                  {
                    id: "20261201010101-aaaaaaa",
                    status: "changed",
                    before: "The old goal",
                    after: "The new goal",
                    uri: "siyuan://blocks/20261201010101-aaaaaaa",
                  },
                  {
                    id: "20261201010101-bbbbbbb",
                    status: "added",
                    after: "A new step",
                    uri: "siyuan://blocks/20261201010101-bbbbbbb",
                  },
                ],
              },
            ],
          },
        );
        await expect(card).toContainText("The last reply changed 2 blocks in 1 page");
        await card.getByRole("button", { name: "Show edits" }).click();
        await expect(card).toContainText("Before: The old goal");
        await expect(card).toContainText("After: The new goal");
        await expect(card).toContainText("After: A new step");
        await card.getByRole("button", { name: "Reveal" }).first().click();
        await expect
          .poll(() => host.evaluate(() => (window as unknown as { reveals: string[] }).reveals))
          .toEqual(["siyuan://blocks/20261201010101-aaaaaaa"]);
        await card.getByRole("button", { name: "Close" }).click();
        await expect(card).toHaveCount(0);
      } finally {
        await context.close();
        await stop(server);
      }
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "the host hears which replies the panel's own messages began: one begun on another page of the app is not",
    async ({ realApp, browser }) => {
      const app = new URL((await realApp.open({ path: "/lite" })).url()).origin;
      const server = createServer((_request, response) => {
        response.writeHead(200, { "Content-Type": "text/html" });
        response.end(hostPage(app, realApp.token));
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(HOST_PORT, "127.0.0.1", resolve);
      });
      const context = await browser.newContext();
      try {
        const host = await context.newPage();
        await host.goto(`${HOST_APP}/doc`);
        const panel = host.frameLocator('iframe[title="omp"]');
        const box = panel.getByRole("textbox", { name: "Message" });
        await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        /** What the host heard, in order: each `turn` (whether a reply runs, and whether the panel's message began it) and each call of its tool. */
        type Heard = { readonly turn?: boolean; readonly sent?: boolean; readonly call?: string };
        const heard = () => host.evaluate(() => (window as unknown as { log: Heard[] }).log);

        // The panel's message begins the reply: the host hears it as the person's before the reply calls its tool, and
        // hears the reply end.
        await box.fill("call_tool page_title {}");
        await panel.getByRole("button", { name: "Send", exact: true }).click();
        await expect(panel.getByText("tool said: host title: Host page title")).toBeVisible({
          timeout: 60_000,
        });
        await expect.poll(async () => (await heard()).at(-1)).toEqual({ turn: false, sent: false });
        const mine = await heard();
        const call = mine.findIndex((each) => each.call === "page_title");
        expect(call).toBeGreaterThan(0);
        expect(
          mine
            .slice(0, call)
            .filter((each) => each.turn !== undefined)
            .at(-1),
        ).toEqual({ turn: true, sent: true });

        // The same chat on another page of the app, as on another device: its message begins a reply the host hears
        // run, never as one the panel's message began.
        const chat = await host.evaluate(
          () => (window as unknown as { ready: { chat: string }[] }).ready.at(-1)?.chat ?? "",
        );
        expect(chat).not.toBe("");
        const other = await realApp.open({
          path: "/lite",
          search: `?chat=${encodeURIComponent(chat)}`,
        });
        const otherBox = other.getByRole("textbox", { name: "Message" });
        await expect(otherBox).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await otherBox.fill("count_reply elsewhere");
        await other.getByRole("button", { name: "Send", exact: true }).click();
        await expect(panel.getByText(/count-\d+ elsewhere/)).toBeVisible({ timeout: 60_000 });
        await expect
          .poll(async () => (await heard()).slice(mine.length))
          .toEqual([
            { turn: true, sent: false },
            { turn: false, sent: false },
          ]);
      } finally {
        await context.close();
        await stop(server);
      }
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "after the panel's link drops and comes back, the chat has the host's tool again and its call reaches the host",
    async ({ realApp, browser }) => {
      const app = new URL((await realApp.open({ path: "/lite" })).url()).origin;
      const server = createServer((_request, response) => {
        response.writeHead(200, { "Content-Type": "text/html" });
        response.end(hostPage(app, realApp.token));
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(HOST_PORT, "127.0.0.1", resolve);
      });
      const context = await browser.newContext();
      // The panel's links to the app's server, held so the test can drop one as a laptop's sleep or a new network does.
      const links: { page: WebSocketRoute; server: WebSocketRoute }[] = [];
      await context.routeWebSocket(/\/ws(?:\?|$)/, (ws) => {
        links.push({ page: ws, server: ws.connectToServer() });
      });
      try {
        const host = await context.newPage();
        await host.goto(`${HOST_APP}/doc`);
        const panel = host.frameLocator('iframe[title="omp"]');
        const box = panel.getByRole("textbox", { name: "Message" });
        await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        const readies = () =>
          host.evaluate(() => (window as unknown as { ready: unknown[] }).ready.length);
        await expect.poll(readies).toBe(1);

        const before = links.length;
        for (const link of links) {
          await link.server.close();
          await link.page.close({ code: 4001, reason: "dropped" });
        }
        // The panel links again, and the chat takes the host's tool again, as the host hears.
        await expect.poll(() => links.length, { timeout: 60_000 }).toBeGreaterThan(before);
        await expect.poll(readies, { timeout: 30_000 }).toBe(2);

        await box.fill("call_tool page_title {}");
        await panel.getByRole("button", { name: "Send", exact: true }).click();
        await expect(panel.getByText("tool said: host title: Host page title")).toBeVisible({
          timeout: 60_000,
        });
        expect(
          await host.evaluate(() => (window as unknown as { calls: unknown[] }).calls.length),
        ).toBe(1);
      } finally {
        await context.close();
        await stop(server);
      }
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a panel loaded again on the chat it had gives that chat the host's tool once it is open, however slow its open",
    async ({ realApp, browser }) => {
      const app = new URL((await realApp.open({ path: "/lite" })).url()).origin;
      let chat: string | undefined;
      const server = createServer((_request, response) => {
        response.writeHead(200, { "Content-Type": "text/html" });
        response.end(hostPage(app, realApp.token, false, chat));
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(HOST_PORT, "127.0.0.1", resolve);
      });
      const context = await browser.newContext();
      try {
        const host = await context.newPage();
        await host.goto(`${HOST_APP}/doc`);
        const panel = host.frameLocator('iframe[title="omp"]');
        const box = panel.getByRole("textbox", { name: "Message" });
        await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        // A chat with a reply in it: the one the panel comes back to.
        await box.fill("hello");
        await panel.getByRole("button", { name: "Send", exact: true }).click();
        await expect(panel.getByText("pong", { exact: true })).toBeVisible({ timeout: 60_000 });
        const lastReady = () =>
          host.evaluate(
            () =>
              (window as unknown as { ready: { chat: string; tools: string[] }[] }).ready.at(-1) ??
              null,
          );
        chat = (await lastReady())?.chat;
        expect(chat).toBeDefined();
        const shown = chat ?? "";

        // The panel loads again on that chat, and its open answers late: the chat's id is known before the server holds
        // the chat open for this page, and a tool given then was refused.
        await context.routeWebSocket(/\/ws(?:\?|$)/, (ws) => {
          const toServer = ws.connectToServer();
          ws.onMessage((message) => {
            if (
              typeof message === "string" &&
              message.includes('"method":"open"') &&
              message.includes(shown)
            )
              setTimeout(() => toServer.send(message), 1_500);
            else toServer.send(message);
          });
          toServer.onMessage((message) => ws.send(message));
        });
        await host.reload();
        await expect(panel.getByText("pong", { exact: true })).toBeVisible({ timeout: 60_000 });
        await expect
          .poll(lastReady, { timeout: 30_000 })
          .toMatchObject({ chat: shown, tools: ["page_title"] });

        await box.fill("call_tool page_title {}");
        await panel.getByRole("button", { name: "Send", exact: true }).click();
        await expect(panel.getByText("tool said: host title: Host page title")).toBeVisible({
          timeout: 60_000,
        });
      } finally {
        await context.close();
        await stop(server);
      }
      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "in a frame that may open no window, as VS Code's, the arrow and Open in the desktop app ask the host to open them, and the panel stays",
    async ({ realApp, browser }) => {
      const app = new URL((await realApp.open({ path: "/lite" })).url()).origin;
      const server = createServer((_request, response) => {
        response.writeHead(200, { "Content-Type": "text/html" });
        response.end(hostPage(app, realApp.token, true));
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(HOST_PORT, "127.0.0.1", resolve);
      });
      const context = await browser.newContext();
      try {
        const host = await context.newPage();
        await host.goto(`${HOST_APP}/doc`);
        const panel = host.frameLocator('iframe[title="omp"]');
        const box = panel.getByRole("textbox", { name: "Message" });
        await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await expect(panel.getByText("Hello from the host")).toBeVisible({ timeout: 30_000 });
        const opens = (): Promise<string[]> =>
          host.evaluate(() => (window as unknown as { opens: string[] }).opens);

        // The arrow: the host opens the full app, whole (on the chat the panel shows, when it has one); no window opens
        // from the frame.
        const escaped = app.replaceAll(/[.*+?^${}()|[\]\\/]/g, "\\$&");
        await panel.getByRole("link", { name: "Open in the full app" }).click();
        await expect.poll(async () => (await opens()).length).toBe(1);
        expect((await opens())[0]).toMatch(new RegExp(`^${escaped}/(#chat=[0-9a-f-]+)?$`));
        expect(context.pages()).toHaveLength(1);

        // Open in the desktop app, from the arrow's menu: the host opens the desktop app's link, and the panel still
        // shows the chat (a frame that followed the link itself was left blank).
        await panel.getByRole("button", { name: "Where the full app opens" }).click();
        await panel.getByRole("menuitem", { name: "Open in the desktop app" }).click();
        await expect.poll(async () => (await opens()).length).toBe(2);
        expect((await opens())[1]).toMatch(
          new RegExp(`^omp-app://(open|chat/[0-9a-f-]+)\\?server=${encodeURIComponent(app)}$`),
        );
        await expect(box).toBeVisible();
        await expect(panel.getByRole("link", { name: "Open in the desktop app" })).toBeVisible();
        expect(context.pages()).toHaveLength(1);
      } finally {
        await context.close();
        await stop(server);
      }
      expect(realApp.problems).toEqual([]);
    },
  );
});

realTest.describe("a host's panel whose new chats run on pi", () => {
  realTest.setTimeout(240_000);
  realTest.use({ pi: true, serverEnv: { OMP_APP_FRAME_ANCESTORS: HOST_APP } });

  realTest(
    "begins one there, as the setting says, and the host's tool is that chat's",
    async ({ realApp, browser }) => {
      const page = await realApp.open({ path: "/" });
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      const setting = page.getByRole("combobox", { name: "New chats run on" });
      await setting.click();
      await page.getByRole("option", { name: "pi", exact: true }).click();
      await expect(setting).toContainText("pi");
      const server = createServer((_request, response) => {
        response.writeHead(200, { "Content-Type": "text/html" });
        response.end(hostPage(realApp.origin, realApp.token));
      });
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(HOST_PORT, "127.0.0.1", resolve);
      });
      const context = await browser.newContext();
      try {
        const host = await context.newPage();
        await host.goto(`${HOST_APP}/doc`);
        const panel = host.frameLocator('iframe[title="omp"]');
        const box = panel.getByRole("textbox", { name: "Message" });
        await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
        await expect(panel.getByRole("button", { name: "Model: Made up" })).toBeVisible();
        await box.fill("call_tool page_title {}");
        await box.press("Enter");
        await expect(panel.getByText("tool said: host title: Host page title")).toBeVisible({
          timeout: 60_000,
        });
      } finally {
        await context.close();
        await stop(server);
      }
      expect(realApp.problems).toEqual([]);
    },
  );
});
