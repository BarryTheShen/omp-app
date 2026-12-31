/**
 * What the browser's pages of a course find around them, each its own though all are in one process: a page's window,
 * document and way back, its tab's storage, and what all windows of its browser share.
 */
import { keepLastSeenIn } from "../../../ui/src/lastSeen";
import { whose } from "../pages/clock";
import { device, mine, over } from "../pages/own";

const run = (): string => whose.getStore() ?? "";

/** Kept by the browser, for all its windows; and by each tab of it, over a reload. */
const shared = new Map<string, Map<string, unknown>>();
const local = new Map<string, Map<string, string>>();
const tabs = new Map<string, Map<string, string>>();
/** Each run of a page: whose tab it is, whether it is out of sight, and who listens in it. */
interface Around {
  readonly tab: string;
  isHidden: boolean;
  readonly window: EventTarget;
  readonly document: EventTarget;
}
const pages = new Map<string, Around>();
const nobody: Around = {
  tab: "",
  isHidden: false,
  window: new EventTarget(),
  document: new EventTarget(),
};
const around = (): Around => pages.get(run()) ?? nobody;

export function newWindows(): void {
  for (const each of [shared, local, tabs, pages]) each.clear();
  channels.clear();
  locks.clear();
}
/** The page that runs is one of this tab from now on. */
export function opensIn(tab: string): void {
  pages.set(run(), {
    tab,
    isHidden: false,
    window: new EventTarget(),
    document: new EventTarget(),
  });
}
/** The tab goes, and what it kept for itself. */
export const forgetsTab = (tab: string): void => void tabs.delete(tab);
export function isSeen(seen: boolean): void {
  const here = around();
  here.isHidden = !seen;
  here.document.dispatchEvent(new Event("visibilitychange"));
}
/** The page is about to go, as its browser tells it. */
export const goes = (): void => void around().window.dispatchEvent(new Event("pagehide"));

const storage = (kept: () => Map<string, string>): Storage => ({
  getItem: (key) => kept().get(key) ?? null,
  setItem: (key, value) => void kept().set(key, String(value)),
  removeItem: (key) => void kept().delete(key),
  clear: () => kept().clear(),
  key: (at) => [...kept().keys()][at] ?? null,
  get length() {
    return kept().size;
  },
});
function ofTab(): Map<string, string> {
  if (over.has(run())) return new Map();
  const { tab } = around();
  const kept = tabs.get(tab) ?? new Map<string, string>();
  tabs.set(tab, kept);
  return kept;
}

/** An `indexedDB` as `idb-keyval` uses it: databases of one store each. */
const indexed = {
  open: (name: string) => {
    const asked = (result: unknown) => {
      const request = { result, onsuccess: null as (() => void) | null };
      queueMicrotask(() => queueMicrotask(() => request.onsuccess?.()));
      return request;
    };
    const transaction = () => {
      const kept = mine(shared);
      const done = { oncomplete: null as (() => void) | null, commit: () => undefined };
      queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => done.oncomplete?.())));
      const under = (key: string): string => `${name} ${key}`;
      const store = {
        transaction: done,
        get: (key: string) => asked(structuredClone(kept.get(under(key)))),
        put: (value: unknown, key: string) =>
          asked(void kept.set(under(key), structuredClone(value))),
        delete: (key: string) => asked(void kept.delete(under(key))),
        clear: () => {
          for (const key of [...kept.keys()]) if (key.startsWith(under(""))) kept.delete(key);
          return asked(undefined);
        },
      };
      return { objectStore: () => store };
    };
    return asked({ transaction });
  },
};

const channels = new Set<Channel>();
/** What one window tells the others of its browser. */
class Channel {
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  readonly #run = run();
  readonly #device = device();
  constructor(readonly name: string) {
    channels.add(this);
  }
  postMessage(data: unknown): void {
    if (over.has(this.#run)) return;
    const said = structuredClone(data);
    for (const other of channels)
      if (other !== this && other.name === this.name && other.#device === this.#device)
        whose.run(other.#run, () =>
          setTimeout(() => {
            if (!over.has(other.#run)) other.onmessage?.({ data: said });
          }, 1),
        );
  }
  addEventListener(_: string, heard: (event: { readonly data: unknown }) => void): void {
    this.onmessage = heard;
  }
  removeEventListener(): void {
    this.onmessage = null;
  }
  close(): void {
    channels.delete(this);
  }
}

/** The locks each browser's windows take turns with: held until what was done under one is over, or its page. */
const locks = new Map<string, { readonly run: string; readonly over: Promise<unknown> }>();
const LOCKS = {
  query: async () => {
    const held = [...locks].filter(
      ([key, by]) => key.startsWith(`${device()} `) && !over.has(by.run),
    );
    return { held: held.map(([key]) => ({ name: key.slice(device().length + 1) })), pending: [] };
  },
  request: async (name: string, ...rest: readonly unknown[]): Promise<unknown> => {
    const does = rest.at(-1) as (lock: object | null) => unknown;
    const { ifAvailable = false } = (rest.length > 1 ? rest[0] : {}) as { ifAvailable?: boolean };
    const key = `${device()} ${name}`;
    for (;;) {
      const held = locks.get(key);
      if (held === undefined || over.has(held.run)) break;
      if (ifAvailable) return does(null);
      await Promise.race([held.over, new Promise((later) => setTimeout(later, 50))]);
    }
    const mineNow = { run: run(), over: Promise.resolve(does({ name })) };
    locks.set(key, mineNow);
    try {
      return await mineNow.over;
    } finally {
      if (locks.get(key) === mineNow) locks.delete(key);
    }
  },
};

const listens = (of: "window" | "document") => ({
  addEventListener: (...args: Parameters<EventTarget["addEventListener"]>) =>
    around()[of].addEventListener(...args),
  removeEventListener: (...args: Parameters<EventTarget["removeEventListener"]>) =>
    around()[of].removeEventListener(...args),
});
const document_ = {
  ...listens("document"),
  get visibilityState() {
    return around().isHidden ? "hidden" : "visible";
  },
  hasFocus: () => !around().isHidden,
  querySelector: () => null,
  querySelectorAll: () => [],
  activeElement: null,
  body: null,
  documentElement: { hasAttribute: () => false },
};
const none = (): void => undefined;
const matchMedia = () => ({ matches: false, addEventListener: none, removeEventListener: none });
const frame = {
  ...listens("window"),
  location: { search: "", hash: "", href: "https://place/", origin: "https://place" },
  screen: { width: 1_440, height: 900 },
  innerWidth: 1_440,
  innerHeight: 900,
  devicePixelRatio: 2,
  matchMedia,
};
const values: Readonly<Record<string, unknown>> = {
  document: document_,
  window: Object.assign(frame, { self: frame, top: frame }),
  matchMedia,
  indexedDB: indexed,
  localStorage: storage(() => mine(local)),
  sessionStorage: storage(ofTab),
  BroadcastChannel: Channel,
  createImageBitmap: async () => ({ width: 10, height: 10, close: () => undefined }),
  requestAnimationFrame: (draws: (now: number) => void) => setTimeout(() => draws(Date.now()), 16),
  cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
};
Object.defineProperty(navigator, "locks", { configurable: true, value: LOCKS });
for (const [name, value] of Object.entries(values))
  Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
keepLastSeenIn({
  getItem: (key) => mine(local).get(key) ?? null,
  setItem: (key, value) => void mine(local).set(key, value),
  removeItem: (key) => void mine(local).delete(key),
});
