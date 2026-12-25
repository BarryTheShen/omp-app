import type { FolderPath, ThreadId, WorkspaceRelativePath } from "@omp-app/contracts";
import { afterEach, describe, expect, test, vi } from "vitest";
import { type PageHistory, PLACES_KEY, PlaceStore, pageStorages } from "./placeStore";
import { NEW_CHAT, now, type Place } from "./places";

const FOLDER = "/work" as FolderPath;
const chat = (id: string): Place => ({
  kind: "chat",
  id: id as ThreadId,
  file: null,
  folder: FOLDER,
});
const FILE = { folder: FOLDER, path: "a.md" as WorkspaceRelativePath };

/** A browser tab: its history, whose steps are told later as a browser tells them, and its storage. */
class Tab implements PageHistory {
  entries: unknown[] = [null];
  at = 0;
  #heard = new Set<(event: { state: unknown }) => void>();
  readonly session = storage();
  readonly shared: Storage;
  readonly history: PageHistory["history"];

  constructor(shared: Storage = storage()) {
    this.shared = shared;
    const tab = this;
    this.history = {
      get state() {
        return structuredClone(tab.entries[tab.at]);
      },
      pushState: (state) => {
        tab.entries = [...tab.entries.slice(0, tab.at + 1), structuredClone(state)];
        tab.at += 1;
      },
      replaceState: (state) => {
        tab.entries[tab.at] = structuredClone(state);
      },
      go: (by = 0) => queueMicrotask(() => tab.goTo(tab.at + by)),
    };
  }

