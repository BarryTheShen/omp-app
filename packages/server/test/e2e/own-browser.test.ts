/**
 * Chats in the person's own browser, with everything real but the person: two chats of omp, omp's extension in a Chrome of
 * its own with omp's native host, and between them a carrier as the desktop app is, and the app's relay, door and rules.
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ThreadId } from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import type { ApproveAnswer } from "@omp-app/contracts/chat-host";
import { BROWSER_DOOR_ENV } from "@omp-app/contracts/chat-host/args";
import { AppLine } from "../../src/browser/app-line";
import { personsPage, until } from "../../src/browser/bar-rig";
import { TabBars } from "../../src/browser/bars";
import type { CdpConnection } from "../../src/browser/cdp";
import { BrowserDoor } from "../../src/browser/door";
import { type CarriedLink, EdgeRelay } from "../../src/browser/edge-relay";
import { OwnTabs } from "../../src/browser/own-tabs";
import { ChatsInBrowser } from "../../src/browser/uses";
import { UsesBook } from "../../src/browser/uses-book";
import { Browser } from "../../src/chat-program/browser/browser";
import { browserTools } from "../../src/chat-program/browser/tools";
import { type PersonsBrowser, personsChrome, startPersonsBrowser } from "./persons-browser";
import { type Chat, chatHostChats, PROGRAMS, realTest } from "./sdk-chat-host-harness";

/** How long a call waits at the door here. */
const HOLD_MS = 5_000;

const chrome = personsChrome();
const chats = chatHostChats();
const asked: { chat: ThreadId; answer: (said: ApproveAnswer) => void }[] = [];
const notices: string[] = [];
let folder: string;
let browser: PersonsBrowser;
let door: BrowserDoor;
let uses: ChatsInBrowser;
let relay: EdgeRelay;
let line: AppLine;
let bars: TabBars;
/** The person at their browser. */
let person: CdpConnection;
/** The chats count as at work. */
let working = false;
/** The carrier's sockets of the extension now; none gets in while the line is cut. */
const lines = new Set<Bun.ServerWebSocket<{ link: CarriedLink | null }>>();
let cut = false;

/** The carrier on the browser's computer: it brings the extension's connection to the app's relay. */
const carrier = Bun.serve<{ link: CarriedLink | null }>({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request, server) =>
    !cut && server.upgrade(request, { data: { link: null } })
      ? undefined
      : new Response("The line is cut", { status: 503 }),
  websocket: {
    maxPayloadLength: 256 * 1024 * 1024,
    open: (socket) => {
      const link = relay.carry(
        {
          send: (data) => void socket.send(data),
          close: (code, reason) => socket.close(code, reason),
        },
        { kind: "extension", device: null },
      );
      if (typeof link === "string") throw new Error(link);
      socket.data.link = link;
      lines.add(socket);
    },
    message: (socket, data) => socket.data.link?.receive(data),
    close: (socket) => {
      lines.delete(socket);
      socket.data.link?.close();
    },
  },
});

/** Cuts the line to the browser, which stays open itself. */
function cutLine(): void {
  cut = true;
  for (const socket of lines) socket.close();
}

async function linked(): Promise<void> {
  for (let tries = 0; !(await relay.refresh()).connected; tries += 1) {
    if (tries > 150) throw new Error("the extension never linked to the relay");
    await Bun.sleep(200);
  }
}

const site = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request) =>
    new Response(
      `<!doctype html><title>${new URL(request.url).pathname}</title><label>Name <input></label>`,
      { headers: { "content-type": "text/html" } },
    ),
});

