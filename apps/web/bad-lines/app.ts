import type { Locator, Page } from "@playwright/test";
import {
  BadLine,
  LINES,
  type LineName,
  type Weather,
} from "../../../packages/server/test/bad-line/bad-line";
import { expect, type RealApp, startNewChat } from "../e2e/real-omp";

/** Where the browser finds `localhost` (`bad-lines.config.ts`): the line, on the server's own port. */
export const LINE_HOST = "127.0.0.2";

/** No line at all: what is made ready before the measuring goes at full speed. */
export const CLEAR: Weather = { delayMs: 0, bytesPerSecond: 1e9 };

/** The thread, the long chat and the files every measured page finds. */
export const THREAD = "A thread to read";
export const LONG_TURN = 120;
export const FILES = {
  "README.md": "# Read me\n\nWords to read.\n",
  "src/main.ts": "export {};\n",
};

export interface App {
  /** The page measured: all it asks and hears goes over the line. */
  readonly page: Page;
  readonly line: BadLine;
  readonly name: LineName;
  /** The same app beside the server: what really arrived there. */
  readonly near: Page;
  /** What the page heard since the last look, the largest kinds first, for a step that took too long. */
  readonly heard: () => string;
}

export const messageBox = (page: Page): Locator =>
  page.getByRole("textbox", { name: "Message", exact: true });
export const chats = (page: Page): Locator => page.getByRole("navigation", { name: "Chats" });
/** A chat's row in the list, whatever it says about the chat after its name. */
export const chatRow = (page: Page, name: string): Locator =>
  chats(page).getByRole("button", { name: new RegExp(`^${name}(, |$)`) });
export const rail = (page: Page, panel: string): Locator =>
  page
    .getByRole("navigation", { name: "Side panel" })
    .getByRole("button", { name: new RegExp(`^${panel}(,|$)`) });
export const panel = (page: Page, name: string): Locator =>
  page
    .getByRole("complementary", { name: "Side panel" })
    .getByRole("tabpanel", { name, exact: true });
/** The chat in front is connected: what happens in it comes in. */
export const isLive = async (page: Page): Promise<boolean> =>
  (await messageBox(page).last().getAttribute("data-live")) === "true";
export const workbenchBox = (page: Page): Locator =>
  panel(page, "Workbench").getByRole("textbox", { name: "Message the Workbench" });
export const thread = (page: Page, title: string): Locator =>
  panel(page, "Workbench").getByRole("region", { name: `Thread: ${title}`, exact: true });

/** A new chat whose first message is `text`, answered. */
export async function newChat(page: Page, text: string): Promise<void> {
  await startNewChat(page);
  const box = messageBox(page).last();
  await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
  await box.fill(text);
  await box.press("Enter");
  await expect(page.getByText("pong", { exact: true }).last()).toBeVisible({ timeout: 90_000 });
}

/**
 * Keeps the open chat pouring out text, as a build or a long reply does: ten lines a second. A run ends after five
 * minutes, so the next one starts as it does. Returns what stops it.
 */
function pourOut(page: Page): () => void {
  let over = false;
  const stop = page.getByRole("button", { name: "Stop the command" });
  const run = async (): Promise<void> => {
    while (!over) {
      await messageBox(page).fill(
        '!for i in $(seq 1 2800); do echo "line $i $(head -c 90 /dev/urandom | base64 -w0)"; sleep 0.1; done',
      );
      await messageBox(page).press("Enter");
      await stop.first().waitFor({ timeout: 60_000 });
      await stop.first().waitFor({ state: "hidden", timeout: 330_000 });
    }
  };
  // The page closing under it ends it as well.
  run().catch(() => undefined);
  return () => {
    over = true;
  };
}

/** Keeps what the page's link brings: each call's answer by its call, each event by its kind, with its size as text. */
function listen(page: Page): () => string {
  const calls = new Map<string, string>();
  let kinds = new Map<string, { times: number; kilobytes: number }>();
  const read = (payload: string | Buffer): Record<string, unknown> | null => {
    try {
      return JSON.parse(String(payload)) as Record<string, unknown>;
    } catch {
      return null;
    }
  };
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      const frame = read(payload);
      if (frame?.type !== "call") return;
      const args = frame.args as { method?: string } | undefined;
      calls.set(
        String(frame.id),
        [frame.port, frame.method, args?.method].filter(Boolean).join("."),
      );
    });
    socket.on("framereceived", ({ payload }) => {
      const frame = read(payload);
      const event = (frame?.payload as { event?: { type?: string } } | undefined)?.event?.type;
      const what =
        frame?.type === "result"
          ? calls.get(String(frame.id))
          : (event ?? frame?.stream ?? frame?.type);
      const kind = kinds.get(String(what)) ?? { times: 0, kilobytes: 0 };
      kinds.set(String(what), {
        times: kind.times + 1,
        kilobytes: kind.kilobytes + String(payload).length / 1024,
      });
    });
  });
  return () => {
    const said = [...kinds]
      .sort(([, one], [, two]) => two.kilobytes - one.kilobytes)
      .slice(0, 6)
      .map(([what, { times, kilobytes }]) => `${what} ×${times} ${Math.round(kilobytes)} KB`);
    kinds = new Map();
    return said.join(", ");
  };
}

/**
 * An app over the line `name`, as the owner's looks at its worst: another chat it keeps open pours out text the whole
 * time. What is there already (a chat with a thread, a long one, files) was made beside the server, so each feature is
 * measured from its first use on.
 */
