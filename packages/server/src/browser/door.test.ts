import { afterEach, expect, test } from "bun:test";
import type { Asked, CdpCall, Verdict, Wait } from "./chat-line";
import { BrowserDoor } from "./door";
import type { RelayEar, RelaySide } from "./relay-side";

const cleanup: (() => unknown)[] = [];
afterEach(() => {
  for (const each of cleanup.splice(0).reverse()) each();
});

interface Line {
  readonly query: string;
  readonly calls: CdpCall[];
  readonly ear: RelayEar;
  open: boolean;
}

/** A relay that answers every call with its own name, and what came to it. The calls of the guard (below 0) are left out. */
function relay(urls: readonly string[] = []) {
  const lines: Line[] = [];
  const side: RelaySide = {
    look: async () => ({ running: true, info: { Browser: "Edge/1", ompRelayVersion: "9" } }),
    tabs: async () => urls.map((url, at) => ({ id: `t${at}`, type: "page", url, title: url })),
    open: (query, ear) => {
      const line: Line = { query, calls: [], ear, open: true };
      lines.push(line);
      return {
        send: (data) => {
          const call = JSON.parse(data as string) as CdpCall;
          if ((call.id ?? 0) < 0) return;
          line.calls.push(call);
          if (call.method === "never") return;
          const opened = call.method === "Target.createTarget" && { targetId: "PAGEone.8" };
          ear.receive(JSON.stringify({ id: call.id, result: opened || { of: call.method } }));
        },
        close: () => {
          line.open = false;
        },
      };
    },
  };
  return { side, lines };
}

interface Reply {
  readonly id: number;
  readonly result?: { readonly of: string };
  readonly error?: { readonly message: string };
}

function door(options: {
  side: () => RelaySide | null;
  judge?: (chat: string | null, asked: Asked) => Verdict;
  /** What the door tells: the answer of a call that opens a tab, and what a call waited for in vain. */
  told?: (string | Wait)[];
  tabs?: string;
  hears?: () => boolean;
  works?: () => boolean;
  holdMs?: number;
}) {
  const made = new BrowserDoor({
    ownOrigins: () => ["https://app.example"],
    ...(options.holdMs === undefined ? {} : { holdMs: options.holdMs }),
  });
  made.keep({
    side: options.side,
    judge: options.judge ?? (() => "go"),
    hears: options.hears ?? (() => true),
    works: options.works ?? (() => false),
    tabs: async () => options.tabs ?? (await options.side()?.tabs()) ?? [],
    gaveUp: (_chat, wait) => void options.told?.push(wait),
    went: (_chat, { call }) =>
      call.method === "Target.createTarget"
        ? (read) => void options.told?.push(String(read().result?.targetId))
        : undefined,
  });
  cleanup.push(() => made.stop());
  return made;
}

/** A chat's connection to the door. */
async function connect(at: string, path: string) {
  const socket = new WebSocket(`${at.replace("http", "ws")}${path}`);
  cleanup.push(() => socket.close());
  const answers: Reply[] = [];
  const closed = new Promise<void>((done) => {
    socket.onclose = () => done();
  });
  socket.onmessage = ({ data }) => void answers.push(JSON.parse(String(data)) as Reply);
  await new Promise((opened) => {
    socket.onopen = opened;
  });
  return {
    answers,
    closed,
    close: () => socket.close(),
    call: (id: number, method: string, sessionId?: string, params?: object) =>
      socket.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) })),
    bytes: (call: object) => socket.send(new TextEncoder().encode(JSON.stringify(call))),
  };
}

const until = async (what: string, check: () => boolean): Promise<void> => {
  for (let tries = 0; tries < 200; tries += 1) {
    if (check()) return;
    await Bun.sleep(10);
  }
  throw new Error(`never: ${what}`);
};