beforeAll(async () => {
  if (Bun.env.OMP_APP_REAL_OMP !== "1" || chrome === null) return;
  folder = await mkdtemp(join(tmpdir(), "omp-app-own-browser-"));
  door = new BrowserDoor({ holdMs: HOLD_MS });
  const port = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const relayPort = port.port as number;
  await port.stop(true);
  line = new AppLine(() => relay.side());
  bars = new TabBars({
    line,
    secret: "e2e",
    pressed: (chat, press) => uses[press](chat),
    used: (tab) => uses.usedByPerson(tab),
    navigated: (tab) => uses.navigated(tab),
    opened: (chat, url) => uses.opensPage(chat, url),
    said: () => uses.listed(),
    changed: () => door.changed(),
  });
  uses = new ChatsInBrowser({
    book: await UsesBook.open(folder),
    bars,
    tabs: new OwnTabs(line),
    where: () => relay.who()?.name ?? null,
    awake: () => null,
    busy: () => working,
    doing: () => null,
    titleOf: async (chat) => `Chat ${chat}`,
    ask: (chat) => {
      const { promise, resolve: answer } = Promise.withResolvers<ApproveAnswer | null>();
      asked.push({ chat, answer });
      return { answer: promise, withdraw: () => undefined };
    },
    tell: (_chat, text) => void notices.push(text),
    changed: () => door.changed(),
    unlink: (chats, why) => door.end(chats, why),
  });
  relay = new EdgeRelay({
    port: relayPort,
    door,
    uses,
    cut: () => line.close(),
    // omp's discovery in memory: the real one writes under the user's `~/.omp`.
    discovery: { publish: async () => async () => undefined, endpoints: async () => [] },
  });
  await relay.ensure();

  browser = await startPersonsBrowser(folder, carrier.port as number);
  person = browser.person;
  await linked();
}, 120_000);

afterAll(async () => {
  await chats.stopAll();
  await browser?.stop();
  uses?.close();
  bars?.close();
  line?.close();
  relay?.stop();
  door?.stop();
  await carrier.stop(true);
  await site.stop(true);
  if (folder !== undefined) await rm(folder, { recursive: true, force: true });
}, 60_000);

const url = (path: string) => `${site.url.origin}${path}`;

/** A chat whose agent runs the code it is given with omp's browser, and what it then reads. */
async function chatOf(command: readonly string[]) {
  const folders = await chats.prepare({ config: "\nbrowser:\n  relay: true\n" });
  const chat: Chat = await chats.start(command, {
    folders,
    env: { [BROWSER_DOOR_ENV]: door.address },
  });
  const id = ThreadId.parse((await chat.client.hello).session.id);
  const runs = async (code: string): Promise<string> => {
    const mark = chat.events.length;
    const text = `call_tool eval ${JSON.stringify({ language: "js", code, timeout: 30 })}`;
    await chat.client.request("prompt", { text });
    await chat.nextAfter(mark, (event) => event.type === "agent_end");
    const files = new Bun.Glob("**/*.jsonl").scan({ cwd: folders.agentDir, absolute: true });
    for await (const file of files) {
      const results = (await Bun.file(file).text())
        .split("\n")
        .filter((line) => line.includes('"role":"toolResult"'));
      const last = results.at(-1);
      if (last === undefined) continue;
      const { message } = JSON.parse(last) as { message: { content: { text?: string }[] } };
      return message.content.map(({ text: said }) => said ?? "").join("\n");
    }
    return "";
  };
  return { id, runs };
}

