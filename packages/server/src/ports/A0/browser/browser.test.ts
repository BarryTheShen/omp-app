import { afterEach, describe, expect, test } from "bun:test";
import { BrowserPort, type BrowserStatus, type BrowserTarget, streamKey } from "@omp-app/contracts";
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
  const state = (): EdgeRelayState => ({
    running,
    connected: false,
    browser: null,
    tabs: [],
    problem: null,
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
    carry: () => "not in these tests",
  };
  return { did, host };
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

const runtimes: BrowserRuntime[] = [];
afterEach(async () => {
  for (const runtime of runtimes.splice(0)) await runtime.stop();
});

function runtimeOver(
  settings: ReturnType<typeof settingsOf>,
  edge: RelayHost,
  edgeChoice: EdgeChoiceStore,
) {
  const runtime = createBrowserRuntime({
    browser: null,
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
