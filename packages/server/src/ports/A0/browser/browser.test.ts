import { afterEach, describe, expect, test } from "bun:test";
import {
  BrowserPort,
  type BrowserStatus,
  type BrowserTarget,
  type BrowserUses,
  pictureOfChat,
  streamKey,
  ThreadId,
} from "@omp-app/contracts";
import type { EdgeRelayState, RelayHost } from "../../../browser/edge-relay";
import type { BrowserFrame, ServerBrowser } from "../../../browser/server-browser";
import {
  type BrowserRuntime,
  type BrowserSettingKey,
  createBrowserRuntime,
  type EdgeChoiceStore,
} from "./browser";

/** omp's global settings, as the runtime sees them. */
function settingsOf(values: Partial<Record<BrowserSettingKey, string | boolean>>) {
  const map = new Map<BrowserSettingKey, string | boolean>(
    Object.entries(values) as [BrowserSettingKey, string | boolean][],
  );
  return {
    map,
    read: async (key: BrowserSettingKey) => map.get(key) ?? null,
    write: async (key: BrowserSettingKey, value: string | boolean | null) => {
      if (value === null) map.delete(key);
      else map.set(key, value);
    },
  };
}

/** A relay that is started and stopped by the runtime only: nothing else on the machine runs one. */
function relay() {
  const did: string[] = [];
  let running = false;
  let problem: string | null = null;
  const state = (): EdgeRelayState => ({
    running,
    connected: false,
    browser: null,
    tabs: [],
    problem,
    carried: false,
  });
  const host: RelayHost = {
    ensure: async () => {
      did.push("ensure");
      running = true;
    },
    stop: () => {
      if (!running) return;
      did.push("stop");
      running = false;
    },
    refresh: async () => state(),
    state,
    addressFor: (chat) => `http://127.0.0.1:1/chat/${chat}`,
    carry: () => "not in these tests",
  };
  return {
    did,
    host,
    fails: (why: string) => {
      problem = why;
    },
  };
}

function choiceStore(chosen: boolean): EdgeChoiceStore & { saved: () => boolean } {
  let saved = chosen;
  return {
    read: async () => saved,
    write: async (next) => {
      saved = next;
    },
    saved: () => saved,
  };
}

/** The user's own browser with no chat in it. */
const noChats = {
  chats: {
    list: (): BrowserUses => ({ where: null, awake: null, uses: [] }),
    does: () => undefined,
    onChange: () => () => undefined,
  },
  ownTabs: { show: async () => undefined, watch: () => () => undefined },
  extension: async () => null,
};

const runtimes: BrowserRuntime[] = [];
afterEach(async () => {
  for (const runtime of runtimes.splice(0)) await runtime.stop();
});

