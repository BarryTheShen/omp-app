import { afterEach, expect, test } from "bun:test";
import type { CdpCall, Verdict } from "./chat-line";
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
          ear.receive(JSON.stringify({ id: call.id, result: { of: call.method } }));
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
  judge?: (chat: string | null, call: CdpCall) => Verdict;
  holdMs?: number;
}) {
  const made = new BrowserDoor({
    isOwnPage: (url) => url.startsWith("https://app.example/"),
    ...(options.holdMs === undefined ? {} : { holdMs: options.holdMs }),
  });
  made.keep({ side: options.side, judge: options.judge ?? (() => "go") });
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
    call: (id: number, method: string, sessionId?: string) =>
      socket.send(JSON.stringify({ id, method, ...(sessionId && { sessionId }) })),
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
    judge: (_chat, { method }) => (away && method === "Page.navigate" ? { wait: "away" } : "go"),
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
  const made = door({
    side: () => null,
    judge: (_chat, { method }) => (method === "Page.navigate" ? { no: "never" } : { wait: "away" }),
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
  const about = (await (await fetch(`${made.address}/chat/one/json/version`)).json()) as Record<
    string,
    string
  >;
  expect(about.ompRelayDiscardedTabsProtocol).toBe(about.ompExtensionDiscardedTabsProtocol);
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
