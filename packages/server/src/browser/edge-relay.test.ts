import { afterEach, expect, test } from "bun:test";
import { createAppServer } from "../server";
import { BrowserDoor } from "./door";
import { EdgeRelay, type RelayDiscovery } from "./edge-relay";

/** A port nothing listens on now. */
function freePort(): number {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() });
  const port = probe.port as number;
  probe.stop(true);
  return port;
}

/** The address the app's pages are at in these tests: a carrier names its server's own address as its Origin. */
const ORIGIN = "http://allowed.test";

/** A socket as a carrier opens it, or as another program on the computer would (`origin: null`). */
function open(url: string, origin: string | null = ORIGIN): WebSocket {
  return new WebSocket(
    url,
    (origin === null ? {} : { headers: { Origin: origin } }) as unknown as string[],
  );
}

/**
 * How a WebSocket ended: "closed <code>", or "open" when it was still open half a second after opening (then it is
 * closed). The server turns a socket away just after it opens, with the reason's code.
 */
function outcome(url: string, origin: string | null = ORIGIN): Promise<string> {
  return new Promise((done) => {
    const socket = open(url, origin);
    socket.onopen = () =>
      setTimeout(() => {
        if (socket.readyState !== WebSocket.OPEN) return;
        done("open");
        socket.close();
      }, 500);
    socket.onclose = (event) => done(`closed ${event.code}`);
  });
}

const until = async (what: string, check: () => Promise<boolean> | boolean): Promise<void> => {
  for (let tries = 0; tries < 100; tries += 1) {
    if (await check()) return;
    await Bun.sleep(50);
  }
  throw new Error(`never: ${what}`);
};

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const each of cleanup.splice(0).reverse()) await each();
});

/** The chats' door to it. */
function chatsDoor(): BrowserDoor {
  const door = new BrowserDoor();
  cleanup.push(() => door.stop());
  return door;
}

/** omp's discovery as the chats read it, in memory: the published ports, the newest first. */
function memoryDiscovery(): RelayDiscovery & { readonly published: number[] } {
  const published: number[] = [];
  return {
    published,
    publish: async (port) => {
      published.unshift(port);
      return async () => {
        published.splice(published.indexOf(port), 1);
      };
    },
    endpoints: async () => published.map((port) => `http://127.0.0.1:${port}`),
  };
}

test("the app's relay takes a browser from another computer only through a carrier the app's server let in, and lists itself for the chats only while one is joined", async () => {
  const port = freePort();
  const discovery = memoryDiscovery();
  const door = chatsDoor();
  const relay = new EdgeRelay({ port, door, discovery, beatMs: 30 });
  cleanup.push(() => relay.stop());
  const app = createAppServer({
    port: 0,
    uiRoot: `${import.meta.dir}/../test-fixtures/ui`,
    origins: [ORIGIN],
    browserRelay: relay,
  });
  cleanup.push(() => app.stop());
  const carrierUrl = `${app.url.replace("http:", "ws:")}/browser-relay?token=${app.token}`;

  // Not chosen: no relay, and a carrier is turned away with the reason.
  expect(await outcome(carrierUrl)).toBe("closed 4409");

  await relay.ensure();
  expect(relay.state().running).toBe(true);
  // Running but holding no browser, it is not offered to the chats: a browser on this computer has its own relay.
  expect(discovery.published).toEqual([]);
  // A carrier the app's server does not know is turned away.
  expect(await outcome(`${app.url.replace("http:", "ws:")}/browser-relay?token=wrong`)).toBe(
    "closed 4401",
  );

  // A carrier the server let in: the extension's hello reaches the relay, and the browser shows as connected.
  const carrier = open(carrierUrl);
  const heard: unknown[] = [];
  carrier.onmessage = ({ data }) => heard.push(data);
  await new Promise((opened) => {
    carrier.onopen = opened;
  });
  carrier.send(
    JSON.stringify({
      t: "hello",
      userAgent: "Test",
      browserVersion: "TestBrowser/1",
      tabs: [],
      attachedTabIds: [],
    }),
  );
  await until("the browser connects", async () => (await relay.refresh()).connected);
  expect(relay.state()).toMatchObject({ running: true, connected: true, carried: true });
  await until("the chats find it", () => discovery.published.includes(door.port));
  // An older carrier would give the browser's extension everything it hears: it is not asked to keep its computer awake,
  // and is not told that the app is there.
  relay.keepAwake(true);
  await Bun.sleep(100);
  expect(heard.filter((data) => /awake|beat/.test(String(data)))).toEqual([]);
  let beats = 0;
  const end = {
    send: (data: unknown) => {
      if (data === '{"t":"beat"}') beats += 1;
    },
    close: () => undefined,
  };
  const link = relay.carry(end, { kind: "extension", device: null, beat: true });
  if (typeof link === "string") throw new Error(link);
  await until("two beats", () => beats > 1);
  link.close();
  const then = beats;
  await Bun.sleep(100);
  expect(beats).toBe(then);

  // The carrier gone, the browser is gone too, and the chats no longer find the relay.
  carrier.close();
  await until("the browser leaves", async () => !(await relay.refresh()).connected);
  expect(relay.state().carried).toBe(false);
  await until("the chats lose it", () => !discovery.published.includes(door.port));
});