export async function overLine(realApp: RealApp, name: LineName): Promise<App> {
  // What breaks on the way says so in the browser's console.
  realApp.allowProblem(/^console error: (?:WebSocket connection|Failed to load resource)/);
  const near = await realApp.open({ path: "/" });
  const port = Number(new URL(near.url()).port);
  const line = await BadLine.start({
    listen: { host: LINE_HOST, port },
    to: { host: "127.0.0.1", port },
    weather: CLEAR,
    // The same packets are lost in every run, so two versions compare; another number is another evening.
    seed: Number(process.env.BAD_LINES_SEED ?? 1),
  });
  await newChat(near, "hello");
  await rail(near, "Workbench").click();
  await workbenchBox(near).fill(THREAD);
  await workbenchBox(near).press("Enter");
  await expect(thread(near, THREAD)).toBeVisible({ timeout: 30_000 });
  await thread(near, THREAD).getByRole("button", { name: "Threads", exact: true }).click();

  let heard: () => string = () => "";
  const page = await realApp.open({
    path: "/",
    host: "localhost",
    beforeLoad: async (opened) => {
      heard = listen(opened);
    },
  });
  // The page has been here before: its other screens' files, which it brings once nothing else goes on, are in the
  // browser. Beside a chat that never rests they came half a minute later, in the middle of what is measured.
  await page.waitForFunction(
    () =>
      ["SettingsPage", "DashboardPage"].every((screen) =>
        performance.getEntriesByType("resource").some(({ name }) => name.includes(screen)),
      ),
    undefined,
    { timeout: 60_000 },
  );
  // And its worker holds the build whole, as from ten seconds after the first load ever on: a reload before that asks the
  // server for the page.
  await expect.poll(() => page.evaluate(keptWhole), { timeout: 60_000 }).toBe(true);

  const busy = await realApp.open({ path: "/" });
  await newChat(busy, "busy");
  pourOut(busy);
  await chatRow(page, "busy").click();
  await expect(page.getByRole("figure", { name: /^Shell run: for i in/ })).toBeVisible({
    timeout: 60_000,
  });
  // In its place the chat everything is done in; the page keeps the busy one open, and goes on hearing it.
  await chatRow(page, "hello").click();
  await expect(chatRow(page, "hello")).toHaveAttribute("aria-current", "true");
  await expect(messageBox(page)).toHaveAttribute("data-live", "true", { timeout: 60_000 });
  await page.waitForTimeout(2_000);
  line.become(LINES[name]);
  return { page, line, name, near, heard };
}

/** In the page: whether its worker keeps the page and every file it names (`public/sw.js`). */
async function keptWhole(): Promise<boolean> {
  const page = await (await caches.open("omp-app-pages-v1")).match(new URL("/", location.origin));
  const names = (await page?.text())?.match(/\/assets\/[\w.-]+\.(?:js|css)/g) ?? [];
  const files = await caches.open("omp-app-files-v1");
  const kept = await Promise.all(names.map((name) => files.match(new URL(name, location.origin))));
  return names.length > 0 && kept.every((file) => file !== undefined);
}

/** What a part of the page says while its content is on its way: a line of its own that ends with "…". */
const WAITING =
  /^(Loading|Reading|Looking|Listing|Connecting|Counting|Checking|Opening|Fetching|Starting)\b.*…$/;

/** What a part of the page shows; null while it is not there, or while anything in it says that it waits. */
export function shown(part: Locator): Promise<string | null> {
  return part.evaluateAll((elements, waiting) => {
    const says = new RegExp(waiting);
    const element = elements.find((each) => each.checkVisibility());
    if (element === undefined) return null;
    const texts: string[] = [];
    const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const text = walk.currentNode.textContent?.trim() ?? "";
      const holder = walk.currentNode.parentElement;
      if (text === "" || holder?.checkVisibility() !== true) continue;
      // A button that says it is at work ("Looking…") holds nobody up.
      if (says.test(text) && holder.closest("button") === null) return null;
      texts.push(text);
    }
    return texts.join("\n");
  }, WAITING.source);
}

/** Whether a part of the page shows its content: `words` are in it, and nothing in it says that it waits. */
export async function stands(part: Locator, words: RegExp): Promise<boolean> {
  const text = await shown(part);
  return text !== null && words.test(text);
}

export const there = (part: Locator): Promise<boolean> => part.first().isVisible();

export interface Took {
  /** From the click until the app showed that it took it, and until the content stood there; null: not while waited. */
  readonly reacts: number | null;
  readonly content: number | null;
  /** What came over the line meanwhile, the busy chat's text too. */
  readonly kilobytes: number;
}

/** A step that shows nothing for this long is pictured as it stands then. */
const LATE_MS = 1_500;

/**
 * Does something and times it, waiting for its content for at most `most` ms. `late` is called once when it has shown
 * nothing for a while: what stands on the page then says why.
 */
export async function timed(
  line: BadLine,
  act: () => Promise<void>,
  reacts: () => Promise<boolean>,
  done: () => Promise<boolean>,
  most: number,
  late?: () => Promise<void>,
): Promise<Took> {
  const started = Date.now();
  const before = line.bytes.down;
  const brought = () => Math.round((line.bytes.down - before) / 1024);
  let reacted: number | null = null;
  // Beside the act itself: a click on what cannot be pressed yet waits in it.
  let pictured: Promise<void> | undefined;
  const timer = setTimeout(() => {
    pictured = late?.().catch(() => undefined);
  }, LATE_MS);
  try {
    await act();
  } catch (error) {
    clearTimeout(timer);
    await pictured;
    throw error;
  }
  for (;;) {
    if (reacted === null && (await reacts())) {
      reacted = Date.now() - started;
      clearTimeout(timer);
    }
    if (reacted !== null && (await done()))
      return { reacts: reacted, content: Date.now() - started, kilobytes: brought() };
    if (Date.now() - started > most)
      return { reacts: reacted, content: null, kilobytes: brought() };
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
}