test("each chat has an address of its own and is known by it; a program without one is not, and no web page gets in", async () => {
  const { side, lines } = relay(["https://app.example/#chat", "https://news.example/"]);
  const asked: (string | null)[] = [];
  const { address, port } = door({
    side: () => side,
    judge: (chat) => {
      asked.push(chat);
      return "go";
    },
  });
  const read = (path: string, headers: Record<string, string> = {}) =>
    fetch(`${address}${path}`, { headers });
  const version = async (path: string) =>
    ((await (await read(`${path}/json/version`)).json()) as { webSocketDebuggerUrl: string })
      .webSocketDebuggerUrl;
  expect(await version("/chat/one")).toBe(`ws://127.0.0.1:${port}/chat/one/cdp`);
  expect(await version("")).toBe(`ws://127.0.0.1:${port}/cdp`);
  // Without the app's own page.
  const tabs = (await (await read("/chat/one/json/list")).json()) as { url: string }[];
  expect(tabs.map(({ url }) => url)).toEqual(["https://news.example/"]);
  // A web page names itself, and one whose own name was pointed here is known by that name.
  expect((await read("/json/version", { origin: "https://example.com" })).status).toBe(403);
  expect((await read("/json/version", { host: `example.com:${port}` })).status).toBe(403);
  // An image in a page sends no Origin.
  expect((await read("/chat/one/json/list", { "sec-fetch-site": "cross-site" })).status).toBe(403);

  const chat = await connect(address, "/chat/one/cdp?claim=t1");
  const program = await connect(address, "/cdp");
  chat.call(1, "Target.getTargets");
  await until("the chat's answer", () => chat.answers.length === 1);
  program.call(1, "Target.getTargets");
  await until("the program's answer", () => program.answers.length === 1);
  expect(asked).toEqual(["one", null]);
  // The tab its program drives is named to the relay as omp named it.
  expect(lines.map(({ query }) => query)).toEqual(["?claim=t1", ""]);
  chat.close();
  await until("the relay hears that it left", () => lines[0]?.open === false);
});

test("a call waits while the browser is away and goes on by itself, what came after it on the page still after it; another page does not wait", async () => {
  const { side, lines } = relay();
  let away = true;
  const made = door({
    side: () => side,
    judge: (_chat, { call }) =>
      away && call.method === "Page.navigate" ? { wait: "away", for: "browser" } : "go",
  });
  const chat = await connect(made.address, "/chat/one/cdp");
  chat.call(1, "Page.navigate", "a");
  chat.call(2, "Runtime.evaluate", "a");
  chat.call(3, "Runtime.evaluate", "b");
  await until("the other page's answer", () => chat.answers.length === 1);
  expect(chat.answers[0]?.id).toBe(3);
  away = false;
  made.changed();
  await until("the rest", () => chat.answers.length === 3);
  expect(lines[0]?.calls.map(({ id }) => id)).toEqual([3, 1, 2]);
});

test("a call that waited long is refused with the reason, as is one that may not go on at all; omp's own look finds a relay it can use meanwhile", async () => {
  const told: (string | Wait)[] = [];
  const away = { wait: "away", for: "browser" } as const;
  const made = door({
    side: () => null,
    judge: (_chat, { call }) => (call.method === "Page.navigate" ? { no: "never" } : away),
    told,
    tabs: "not yet",
    holdMs: 60,
  });
  const chat = await connect(made.address, "/chat/one/cdp");
  chat.call(1, "Target.getTargets");
  chat.call(2, "Page.navigate", "a");
  await until("both refused", () => chat.answers.length === 2);
  expect(chat.answers.map(({ id, error }) => [id, error?.message])).toEqual([
    [2, "never"],
    [1, "away"],
  ]);
  expect(told).toEqual([away]);
  const read = async (path: string) => (await fetch(`${made.address}/chat/one${path}`)).json();
  const about = (await read("/json/version")) as Record<string, string>;
  expect(about.ompRelayDiscardedTabsProtocol).toBe(about.ompExtensionDiscardedTabsProtocol);
  // The list of tabs says why there is none.
  expect(await read("/json")).toMatchObject([{ type: "page", title: "not yet" }]);
});

