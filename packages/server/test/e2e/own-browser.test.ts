/**
 * Chats in the person's own browser, with everything real but the person: two chats of omp, omp's extension in a Chrome of
 * its own with omp's native host, and between them a carrier as the desktop app is, and the app's relay, door and rules.
 */
import { afterAll, beforeAll, expect } from "bun:test";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { extensionIdForPath } from "@oh-my-pi/pi-coding-agent/tools/browser/relay/extension-files";
import { VERSION } from "@oh-my-pi/pi-utils/dirs";
import { ThreadId } from "@omp-app/contracts";
import type { ApproveAnswer } from "@omp-app/contracts/chat-host";
import { AppLine } from "../../src/browser/app-line";
import { personsPage, until } from "../../src/browser/bar-rig";
import { TabBars } from "../../src/browser/bars";
import { CdpConnection } from "../../src/browser/cdp";
import { BrowserDoor } from "../../src/browser/door";
import { type CarriedLink, EdgeRelay } from "../../src/browser/edge-relay";
import { OwnTabs } from "../../src/browser/own-tabs";
import { findChrome, ServerBrowser } from "../../src/browser/server-browser";
import { ChatsInBrowser } from "../../src/browser/uses";
import { UsesBook } from "../../src/browser/uses-book";
import { BROWSER_DOOR_ENV } from "../../src/chat-host/own-browser";
import { type Chat, chatHostChats, PROGRAMS, realTest } from "./sdk-chat-host-harness";

const RELAY = resolve(
  import.meta.dir,
  "../../node_modules/@oh-my-pi/pi-coding-agent/src/tools/browser/relay",
);
/** How long a call waits at the door here. */
const HOLD_MS = 5_000;

const chrome = findChrome(process.env);
const chats = chatHostChats();
const asked: { chat: ThreadId; answer: (said: ApproveAnswer) => void }[] = [];
const notices: string[] = [];
let folder: string;
let browser: ServerBrowser;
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
    pressed: (chat, press) => uses[press](chat),
    used: (tab) => uses.usedByPerson(tab),
    navigated: (tab) => uses.navigated(tab),
    said: () => uses.listed(),
    changed: () => door.changed(),
  });
  uses = new ChatsInBrowser({
    book: await UsesBook.open(folder),
    bars,
    tabs: new OwnTabs(line),
    where: () => relay.who()?.name ?? null,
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
  });
  relay = new EdgeRelay({
    port: relayPort,
    door,
    uses,
    // omp's discovery in memory: the real one writes under the user's `~/.omp`.
    discovery: { publish: async () => async () => undefined, endpoints: async () => [] },
  });
  await relay.ensure();

  // A Chrome that takes an extension from a folder, and omp's native host for it, led to the carrier.
  const wrapper = join(folder, "chrome");
  await Bun.write(wrapper, `#!/bin/sh\nexec ${chrome} --enable-unsafe-extension-debugging "$@"\n`);
  await chmod(wrapper, 0o755);
  const profileDir = join(folder, "profile");
  browser = new ServerBrowser({
    chrome: wrapper,
    profileDir,
    downloadsDir: join(folder, "downloads"),
    port: 0,
    noSandbox: true,
  });
  const { relayExtensionFiles } = (await import(join(RELAY, "extension-files.ts"))) as {
    relayExtensionFiles: (version: string) => Promise<Record<string, string | Buffer>>;
  };
  const extension = join(folder, "extension");
  for (const [name, content] of Object.entries(await relayExtensionFiles(VERSION)))
    await Bun.write(join(extension, name), content);
  await Bun.write(
    join(folder, "host.ts"),
    `import { runNativeHost } from ${JSON.stringify(join(RELAY, "native-host.ts"))};\nawait runNativeHost(${carrier.port});\n`,
  );
  const host = join(folder, "host.sh");
  await Bun.write(host, `#!/bin/sh\nexec ${process.execPath} ${join(folder, "host.ts")}\n`);
  await chmod(host, 0o755);
  const manifest = JSON.stringify({
    name: "sh.omp.browser",
    description: "omp",
    path: host,
    type: "stdio",
    allowed_origins: [`chrome-extension://${extensionIdForPath(extension)}/`],
  });
  // Chrome reads it from the profile's folder when that is not its usual one.
  const config = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  for (const at of [profileDir, join(config, "google-chrome"), join(config, "chromium")]) {
    const file = join(at, "NativeMessagingHosts", "sh.omp.browser.json");
    if (at !== profileDir && (await Bun.file(file).exists())) continue;
    await mkdir(join(at, "NativeMessagingHosts"), { recursive: true });
    await Bun.write(file, manifest);
  }
  await browser.start();
  const about = await fetch(`${browser.address()}/json/version`);
  const { webSocketDebuggerUrl } = (await about.json()) as { webSocketDebuggerUrl: string };
  person = await CdpConnection.open(webSocketDebuggerUrl);
  await person.send("Extensions.loadUnpacked", { path: extension });
  await linked();
}, 120_000);

afterAll(async () => {
  await chats.stopAll();
  person?.close();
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
  const run = command === undefined || chrome === null ? realTest.skip : realTest;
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
      await page.press(await page.shows("Continue"));
      await until("given back", () => notices.length === 2);
      expect(notices[1]).toContain("gave the browser back");
      expect(await mail.runs("print(await first.title())")).toContain("/one");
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
        "is not connected to the omp app",
      );
      cut = false;
      await linked();
      expect(notices.at(-1)).toContain("connected to the omp app again");
      expect(await mail.runs("print(await first.title())")).toContain("/one");
      expect(asked).toHaveLength(2);

      const pages = async () => {
        const all = await person.send<{ targetInfos: { url: string }[] }>("Target.getTargets");
        return all.targetInfos.map((target) => target.url);
      };
      expect(await pages()).toContain(url("/one"));
      // Stopped at work: it reads why, and then its tab closes.
      working = true;
      uses.stop(mail.id);
      expect(await mail.runs("print(await first.title())")).toContain("The user stopped");
      await until("its tab closed", async () => !(await pages()).includes(url("/one")));
      expect(await pages()).toContain(url("/two"));
    },
    180_000,
  );
}