  goTo(at: number): void {
    if (at === this.at || at < 0 || at >= this.entries.length) return;
    this.at = at;
    for (const heard of [...this.#heard]) heard({ state: this.history.state });
  }

  /** The browser's own button. */
  async press(by: 1 | -1): Promise<void> {
    this.goTo(this.at + by);
    await settled();
  }

  addEventListener = (_type: "popstate", heard: (event: { state: unknown }) => void): void => {
    this.#heard.add(heard);
  };
  removeEventListener = (_type: "popstate", heard: (event: { state: unknown }) => void): void => {
    this.#heard.delete(heard);
  };

  open({ desktop = false, phone = false } = {}): PlaceStore {
    this.#heard.clear();
    const store = new PlaceStore({
      folder: FOLDER,
      page: this,
      storages: [this.session, this.shared],
      inDesktopWindow: desktop,
      phone: () => phone,
    });
    store.follow();
    return store;
  }
}

function storage(): Storage {
  const kept = new Map<string, string>();
  return {
    get length() {
      return kept.size;
    },
    key: (at) => [...kept.keys()][at] ?? null,
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
    removeItem: (key) => void kept.delete(key),
    clear: () => kept.clear(),
  };
}

const settled = async (): Promise<void> => {
  for (let at = 0; at < 5; at += 1) await Promise.resolve();
};

const shown = (store: PlaceStore): string => {
  const { place, file, list } = now(store.getSnapshot());
  return [
    place.kind === "chat" ? place.id : place.kind,
    ...(file === undefined ? [] : [file.path]),
    ...(list === true ? ["list"] : []),
  ].join(" + ");
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("places in the browser's history", () => {
  test("the browser's own buttons go through the places", async () => {
    const tab = new Tab();
    const store = tab.open();
    store.go({ place: chat("a") });
    store.go({ place: chat("b") });
    await tab.press(-1);
    expect(shown(store)).toBe("a");
    await tab.press(-1);
    expect(shown(store)).toBe("new");
    expect([store.canGo(-1), store.canGo(1)]).toEqual([false, true]);
    await tab.press(1);
    expect(shown(store)).toBe("a");
    store.go({ place: { kind: "dashboard" } });
    expect(store.canGo(1)).toBe(false);
    // The dashboard's button pressed again.
    store.leave();
    await settled();
    expect(shown(store)).toBe("a");
  });

  test("a deleted chat's entry is passed over; at the end of the way the page stays where it is", async () => {
    const tab = new Tab();
    const store = tab.open();
    for (const id of ["a", "gone", "b"]) store.go({ place: chat(id) });
    store.forget("gone" as ThreadId);
    await tab.press(-1);
    expect([shown(store), tab.at]).toEqual(["a", 1]);
    await tab.press(1);
    expect([shown(store), tab.at]).toEqual(["b", 3]);
    const other = new Tab();
    const only = other.open();
    only.go({ place: chat("a") });
    only.forget("a" as ThreadId);
    expect(shown(only)).toBe("new");
    // The entry before shows the new chat as well: there is nothing to go to.
    await other.press(-1);
    expect([shown(only), other.at]).toEqual(["new", 1]);
  });

  test("a reload stays where it was, with the way back and forward", async () => {
    const tab = new Tab();
    const before = tab.open();
    for (const id of ["a", "b", "c"]) before.go({ place: chat(id) });
    await tab.press(-1);
    const after = tab.open();
    expect(shown(after)).toBe("b");
    await tab.press(1);
    expect(shown(after)).toBe("c");
    await tab.press(-1);
    await tab.press(-1);
    expect(shown(after)).toBe("a");
  });

  test("the address opened again in the tab is one entry more", async () => {
    const tab = new Tab();
    tab.open().go({ place: chat("a") });
    tab.history.pushState(null, "");
    const again = tab.open();
    expect(shown(again)).toBe("a");
    again.go({ place: chat("b") });
    await tab.press(-1);
    expect(shown(again)).toBe("a");
  });

  test("an entry the browser makes itself shows what was shown", async () => {
    const tab = new Tab();
    const store = tab.open();
    store.go({ place: chat("a") });
    // The address's `#…` edited by hand: a new entry without the app's state, and the event of a step.
    tab.entries = [...tab.entries, null];
    await tab.press(1);
    expect(shown(store)).toBe("a");
    store.go({ place: chat("b") });
    await tab.press(-1);
    expect(shown(store)).toBe("a");
    expect(store.canGo(-1)).toBe(true);
  });

  test("a new tab shows what the last one did, with no way back; a desktop window has it", async () => {
    const shared = storage();
    const first = new Tab(shared).open();
    first.go({ place: chat("a") });
    first.go({ place: chat("b") });
    const tab = new Tab(shared);
    const store = tab.open();
    expect([shown(store), store.canGo(-1), tab.entries.length]).toEqual(["b", false, 1]);

    const window = new Tab(shared);
    const next = new Tab(shared);
    first.go({ place: chat("c") });
    const desktop = window.open({ desktop: true });
    expect(shown(desktop)).toBe("c");
    desktop.step(-1);
    await settled();
    desktop.step(-1);
    await settled();
    expect([shown(desktop), desktop.canGo(-1)]).toEqual(["a", true]);
    // The mouse's button past the first place: the window's page before the app is not gone back to.
    await window.press(-1);
    await window.press(-1);
    expect([shown(desktop), desktop.canGo(-1)]).toEqual(["new", false]);
    // Every place is there at the next start, from the one shown at the end.
    expect(shown(next.open({ desktop: true }))).toBe("new");
  });

  test("the first start after workspaces has their chats as the way back, and leaves what they kept", async () => {
    const panel = (id: string) => ({
      grid: { root: { type: "leaf", data: { id: "g", views: ["p"], activeView: "p" } } },
      panels: {
        p: {
          params: {
            chat: `box-${id}`,
            target: { kind: "existing", threadId: id, sessionFile: null },
            folder: FOLDER,
          },
        },
      },
      activeGroup: "g",
    });
    const kept = JSON.stringify({
      tabs: [
        { id: "1", title: null, layout: panel("behind") },
        { id: "2", title: null, layout: panel("front") },
      ],
      active: "2",
    });
    const tab = new Tab();
    tab.session.setItem("omp-app.ui.workspace", kept);
    const store = tab.open();
    expect(shown(store)).toBe("front");
    await tab.press(-1);
    expect(shown(store)).toBe("behind");
    expect(tab.session.getItem("omp-app.ui.workspace")).toBe(kept);
    expect(tab.session.getItem(PLACES_KEY)).not.toBeNull();
  });

  test("a sheet over the app closes on a step back, and the place stays", async () => {
    const tab = new Tab();
    const store = tab.open();
    store.go({ place: chat("a") });
    let open = true;
    const gone = store.over(() => {
      open = false;
    });
    await tab.press(-1);
    expect([open, shown(store), tab.at]).toEqual([false, "a", 1]);
    gone();
    await tab.press(-1);
    expect(shown(store)).toBe("new");
  });

  test("edits not saved are asked about before any way out", async () => {
    const tab = new Tab();
    const store = tab.open();
    store.go({ place: chat("a") });
    store.go({ place: chat("a"), file: FILE });
    const asked: (() => void)[] = [];
    const edited = (): (() => void) => store.askFirst((leave) => asked.push(leave));
    let saved = edited();
    // The browser's button, another chat, the file's own ×: each asks, and nothing moves.
    await tab.press(-1);
    store.go({ place: chat("b") });
    store.closeFile();
    await settled();
    expect([asked.length, shown(store), tab.at]).toEqual([3, "a + a.md", 2]);
    // Closed without saving: on to where it was going.
    asked[0]?.();
    await settled();
    expect(shown(store)).toBe("a");
    saved();
    await tab.press(1);
    saved = edited();
    asked.length = 0;
    store.go({ place: chat("b") });
    asked[0]?.();
    expect(shown(store)).toBe("b");
    saved();
    // A file that came back with nothing before it closes too.
    const other = new Tab(tab.shared);
    tab.goTo(2);
    const alone = other.open();
    expect(shown(alone)).toBe("a + a.md");
    alone.closeFile();
    expect(shown(alone)).toBe("a");
  });

  test("a phone's list is a step there", async () => {
    const tab = new Tab();
    const store = tab.open({ phone: true });
    store.go({ place: NEW_CHAT, list: true });
    store.go({ place: chat("a") });
    await tab.press(-1);
    expect(shown(store)).toBe("new + list");
    await tab.press(-1);
    expect(shown(store)).toBe("new");
  });
});

describe("where the places are kept", () => {
  test("a browser tab and the first desktop window keep them past a reload and for the next start", () => {
    vi.stubGlobal("sessionStorage", { name: "session" });
    vi.stubGlobal("localStorage", { name: "local" });
    const names = (desktop: boolean, search: string) =>
      pageStorages(desktop, search).map((each) => (each as unknown as { name: string }).name);
    expect(names(false, "")).toEqual(["session", "local"]);
    expect(names(false, "?window=2")).toEqual(["session", "local"]);
    expect(names(true, "")).toEqual(["session", "local"]);
    expect(names(true, "?window=main")).toEqual(["session", "local"]);
    expect(names(true, "?window=2")).toEqual(["session"]);
  });
});
