import type { Page } from "@playwright/test";
import { codeToType, expect, type RealApp, realTest, startNewChat } from "./real-omp";

/**
 * The new UI (`apps/ui`, under `/v2/`) on real omp, when the app's server is slow: a chat left a moment ago comes back
 * as the page kept it open, a chat opened before a reload shows at once from what this browser kept, a chat the pointer
 * rests on is read ahead, and a new chat takes a message before it is ready.
 */
realTest.describe("new UI reopening and typing ahead", () => {
  realTest.setTimeout(240_000);
  realTest.use({ seedSessions: 3 });

  /** Holds the page's calls that match `slow` for `ms` before they reach the server; records every call sent. */
  async function slowServer(page: Page, ms: number) {
    const state = { slow: null as RegExp | null, sent: [] as string[] };
    await page.routeWebSocket(/\/ws/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((message) => {
        const text = String(message);
        state.sent.push(text);
        if (state.slow?.test(text) === true) setTimeout(() => server.send(message), ms);
        else server.send(message);
      });
      server.onMessage((message) => ws.send(message));
    });
    return state;
  }
  type SlowServer = Awaited<ReturnType<typeof slowServer>>;
  const fileReads = (server: SlowServer, sessionFile?: string) =>
    server.sent.filter(
      (frame) =>
        frame.includes('"method":"readEntryWindow"') &&
        (sessionFile === undefined || frame.includes(JSON.stringify(sessionFile))),
    ).length;
  /** The file of the first chat whose file the page read. */
  const firstRead = (server: SlowServer): string =>
    /"sessionFile":("[^"]+")/.exec(
      server.sent.find((frame) => frame.includes('"method":"readEntryWindow"')) ?? "",
    )?.[1] ?? "";

  const chats = (page: Page) => page.getByRole("navigation", { name: "Chats" });
  const transcript = (page: Page) => page.getByRole("region", { name: "Transcript" });

  /** A paired device's page: it comes back by itself once the server has started again, with the chats' omp gone. */
  async function pairedPage(realApp: RealApp, path: string): Promise<Page> {
    const owner = await realApp.open({ path: "/" });
    const code = (await codeToType(owner)).replace("-", "");
    // While the server is away, what the page asks of it is refused; the harness fails the test on anything else.
    realApp.allowProblem(/WebSocket|ERR_CONNECTION_REFUSED/i);
    return realApp.open({ path, hash: `#pair=${code}` });
  }

  realTest(
    "a chat opened from the list stands there at once, message box and all, and asks for no model before it knows its own",
    async ({ realApp }) => {
      let server: SlowServer | undefined;
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (opened) => {
          server = await slowServer(opened, 1_000);
        },
      });
      const box = page.getByRole("textbox", { name: "Message" });
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 60_000 });
      if (server !== undefined) server.slow = /"method":"get_state"/;
      // What stood on the page after any of its changes: a picture of it may be drawn after each.
      await page.evaluate(() => {
        const seen: string[] = [];
        Object.assign(window, { seenWrong: seen });
        new MutationObserver(() => {
          for (const pane of document.querySelectorAll<HTMLElement>("[data-chat-pane]")) {
            if (pane.offsetParent === null) continue;
            if (pane.querySelector("textarea") === null) seen.push("no message box");
            if (pane.textContent?.includes("Select a model") === true) seen.push("no model");
          }
        }).observe(document.body, { subtree: true, childList: true, characterData: true });
      });
      for (const name of ["Seeded chat 1", "Seeded chat 2", "Seeded chat 1"]) {
        await chats(page).getByRole("button", { name }).click();
        await expect(transcript(page)).toContainText(name);
        await expect(box).toHaveAttribute("data-live", "true", { timeout: 60_000 });
      }
      await expect(page.getByRole("button", { name: /^Model: Fake/ })).toBeVisible();
      expect(
        await page.evaluate(() => (window as unknown as { seenWrong: string[] }).seenWrong),
      ).toEqual([]);
    },
  );

  realTest(
    "what is typed as the server comes back stays in the box, the caret with it, and the messages above it",
    async ({ realApp }) => {
      const page = await pairedPage(realApp, "/");
      const box = page.getByRole("textbox", { name: "Message" });
      await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 60_000 });
      await box.fill("in the middle ");
      await expect(transcript(page)).toContainText("Seeded chat 1");
      await page.evaluate(() => {
        const seen: string[] = [];
        Object.assign(window, { seenEmpty: seen });
        new MutationObserver(() => {
          for (const pane of document.querySelectorAll<HTMLElement>("[data-chat-pane]"))
            if (pane.checkVisibility() && !pane.innerText.includes("Seeded chat 1"))
              seen.push(pane.innerText);
        }).observe(document.body, { subtree: true, childList: true, characterData: true });
      });
      let restarted = false;
      const restart = realApp.restartServer().then(() => {
        restarted = true;
      });
      // A letter every 40 ms, until the chat has been live again for two seconds: its fresh open comes in between.
      let typed = "in the middle ";
      let liveSince = Number.POSITIVE_INFINITY;
      for (let at = 0; Date.now() - liveSince < 2_000; at++) {
        expect(at).toBeLessThan(2_000);
        const letter = "abcdefghij"[at % 10] ?? "";
        await page.keyboard.type(letter);
        typed += letter;
        await page.waitForTimeout(40);
        const live = restarted && (await box.getAttribute("data-live")) === "true";
        if (!live) liveSince = Number.POSITIVE_INFINITY;
        else if (liveSince === Number.POSITIVE_INFINITY) liveSince = Date.now();
      }
      await restart;
      await expect(box).toHaveValue(typed);
      await expect(box).toBeFocused();
      // Its messages stood there all the while, too.
      expect(
        await page.evaluate(() => (window as unknown as { seenEmpty: string[] }).seenEmpty),
      ).toEqual([]);
    },
  );

  realTest(
    "a chat begun in the lite view is there with its messages once the server is back",
    async ({ realApp }) => {
      const page = await pairedPage(realApp, "/lite");
      const box = page.getByRole("textbox", { name: "Message" });
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box.fill("hello");
      await box.press("Enter");
      await expect(transcript(page).getByText("pong", { exact: true })).toBeVisible({
        timeout: 60_000,
      });
      // The page asks the new server for its chat, over a link of its own.
      let opens = 0;
      page.on("websocket", (link) =>
        link.on("framesent", ({ payload }) => {
          const frame = String(payload);
          if (frame.includes("A0.chatSession") && frame.includes('"method":"open"')) opens += 1;
        }),
      );
      await realApp.restartServer();
      await expect.poll(() => opens, { timeout: 60_000 }).toBeGreaterThan(0);
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 60_000 });
      await box.fill("hello again");
      await box.press("Enter");
      await expect(transcript(page).getByText("pong", { exact: true })).toHaveCount(2, {
        timeout: 60_000,
      });
      await expect(transcript(page).getByText("hello", { exact: true })).toBeVisible();
    },
  );

  realTest(
    "a chat left a moment ago comes back as it was at once, while the server is slow, without reading its file again",
    async ({ realApp }) => {
      let server!: SlowServer;
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (target: Page) => {
          server = await slowServer(target, 5_000);
        },
      });
      const box = page.getByRole("textbox", { name: "Message" });
      await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
      await expect(transcript(page).getByText("Seeded chat 1")).toBeVisible({ timeout: 60_000 });
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 60_000 });
      await chats(page).getByRole("button", { name: "Seeded chat 2" }).click();
      await expect(transcript(page).getByText("Seeded chat 2")).toBeVisible({ timeout: 60_000 });

      // From now on, opening a chat and reading its file each take the server five seconds.
      server.slow = /"method":"(open|readEntryWindow)"/;
      // Chat 1's file, read when it opened first. Another chat's row the pointer comes to rest on as the list moves
      // may be read ahead; chat 1's own file must not be read again.
      const chatOne = JSON.parse(firstRead(server)) as string;
      const readsBefore = fileReads(server, chatOne);
      expect(readsBefore).toBe(1);
      await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
      await expect(transcript(page).getByText("Seeded chat 1")).toBeVisible({ timeout: 1_500 });
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 1_500 });
      // The page kept it open: its file is not read again to show it.
      await page.waitForTimeout(500);
      expect(fileReads(server, chatOne)).toBe(readsBefore);

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "after a reload, a chat opened before shows at once while the server is slow to read its file; resting on a chat reads it ahead",
    async ({ realApp }) => {
      let server!: SlowServer;
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (target: Page) => {
          server = await slowServer(target, 5_000);
        },
      });
      await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
      await expect(transcript(page).getByText("Seeded chat 1")).toBeVisible({ timeout: 60_000 });
      await chats(page).getByRole("button", { name: "Seeded chat 2" }).click();
      await expect(transcript(page).getByText("Seeded chat 2")).toBeVisible({ timeout: 60_000 });
      // A reload ends the chats the page kept open; what this browser kept of each chat stays.
      await page.reload();
      await expect(transcript(page).getByText("Seeded chat 2")).toBeVisible({ timeout: 60_000 });

      // From now on, reading a chat's file takes the server five seconds.
      server.slow = /"method":"readEntryWindow"/;
      const readsBefore = fileReads(server);
      await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
      await expect(transcript(page).getByText("Seeded chat 1")).toBeVisible({ timeout: 1_500 });
      // The file was asked for (and is held back), so what shows came from this browser.
      expect(fileReads(server)).toBeGreaterThan(readsBefore);

      // Resting the pointer on a chat not touched yet asks for its file before any click.
      const beforeRest = fileReads(server);
      await chats(page).getByRole("button", { name: "Seeded chat 3" }).hover();
      await expect.poll(() => fileReads(server)).toBeGreaterThan(beforeRest);

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "messages sent into a new chat before it is ready show at once, leave the box free, and go in order once it is",
    async ({ realApp }) => {
      let server!: SlowServer;
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (target: Page) => {
          server = await slowServer(target, 4_000);
        },
      });
      // Opening a chat on omp takes the server four seconds.
      const opening = /"port":"A0\.chatSession","method":"open"/;
      server.slow = opening;
      await startNewChat(page);
      const box = page.getByRole("textbox", { name: "Message" });
      await expect.poll(() => server.sent.some((frame) => opening.test(frame))).toBe(true);
      const words = await box.getAttribute("placeholder");
      await box.fill("hello");
      await box.press("Enter");
      await expect(box).toHaveValue("", { timeout: 1_000 });
      await expect(transcript(page).getByText("hello", { exact: true })).toBeVisible({
        timeout: 1_000,
      });
      // The box is free, and what is sent after it follows it.
      await box.fill("count_reply after");
      await box.press("Enter");
      await expect(box).toHaveValue("", { timeout: 1_000 });
      await expect(
        page.getByRole("list", { name: "Queued messages" }).getByText("count_reply after"),
      ).toBeVisible({ timeout: 1_000 });
      await expect(box).toHaveAttribute("data-live", "false");

      // omp takes the second into the turn the first one starts, or right after it.
      await expect(transcript(page).getByText(/count-\d+ after/)).toBeVisible({ timeout: 60_000 });
      await expect(page.getByRole("list", { name: "Queued messages" })).toHaveCount(0);
      const said = transcript(page).getByText(/^(hello|count_reply after)$/);
      await expect(said).toHaveText(["hello", "count_reply after"]);
      // The box said the same all along.
      await expect(box).toHaveAttribute("placeholder", words ?? "");

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "the chat list and the model menu show what they showed last at once while the server is slow, also after a reload",
    async ({ realApp }) => {
      let server!: SlowServer;
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (target: Page) => {
          server = await slowServer(target, 5_000);
        },
      });
      const box = page.getByRole("textbox", { name: "Message" });
      // Its provider's row: the model may be listed under Recent too. The menu builds its first rows when it opens,
      // and a search finds this one in the list it has.
      const fakeModel = page
        .getByRole("group", { name: "fake" })
        .getByRole("option", { name: /Fake Model/ });
      const findModel = page.getByPlaceholder("Search models");
      await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 60_000 });
      await page.getByRole("button", { name: /^Model: / }).click();
      await findModel.fill("fake model");
      await expect(fakeModel).toBeVisible({ timeout: 30_000 });
      await page.keyboard.press("Escape");

      // From now on, listing the chats and the model menu's models each take the server five seconds.
      server.slow = /"method":"listSessions"|get_model_menu/;
      await page.reload();
      await expect(chats(page).getByRole("button", { name: "Seeded chat 2" })).toBeVisible({
        timeout: 1_500,
      });
      await chats(page).getByRole("button", { name: "Seeded chat 2" }).click();
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 60_000 });
      await page.getByRole("button", { name: /^Model: / }).click();
      await findModel.fill("fake model");
      await expect(fakeModel).toBeVisible({ timeout: 1_500 });
      await page.keyboard.press("Escape");

      expect(realApp.problems).toEqual([]);
    },
  );

  /** A chat with a finished turn for each word, started on a page of its own; its row's name is its first message. */
  async function chatWithTurns(
    realApp: { open: (options: { path: string }) => Promise<Page> },
    words: string[],
  ) {
    const page = await realApp.open({ path: "/" });
    await startNewChat(page);
    const box = page.getByRole("textbox", { name: "Message" });
    await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
    for (const word of words) {
      await box.fill(`count_reply ${word}`);
      await box.press("Enter");
      await expect(transcript(page).getByText(new RegExp(`count-\\d+ ${word}`))).toBeVisible({
        timeout: 60_000,
      });
    }
    return { page, box };
  }

  realTest(
    "a chat with finished turns, opened on another page, reads its file once, not again for each turn the server replays (#2768)",
    async ({ realApp }) => {
      await chatWithTurns(realApp, ["one", "two", "three"]);
      let server!: SlowServer;
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (target: Page) => {
          server = await slowServer(target, 0);
        },
      });
      await chats(page)
        .getByRole("button", { name: /count_reply one/ })
        .first()
        .click();
      await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute(
        "data-live",
        "true",
        {
          timeout: 60_000,
        },
      );
      await expect(transcript(page).getByText(/count-\d+ three/)).toBeVisible();
      await expect(page.getByRole("button", { name: "Edit this message" })).toHaveCount(3);
      // What the replay would have asked for has gone out by now.
      await page.waitForTimeout(1_500);
      expect(fileReads(server)).toBe(1);

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a turn that ends while a page subscribes to the chat shows there, read back from the file so it can be edited (#2768)",
    async ({ realApp }) => {
      const first = await chatWithTurns(realApp, ["early"]);
      let server!: SlowServer;
      const page = await realApp.open({
        path: "/",
        beforeLoad: async (target: Page) => {
          server = await slowServer(target, 15_000);
        },
      });
      // The page's subscription to the chat's events is held while a turn runs and ends on the first page: the page read
      // the file's window before it, so the turn comes only in the server's replay.
      server.slow = /^(?=.*"type":"subscribe")(?=.*A0\.chatSession\/event\/)/;
      await chats(page)
        .getByRole("button", { name: /count_reply early/ })
        .first()
        .click();
      await expect
        .poll(() => server.sent.some((frame) => server.slow?.test(frame) === true), {
          timeout: 30_000,
        })
        .toBe(true);
      // Read later, the file would have the turn already.
      await expect(transcript(page).getByText(/count-\d+ early/)).toBeVisible({ timeout: 30_000 });
      await first.box.fill("count_reply late");
      await first.box.press("Enter");
      await expect(transcript(first.page).getByText(/count-\d+ late/)).toBeVisible({
        timeout: 60_000,
      });

      await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute(
        "data-live",
        "true",
        {
          timeout: 60_000,
        },
      );
      await expect(transcript(page).getByText(/count-\d+ late/)).toBeVisible();
      await expect(page.getByRole("button", { name: "Edit this message" })).toHaveCount(2, {
        timeout: 30_000,
      });
      expect(fileReads(server)).toBe(2);

      expect(realApp.problems).toEqual([]);
    },
  );

  realTest(
    "a chat's state is asked with its subscription, not after the subscription's answer, so a slow link waits one round trip less (#2768)",
    async ({ realApp }) => {
      const sent: { at: number; text: string }[] = [];
      const received: { at: number; text: string }[] = [];
      const page = await realApp.open({
        path: "/",
        beforeLoad: (target: Page) =>
          target.routeWebSocket(/\/ws/, (ws) => {
            const server = ws.connectToServer();
            ws.onMessage((message) => {
              sent.push({ at: Date.now(), text: String(message) });
              server.send(message);
            });
            // Every answer reaches the page 400 ms late, as on a phone's slow link.
            server.onMessage((message) =>
              setTimeout(() => {
                received.push({ at: Date.now(), text: String(message) });
                ws.send(message);
              }, 400),
            );
          }),
      });
      await chats(page).getByRole("button", { name: "Seeded chat 1" }).click();
      await expect(page.getByRole("textbox", { name: "Message" })).toHaveAttribute(
        "data-live",
        "true",
        { timeout: 60_000 },
      );

      type Frame = {
        type?: string;
        id?: unknown;
        stream?: string;
        args?: { method?: string; threadId?: string };
      };
      const parse = (text: string): Frame => {
        try {
          return JSON.parse(text) as Frame;
        } catch {
          return {};
        }
      };
      const out = sent.map(({ at, text }) => ({ at, frame: parse(text) }));
      // Each chat opened: its first state read, and its subscription's answer.
      const opens = [
        ...new Set(
          out.flatMap(({ frame }) =>
            frame.type === "call" && frame.args?.method === "get_state" && frame.args.threadId
              ? [frame.args.threadId]
              : [],
          ),
        ),
      ].map((threadId) => {
        const state = out.find(
          ({ frame }) => frame.args?.method === "get_state" && frame.args.threadId === threadId,
        );
        const subscribe = out.find(
          ({ frame }) =>
            frame.type === "subscribe" && frame.stream === `A0.chatSession/event/${threadId}`,
        );
        const answer = received.find(({ text }) => parse(text).id === subscribe?.frame.id);
        return { asked: state?.at, answered: answer?.at };
      });
      expect(opens.length).toBeGreaterThan(0);
      for (const { asked, answered } of opens) {
        expect(answered).toBeDefined();
        expect(asked ?? Number.POSITIVE_INFINITY).toBeLessThan(answered ?? 0);
      }
      expect(realApp.problems).toEqual([]);
    },
  );
});