test("a call is known by the tab its page, or a frame in it, is in, and who stands behind the door reads its answer", async () => {
  const { side, lines } = relay();
  const tabs: (string | null)[] = [];
  const told: (string | Wait)[] = [];
  const made = door({
    side: () => side,
    judge: (_chat, { tab }) => {
      tabs.push(tab);
      return "go";
    },
    told,
  });
  const chat = await connect(made.address, "/chat/one/cdp");
  chat.call(1, "Target.setAutoAttach");
  await until("the line", () => chat.answers.length === 1);
  const tells = (message: object) => lines[0]?.ear.receive(JSON.stringify(message));
  const attached = (sessionId: string, targetId: string, type: string, parent?: string) =>
    tells({
      ...(parent && { sessionId: parent }),
      method: "Target.attachedToTarget",
      params: { sessionId, targetInfo: { targetId, type, url: "https://news.example/" } },
    });
  attached("s1", "TABone.7", "tab");
  attached("s2", "PAGEone.7", "page", "s1");
  attached("s3", "a-frame", "iframe", "s2");
  for (const session of ["s1", "s2", "s3"]) chat.call(2, "Runtime.evaluate", session);
  await until("the calls", () => tabs.length === 4);
  expect(tabs).toEqual([null, "one.7", "one.7", "one.7"]);
  // One that names a tab is for that tab, whichever page it is called on; Chrome's own names say nothing of a tab.
  chat.call(3, "Target.closeTarget", "s2", { targetId: "PAGEother.4" });
  chat.call(4, "Target.attachToTarget", "s2", { targetId: "a-frame" });
  await until("the calls", () => tabs.length === 6);
  expect(tabs.slice(4)).toEqual(["other.4", "one.7"]);

  chat.call(9, "Target.createTarget");
  await until("its answer", () => chat.answers.some(({ id }) => id === 9));
  expect(told).toEqual(["PAGEone.8"]);
});

/** A chat in a tab, which the person takes over and gives back. */
async function takenOver(works = false) {
  const { side, lines } = relay();
  let theirs = false;
  const made = door({
    side: () => side,
    hears: () => !theirs,
    judge: () => (theirs ? { wait: "taken over", for: "tab" } : "go"),
    works: () => works,
  });
  const chat = await connect(made.address, "/chat/one/cdp");
  chat.call(1, "Page.enable", "s1");
  await until("the answer", () => chat.answers.length === 1);
  const tells = (method: string, params: object, sessionId?: string) =>
    lines[0]?.ear.receive(JSON.stringify({ method, params, sessionId }));
  /** What the person does then: they open their bank in the tab, and sign in. */
  const signsIn = () => {
    tells("Page.frameNavigated", { frame: { id: "f", url: "https://bank.example/" } }, "s1");
    tells("Network.requestWillBeSent", { request: { postData: "secret" } }, "s1");
    tells("Page.loadEventFired", {}, "s1");
  };
  const person = (has: boolean) => {
    theirs = has;
    made.changed();
  };
  const heard = () => chat.answers.map((each) => (each as { method?: string }).method ?? each.id);
  return { chat, person, signsIn, heard, tells };
}

test("a chat hears nothing of what the person does while they have the browser, nor afterwards", async () => {
  const { chat, person, signsIn, heard } = await takenOver();
  person(true);
  signsIn();
  // That a page is loaded tells nothing, and a call under way may wait for it.
  await until("the page", () => heard().includes("Page.loadEventFired"));
  expect(heard()).toEqual([1, "Page.loadEventFired"]);
  person(false);
  await chat.closed;
  expect(heard()).toHaveLength(2);
});

test("a call that waits while the person has the browser goes on, and knows where its tab is by then", async () => {
  const { chat, person, signsIn, heard } = await takenOver();
  person(true);
  signsIn();
  chat.call(2, "Page.reload", "s1");
  await Bun.sleep(50);
  person(false);
  await until("its answer", () => heard().includes(2));
  expect(heard()).toEqual([1, "Page.loadEventFired", "Page.frameNavigated", 2]);
  // Nothing happened meanwhile: nothing has to be looked at anew.
  person(true);
  person(false);
  chat.call(3, "Page.reload", "s1");
  await until("the next answer", () => heard().includes(3));
});