for (const { name, command } of PROGRAMS) {
  const run = command === undefined || chrome === null ? test.skip : realTest;
  run(
    `a chat asks for the person's browser once, leaves another chat's tab alone, gives way to the person, and goes on over a cut line (${name})`,
    async () => {
      const mail = await chatOf(command as readonly string[]);
      asked.length = 0;
      notices.length = 0;
      // Not answered in time: the chat reads what it waits for, of its tabs and of a page.
      const unanswered = "The user was asked to let this chat use their browser";
      expect(await mail.runs("print(JSON.stringify(await browser.targets()))")).toContain(
        unanswered,
      );
      const open = (tab: string, path: string) =>
        `const ${tab} = await browser.open({ name: "${tab}", url: "${url(path)}" }); print(await ${tab}.title())`;
      expect(await mail.runs(open("one", "/one"))).toContain(unanswered);
      expect(asked.map(({ chat }) => chat)).toEqual([mail.id]);
      asked[0]?.answer("session");
      await Bun.sleep(0);
      expect(notices).toHaveLength(1);
      expect(await mail.runs(open("first", "/one"))).toContain("/one");

      // Answered while the call waits: it goes on without another word.
      const forms = await chatOf(command as readonly string[]);
      const opening = forms.runs(open("own", "/two"));
      while (asked.length < 2) await Bun.sleep(50);
      asked[1]?.answer("once");
      expect(await opening).toContain("/two");
      expect(notices).toHaveLength(1);

      // A tab of the other chat is not in the list, and is refused by name.
      const listed = await forms.runs("print(JSON.stringify(await browser.targets()))");
      expect(listed).toContain(url("/two"));
      expect(listed).not.toContain(url("/one"));

      // While the chat works, its tab shows its bar. The person takes over there, and gives the browser back.
      working = true;
      await mail.runs("print(await first.title())");
      const targets = await person.send<{ targetInfos: { targetId: string; url: string }[] }>(
        "Target.getTargets",
      );
      const { targetId = "" } =
        targets.targetInfos.find((target) => target.url === url("/one")) ?? {};
      const page = await personsPage(person, targetId);
      await page.shows(`“Chat ${mail.id}”`);
      await page.press(await page.shows("Take over"));
      await page.shows("Paused. You have control.");
      expect(await mail.runs("print(await first.title())")).toContain("has taken over the browser");
      await page.send("Page.navigate", { url: url("/three") });
      // Its turn is over by then, and its next one begins with the notice.
      const next = await page.shows("Continue");
      working = false;
      await page.press(next);
      await until("given back", () => notices.length === 2);
      working = true;
      expect(notices[1]).toContain("gave the browser back");
      // It goes on in the same tab, where the person went meanwhile.
      expect(await mail.runs("print(await first.title())")).toBe("/three");
      // Given back while its program does something else: the next call of the same run goes on.
      await page.press(await page.shows("Take over"));
      await page.shows("Paused. You have control.");
      const pausing = mail.runs("await Bun.sleep(4_000); print(await first.title())");
      await Bun.sleep(1_000);
      await page.send("Page.navigate", { url: url("/two") });
      await page.press(await page.shows("Continue"));
      expect(await pausing).toBe("/two");
      // Given back while a call of the chat waits: that one goes on.
      await page.press(await page.shows("Take over"));
      await page.shows("Paused. You have control.");
      const waiting = mail.runs("print(await first.title())");
      await Bun.sleep(1_500);
      await page.send("Page.navigate", { url: url("/one") });
      await page.press(await page.shows("Continue"));
      expect(await waiting).toBe("/one");
      uses.rested(mail.id);
      await until("no bar", async () => (await page.bar()).size === 0);
      working = false;

      // The line is cut for a moment: the call waits, and goes on in the same tab.
      cutLine();
      const reading = mail.runs("print(await first.title())");
      await Bun.sleep(1_000);
      cut = false;
      expect(await reading).toContain("/one");
      // For longer: the chat reads why, and hears once the browser is back.
      cutLine();
      expect(await mail.runs("print(await first.title())")).toContain(
        `is not connected to ${brand.name}`,
      );
      cut = false;
      await linked();
      expect(notices.at(-1)).toContain(`connected to ${brand.name} again`);
      expect(await mail.runs("print(await first.title())")).toContain("/one");
      expect(asked).toHaveLength(2);

      const pages = async () => {
        const all = await person.send<{ targetInfos: { url: string }[] }>("Target.getTargets");
        return all.targetInfos.map((target) => target.url);
      };
      expect(await pages()).toContain(url("/one"));
      // What the person presses while the line is cut holds: the chat's next call comes after it.
      working = true;
      await mail.runs("print(await first.title())");
      const over = await page.shows("Take over");
      cutLine();
      await page.press(over);
      await page.shows("Paused. You have control.");
      await Bun.sleep(1_000);
      cut = false;
      await linked();
      expect(await mail.runs("print(await first.title())")).toContain("has taken over the browser");
      await page.press(await page.shows("Continue"));
      await until("given back", () => notices.at(-1)?.includes("gave the browser back") === true);
      expect(await mail.runs("print(await first.title())")).toBe("/one");
      // Stopped at work: it reads why, and then its tab closes.
      const stop = await page.shows("Stop");
      cutLine();
      await page.press(stop);
      await page.shows("Stopping…");
      await Bun.sleep(1_000);
      cut = false;
      await linked();
      expect(await mail.runs("print(await first.title())")).toContain("The user stopped");
      await until("its tab closed", async () => !(await pages()).includes(url("/one")));
      expect(await pages()).toContain(url("/two"));
    },
    180_000,
  );
}