test("the app's own relay takes a browser at omp's port and says that one is linked; the browser itself is there only for chats of the version before", async () => {
  const port = freePort();
  let older = false;
  let cuts = 0;
  const relay = new EdgeRelay({
    port,
    door: chatsDoor(),
    discovery: memoryDiscovery(),
    olderChats: () => older,
    cut: () => {
      cuts += 1;
    },
  });
  cleanup.push(() => relay.stop());
  await relay.ensure();
  const at = `127.0.0.1:${port}`;
  const ask = (path: string, origin?: string) =>
    fetch(`http://${at}${path}`, { headers: origin === undefined ? {} : { origin } });
  expect((await ask("/json/version")).status).toBe(503);
  // Only an extension that omp installed gets in from a browser.
  expect(await outcome(`ws://${at}/ext`, `chrome-extension://${"a".repeat(32)}`)).toStartWith(
    "closed",
  );

  const extension = open(`ws://${at}/ext`, null);
  await new Promise((opened) => {
    extension.onopen = opened;
  });
  const tab = {
    tabId: 7,
    url: "https://a.test/",
    title: "A",
    active: true,
    discarded: false,
    windowId: 1,
    pinned: false,
    groupId: -1,
  };
  extension.send(
    JSON.stringify({
      t: "hello",
      userAgent: "Test",
      browserVersion: "TestBrowser/1",
      discardedTabsProtocol: 1,
      tabs: [tab],
      attachedTabIds: [],
    }),
  );
  await until("its tab", async () => (await relay.refresh()).tabs.length === 1);
  expect(relay.state()).toMatchObject({ carried: false, tabs: [{ url: "https://a.test/" }] });
  expect(await (await ask("/json/version")).json()).toMatchObject({ Browser: "TestBrowser/1" });
  for (const path of ["/json", "/json/list", "/json/new?https://b.test/", "/cdp"]) {
    const answer = await ask(path);
    expect([path, answer.status]).toEqual([path, 403]);
    expect(await answer.text()).toContain("through omp's browser tool");
  }
  expect(await outcome(`ws://${at}/cdp`, null)).toStartWith("closed");

  older = true;
  expect(await (await ask("/json/list")).json()).toMatchObject([{ url: "https://a.test/" }]);
  expect(await outcome(`ws://${at}/cdp`, null)).toBe("open");
  expect((await ask("/cdp", "https://example.com")).status).toBe(403);

  expect(cuts).toBe(0);
  extension.close();
  await until("the line is cut", () => cuts === 1);
});

test("a carried browser is joined to the app's own relay only, never to whatever holds its port", async () => {
  const port = freePort();
  let reached = 0;
  const other = Bun.serve({
    port,
    hostname: "127.0.0.1",
    fetch: (request) => {
      reached += 1;
      return Response.json(request.url.endsWith("/list") ? [] : { Browser: "Chrome/151.0" });
    },
  });
  cleanup.push(() => other.stop(true));
  const relay = new EdgeRelay({ port, door: chatsDoor(), discovery: memoryDiscovery() });
  cleanup.push(() => relay.stop());
  await relay.ensure();
  const asked = reached;
  const carrier = { send: () => undefined, close: () => undefined };
  expect(relay.carry(carrier, { kind: "extension", device: null })).toContain(`uses port ${port}`);
  expect(relay.state().carried).toBe(false);
  expect(reached).toBe(asked);
});

test("with no browser carried, the state is the relay a browser on this computer published, as the chats use it", async () => {
  const own = freePort();
  const discovery = memoryDiscovery();
  // omp's native host for a browser on this computer: a relay on a port of its own, with that browser connected.
  const local = freePort();
  const native = Bun.serve({
    port: local,
    hostname: "127.0.0.1",
    fetch: (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/json/version") return Response.json({ Browser: "Chrome/151.0" });
      if (path === "/json/list")
        return Response.json([{ id: "t1", type: "page", url: "https://a.test/", title: "A" }]);
      return new Response("Not found", { status: 404 });
    },
  });
  cleanup.push(() => native.stop(true));
  await discovery.publish(local);
  const door = chatsDoor();
  const relay = new EdgeRelay({ port: own, door, discovery });
  cleanup.push(() => relay.stop());
  await relay.ensure();
  expect(await relay.refresh()).toMatchObject({
    connected: true,
    browser: "Chrome/151.0",
    tabs: [{ id: "t1", url: "https://a.test/" }],
    carried: false,
  });
});