test("a chat at work keeps its connection, and hears of each tab only where it is by then", async () => {
  const { chat, person, heard, tells } = await takenOver(true);
  chat.call(2, "Target.setDiscoverTargets", undefined, { discover: true });
  await until("the answer", () => heard().includes(2));
  person(true);
  for (const url of ["https://bank.example/?code=1", "https://news.example/"])
    tells("Target.targetInfoChanged", { targetInfo: { targetId: "PAGEother", type: "page", url } });
  person(false);
  chat.call(3, "Page.reload", "s1");
  await until("its next answer", () => heard().includes(3));
  expect(heard()).toEqual([1, 2, "Target.targetInfoChanged", 3]);
  expect(JSON.stringify(chat.answers)).not.toContain("bank.example");
});

test("a chat that may not use the browser any more hears nothing of it, and its calls read why", async () => {
  const { side, lines } = relay();
  let may = true;
  const made = door({
    side: () => side,
    judge: (chat) => (may || chat === "two" ? "go" : { no: "stopped" }),
  });
  const chat = await connect(made.address, "/chat/one/cdp");
  const other = await connect(made.address, "/chat/two/cdp");
  for (const each of [chat, other]) each.call(1, "Target.getTargets");
  await until("the answers", () => chat.answers.length + other.answers.length === 2);
  // Its last call is under way.
  chat.call(2, "never");
  await until("the call", () => lines[0]?.calls.length === 2);
  may = false;
  made.end(["one"], "stopped");
  expect(lines.map(({ open }) => open)).toEqual([false, true]);
  chat.call(3, "Target.getTargets");
  await until("the reasons", () => chat.answers.length === 3);
  expect(chat.answers.slice(1).map(({ id, error }) => [id, error?.message])).toEqual([
    [2, "stopped"],
    [3, "stopped"],
  ]);
  // Allowed again, it looks anew.
  may = true;
  chat.call(4, "Target.getTargets");
  await chat.closed;
});

test("no chat opens the app's own page, whichever way it writes the call", async () => {
  const { side, lines } = relay();
  const chat = await connect(door({ side: () => side }).address, "/chat/one/cdp");
  const call = { id: 1, method: "Target.createTarget", params: { url: "https://app.example/#x" } };
  chat.bytes(call);
  await until("the refusal", () => chat.answers.length === 1);
  expect(chat.answers[0]?.error?.message).toContain("are the user's alone");
  chat.bytes({ ...call, id: 2, params: { url: "https://news.example/" } });
  await until("the answer", () => chat.answers.length === 2);
  expect(chat.answers[1]?.error).toBeUndefined();
  expect(lines[0]?.calls).toHaveLength(1);
});

test("the chat's connection ends with the relay's, and when another browser came in its place", async () => {
  const [first, second] = [relay(), relay()];
  let side = first.side;
  const made = door({ side: () => side });
  const chat = await connect(made.address, "/chat/one/cdp");
  chat.call(1, "Target.getTargets");
  await until("the answer", () => chat.answers.length === 1);
  first.lines[0]?.ear.ended();
  await chat.closed;

  const again = await connect(made.address, "/chat/one/cdp");
  again.call(1, "Target.getTargets");
  await until("the answer", () => again.answers.length === 1);
  side = second.side;
  again.call(2, "Target.getTargets");
  await again.closed;
  expect(second.lines).toEqual([]);
});

test("the door is at the port it had, and at a free one when another program took that", () => {
  const before = new BrowserDoor();
  const { port } = before;
  const beside = new BrowserDoor({ port });
  cleanup.push(() => beside.stop());
  expect(beside.port).not.toBe(port);
  before.stop();
  const after = new BrowserDoor({ port });
  cleanup.push(() => after.stop());
  expect(after.port).toBe(port);
});