(Bun.env.OMP_APP_REAL_OMP !== "1" || chrome === null ? test.skip : test)(
  "a chat of a program that has no browser of its own works there by the same rules",
  async () => {
    /** Such a chat, and what its agent reads of a call. */
    const chatOn = (name: string) => {
      const id = ThreadId.parse(name);
      const own = new Browser(async () => ({ address: relay.addressFor(id), whose: "person" }));
      const call = async (tool: string, params: object): Promise<string> => {
        const made = browserTools(own).find((each) => each.name === tool);
        if (made === undefined) throw new Error(`no tool ${tool}`);
        try {
          const { content } = await made.run(params, { agent: "main", signal: undefined });
          return content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
        } catch (error) {
          return String(error);
        }
      };
      return { id, own, call };
    };
    asked.length = 0;
    const first = chatOn("first-without");
    expect(await first.call("browser_open", { url: url("/one") })).toContain(
      "The user was asked to let this chat use their browser",
    );
    expect(asked.map(({ chat }) => chat)).toEqual([first.id]);
    asked[0]?.answer("session");
    await Bun.sleep(0);
    const opened = await first.call("browser_open", { url: url("/one") });
    expect(opened).toContain("the user's own browser");
    expect(opened).toContain(url("/one"));

    // Another such chat asks for itself, and is shown nothing of the first one's tab.
    const second = chatOn("second-without");
    const opening = second.call("browser_open", { url: url("/two") });
    await until("the second asked", () => asked.length === 2);
    asked[1]?.answer("session");
    expect(await opening).toContain(url("/two"));
    const listed = await second.call("browser_tabs", {});
    expect(listed).toContain(url("/two"));
    expect(listed).not.toContain(url("/one"));

    // The line is cut for a moment: the call waits, and goes on in the same tab. For longer: the chat reads why, and the
    // tab is still its own.
    cutLine();
    const reading = first.call("browser_look", {});
    await Bun.sleep(1_000);
    cut = false;
    expect(await reading).toContain(url("/one"));
    cutLine();
    expect(await first.call("browser_look", {})).toContain(`is not connected to ${brand.name}`);
    cut = false;
    await linked();
    expect(await first.call("browser_look", {})).toContain(url("/one"));

    // The user takes over: the chat reads that, and has its tab again after.
    uses.take(first.id);
    expect(await first.call("browser_look", {})).toContain("has taken over the browser");
    uses.give(first.id);
    expect(await first.call("browser_look", {})).toContain(url("/one"));

    await Promise.all([first.own.end(), second.own.end()]);
    const { targetInfos } = await person.send<{ targetInfos: { url: string }[] }>(
      "Target.getTargets",
    );
    expect(targetInfos.map((target) => target.url)).not.toContain(url("/one"));
  },
  120_000,
);