/** The app's browser, as far as its start goes: the port it had is another program's now, and it gets this address. */
function browserMovingTo(next: string, before: string): ServerBrowser {
  const listeners = new Set<(running: boolean) => void>();
  const browser = {
    running: false,
    address: () => (browser.running ? next : before),
    start: async () => {
      if (browser.running) return;
      browser.running = true;
      for (const listener of listeners) listener(true);
    },
    stop: async () => undefined,
    tabs: () => [],
    front: () => null,
    onTabs: () => () => undefined,
    onRunning: (listener: (running: boolean) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return browser as unknown as ServerBrowser;
}

function runtimeOver(
  settings: ReturnType<typeof settingsOf>,
  edge: RelayHost,
  edgeChoice: EdgeChoiceStore,
  browser: ServerBrowser | null = null,
) {
  const runtime = createBrowserRuntime({
    ...noChats,
    browser,
    edge,
    edgeChoice,
    settings,
    publish: () => undefined,
    publishLive: () => undefined,
    watchStreams: () => () => undefined,
  });
  runtimes.push(runtime);
  const handlers = runtime.registration.handlers as {
    status: () => Promise<BrowserStatus>;
    setTarget: (args: { target: BrowserTarget }) => Promise<BrowserStatus>;
  };
  return {
    runtime,
    status: () => handlers.status(),
    choose: (target: BrowserTarget) => handlers.setTarget({ target }),
  };
}

describe("a page's pictures", () => {
  /** The runtime over a browser with one page: `look` is its first watcher coming or its last one leaving. */
  async function onePage() {
    const sent: unknown[] = [];
    let watched: (stream: string, active: boolean) => void = () => undefined;
    let draws: (frame: BrowserFrame) => void = () => undefined;
    let begun = 0;
    const browser = {
      onTabs: () => () => undefined,
      onRunning: () => () => undefined,
      address: () => null,
      stop: async () => undefined,
      watch: async (_id: string, _size: unknown, onFrame: typeof draws) => {
        begun += 1;
        draws = onFrame;
        return async () => undefined;
      },
    } as unknown as ServerBrowser;
    const runtime = createBrowserRuntime({
      ...noChats,
      browser,
      edge: relay().host,
      edgeChoice: choiceStore(false),
      settings: settingsOf({}),
      publish: () => undefined,
      publishLive: (_stream, payload) => sent.push(payload),
      watchStreams: (_prefix, listener) => {
        watched = listener as typeof watched;
        return () => undefined;
      },
    });
    runtimes.push(runtime);
    await runtime.ready;
    const { view } = runtime.registration.handlers as {
      view: (args: { id: string; width: number; height: number }) => Promise<null>;
    };
    return {
      view,
      look: (active: boolean) => watched(streamKey(BrowserPort.name, "frame", "tab"), active),
      draw: (frame: BrowserFrame) => draws(frame),
      sent,
      begun: () => begun,
    };
  }
  const size = { id: "tab", width: 400, height: 600 };

  test("a second device that looks at a page that stands still gets its picture, not a blank", async () => {
    const { view, look, draw, sent, begun } = await onePage();
    await view(size);
    look(true);
    const frame = { data: "picture", width: 400, height: 600 };
    draw(frame);
    // The second one says its size, the same one: nothing is drawn anew.
    await view(size);
    expect(sent).toEqual([frame, frame]);
    expect(begun()).toBe(1);
  });

  test("a page left while its new size is taken over is not drawn on for nobody", async () => {
    const { view, look, begun } = await onePage();
    await view(size);
    look(true);
    const taken = view({ ...size, width: 800 });
    look(false);
    await taken;
    expect(begun()).toBe(1);
    look(true);
    expect(begun()).toBe(2);
  });
});

describe("which browser chats use: omp's browser.cdpUrl", () => {
  const before = "http://127.0.0.1:9333";
  const now = "http://127.0.0.1:41234";

  test("chats that use the app's browser follow it to another port, where another program had its own", async () => {
    const settings = settingsOf({ "browser.cdpUrl": before });
    const browser = browserMovingTo(now, before);
    const { runtime, status } = runtimeOver(settings, relay().host, choiceStore(false), browser);
    await runtime.ready;
    expect(settings.map.get("browser.cdpUrl")).toBe(now);
    expect((await status()).target).toBe("app");
  });

  test("another browser set in omp's settings by hand stays as it is", async () => {
    const other = "http://127.0.0.1:9222";
    const settings = settingsOf({ "browser.cdpUrl": other });
    const browser = browserMovingTo(now, before);
    const { runtime } = runtimeOver(settings, relay().host, choiceStore(false), browser);
    await runtime.ready;
    await browser.start();
    await (runtime.registration.handlers as { start: () => Promise<BrowserStatus> }).start();
    expect(settings.map.get("browser.cdpUrl")).toBe(other);
  });
});

describe("which browser chats use: omp's browser.relay", () => {
  test("one set in omp's settings by hand outlives the server's start; choosing your own browser starts the relay", async () => {
    const settings = settingsOf({ "browser.relay": true });
    const edge = relay();
    const store = choiceStore(false);
    const { runtime, status, choose } = runtimeOver(settings, edge.host, store);
    await runtime.ready;
    expect(settings.map.get("browser.relay")).toBe(true);
    expect(edge.did).toEqual([]);
    expect((await status()).target).toBe("edge");

    await choose("edge");
    expect(edge.did).toEqual(["ensure"]);
    expect(store.saved()).toBe(true);
  });

  test("chosen in the panel, it stays until another choice, which stops its relay", async () => {
    const settings = settingsOf({});
    const edge = relay();
    const store = choiceStore(false);
    const { choose, status } = runtimeOver(settings, edge.host, store);
    const chosen = await choose("edge");
    expect(chosen.target).toBe("edge");
    expect(store.saved()).toBe(true);
    expect(settings.map.get("browser.relay")).toBe(true);
    expect((await status()).target).toBe("edge");
    expect(edge.did).toEqual(["ensure"]);

    expect((await choose("off")).target).toBe("off");
    expect(settings.map.has("browser.relay")).toBe(false);
    expect(store.saved()).toBe(false);
    expect(edge.did).toEqual(["ensure", "stop"]);
  });

  test("after a restart, a panel choice gets its relay again", async () => {
    const kept = settingsOf({ "browser.relay": true });
    const keptEdge = relay();
    const second = runtimeOver(kept, keptEdge.host, choiceStore(true));
    await second.runtime.ready;
    expect(kept.map.get("browser.relay")).toBe(true);
    expect((await second.status()).target).toBe("edge");
    expect(keptEdge.did).toEqual(["ensure"]);
  });

  test("choosing the chats' own browser takes out a hand-set relay too", async () => {
    const settings = settingsOf({ "browser.relay": true });
    const { runtime, choose } = runtimeOver(settings, relay().host, choiceStore(false));
    await runtime.ready;
    expect((await choose("off")).target).toBe("off");
    expect(settings.map.has("browser.relay")).toBe(false);
  });
});

describe("the chats in the user's own browser", () => {
  const MAIL = ThreadId.parse("mail");
  const use = (at: string | null, doing: string | null): BrowserUses => ({
    where: "Edge on laptop",
    awake: null,
    uses: [
      {
        chat: MAIL,
        title: "Mail rules",
        state: "works",
        always: false,
        at,
        doing,
        tabs: [],
        finished: null,
      },
    ],
  });

  test("are told as they change, and a chat's picture follows it from tab to tab", async () => {
    let now = use("PAGEone", "Typing");
    let changed: () => void = () => undefined;
    let looks: (stream: string, active: boolean) => void = () => undefined;
    const sent: [string, unknown][] = [];
    const watched: string[] = [];
    const did: unknown[] = [];
    const runtime = createBrowserRuntime({
      browser: null,
      edge: relay().host,
      edgeChoice: choiceStore(false),
      settings: settingsOf({}),
      chats: {
        list: () => now,
        does: (...what) => void did.push(what),
        onChange: (listener) => {
          changed = listener;
          return () => undefined;
        },
      },
      ownTabs: {
        show: async (tab) => void did.push(tab),
        watch: (tab, seen) => {
          watched.push(tab);
          seen({ data: tab, width: 4, height: 3 });
          return () => void watched.push(`no more ${tab}`);
        },
      },
      extension: async () => null,
      publish: () => undefined,
      publishLive: (stream, payload) => void sent.push([stream, payload]),
      watchStreams: (_prefix, listener) => {
        looks = listener as typeof looks;
        return () => undefined;
      },
    });
    runtimes.push(runtime);
    await runtime.ready;
    const pictures = streamKey(BrowserPort.name, "frame", pictureOfChat(MAIL));
    looks(pictures, true);
    expect(sent).toEqual([[pictures, { data: "one", width: 4, height: 3 }]]);

    now = use("PAGEtwo", "Clicking");
    changed();
    changed();
    await Bun.sleep(1_100);
    expect(watched).toEqual(["one", "no more one", "two"]);
    expect(sent.slice(1)).toEqual([
      [pictures, { data: "two", width: 4, height: 3 }],
      [streamKey(BrowserPort.name, "uses"), now],
    ]);
    looks(pictures, false);
    expect(watched.at(-1)).toBe("no more two");

    const handlers = runtime.registration.handlers as {
      use: (args: unknown) => Promise<null>;
      showOwn: (args: unknown) => Promise<null>;
    };
    await handlers.use({ chat: MAIL, does: "stop" });
    await handlers.showOwn({ id: "PAGEtwo" });
    expect(did).toEqual([[MAIL, "stop"], "two"]);
  });
});

describe("the browser a program asks for that has none of its own", () => {
  const chat = ThreadId.parse("mail");

  test("is the person's where that is chosen, at the chat's own address, which asks them; else it is said what is missing", async () => {
    const edge = relay();
    const settings = settingsOf({ "browser.relay": true });
    const { runtime } = runtimeOver(settings, edge.host, choiceStore(false));
    await runtime.ready;
    expect(await runtime.forChat(chat)).toEqual({
      address: "http://127.0.0.1:1/chat/mail",
      whose: "person",
    });
    edge.fails("Could not start the relay.");
    await expect(runtime.forChat(chat)).rejects.toThrow("Could not start the relay.");
  });

  test("is the app's where none is chosen, started for it; the choice for omp's chats stays", async () => {
    let address: string | null = null;
    const browser = {
      onTabs: () => () => undefined,
      onRunning: () => () => undefined,
      address: () => address,
      downloads: "/home/me/Downloads/browser",
      start: async () => {
        address = "http://127.0.0.1:2";
      },
      stop: async () => undefined,
    } as unknown as ServerBrowser;
    const settings = settingsOf({});
    const runtime = createBrowserRuntime({
      ...noChats,
      browser,
      edge: relay().host,
      edgeChoice: choiceStore(false),
      settings,
      publish: () => undefined,
      publishLive: () => undefined,
      watchStreams: () => () => undefined,
    });
    runtimes.push(runtime);
    await runtime.ready;
    expect(address).toBeNull();
    expect(await runtime.forChat(chat)).toEqual({
      address: "http://127.0.0.1:2",
      whose: "app",
      downloads: "/home/me/Downloads/browser",
    });
    expect(settings.map.size).toBe(0);
  });

  test("is none where this computer has no Chrome, and that is said", async () => {
    const { runtime } = runtimeOver(settingsOf({}), relay().host, choiceStore(false));
    await expect(runtime.forChat(chat)).rejects.toThrow("No Chrome or Chromium was found");
  });
});
