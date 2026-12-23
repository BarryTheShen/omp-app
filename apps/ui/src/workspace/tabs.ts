import type { SerializedDockview } from "dockview-react";
import { desktopBridge } from "../desktop/bridge";
import { writeOverCopies } from "../lastSeen";

/** One workspace (#2791), a tab on top as kitty's: its own layout of windows, saved as dockview writes it. */
export interface WorkspaceTab {
  readonly id: string;
  /** A name given with Rename; null shows its first chat's title. */
  readonly title: string | null;
  /** The title of its first chat to have one: its name until one is given. Absent in tabs kept before #2791. */
  readonly firstTitle?: string | null;
  /**
   * The window whose chat names it (#2829): the workspace follows that chat's title as omp names the chat. Absent in
   * tabs kept before #2829: the window that names one next becomes its.
   */
  readonly firstPane?: string | null;
  /** The windows and their chats; null until the workspace's first layout is saved. */
  readonly layout: SerializedDockview | null;
  /**
   * A preview (VS Code's preview tab): a chat opened in front into a workspace of its own, which the next one opened so
   * takes the place of, until you type in it, name it, pin it or give it a second window (`keepTab`).
   */
  readonly preview?: true;
  /** Pinned: never closed for not being used (`idleTabs`). */
  readonly pinned?: true;
  /** When it was last in front (ms since 1970): its coming to the front and its leaving it. Absent until first stamped. */
  readonly usedAt?: number;
}

/** What a preview's label says when pointed at. */
export const PREVIEW_HINT =
  "Preview: the next chat you open from the list takes its place. Type in it, or pin it, to keep it.";

/** A workspace closed, with the place it had in the strip: Reopen puts it back there (#2831). */
export interface ClosedTab {
  readonly tab: WorkspaceTab;
  readonly index: number;
}

export interface WorkspaceTabs {
  readonly tabs: readonly WorkspaceTab[];
  readonly active: string;
  /** The workspaces closed last, oldest first, at most `MAX_CLOSED`; absent in tabs kept before #2831. */
  readonly closed?: readonly ClosedTab[];
}

/** How many closed workspaces Reopen can bring back, as a browser keeps recently closed tabs. */
export const MAX_CLOSED = 10;

/** Where the tabs are kept in this browser. */
export const TABS_KEY = "omp-app.ui.workspace";

/** The first desktop window's label, whose tabs the next start restores. */
const FIRST_WINDOW = "main";

/**
 * Where this page keeps its tabs: every place is written, and the first that holds any is read. A browser tab and the
 * first desktop window keep them in sessionStorage, which a reload brings back as they were, and in localStorage, which a
 * new window and the next start begin with: whatever window wrote last. With localStorage alone, two windows of the
 * browser took each other's workspaces at every reload (until 2026-12-24). Any other desktop window, which the desktop app
 * opens at an address with `?window=<label>`, has sessionStorage only: closing the window drops them, and it starts with
 * one empty tab. A browser tab ignores the query.
 */
export function layoutStorages(
  inDesktopWindow: boolean = desktopBridge() !== null,
  search: string = window.location.search,
): readonly Storage[] {
  const label = new URLSearchParams(search).get("window");
  const another = label !== null && label !== "" && label !== FIRST_WINDOW;
  return inDesktopWindow && another ? [sessionStorage] : [sessionStorage, localStorage];
}

/** The tabs this page had, or begins with; null when nothing is kept. */
export function readLayout(places: readonly Storage[] = layoutStorages()): string | null {
  for (const place of places) {
    const kept = place.getItem(TABS_KEY);
    if (kept !== null) return kept;
  }
  return null;
}

export function keepLayout(layout: string, places: readonly Storage[] = layoutStorages()): void {
  for (const place of places) writeOverCopies(place, TABS_KEY, layout);
}

/** A new workspace: one blank window, no name yet. */
export const blankTab = (): WorkspaceTab => ({
  id: crypto.randomUUID(),
  title: null,
  layout: null,
});

const isTab = (tab: unknown): tab is WorkspaceTab => {
  if (typeof tab !== "object" || tab === null) return false;
  const each = tab as Partial<WorkspaceTab>;
  return (
    typeof each.id === "string" &&
    (each.title === null || typeof each.title === "string") &&
    (each.firstTitle === undefined ||
      each.firstTitle === null ||
      typeof each.firstTitle === "string") &&
    (each.firstPane === undefined ||
      each.firstPane === null ||
      typeof each.firstPane === "string") &&
    (each.layout === null || (typeof each.layout === "object" && each.layout !== undefined))
  );
};

type GridNode = SerializedDockview["grid"]["root"];

/** How many windows a kept layout has: the leaves of its grid; a layout this version cannot read counts as one. */
function windowsIn(node: GridNode | undefined): number {
  if (node === undefined || node === null) return 1;
  if (node.type === "leaf") return 1;
  return Array.isArray(node.data)
    ? (node.data as GridNode[]).reduce((sum, child) => sum + windowsIn(child), 0)
    : 1;
}

/**
 * Whether a workspace holds nothing a person made (#2831): no window shows a chat, a file or the side panel, it has no
 * name of its own, and it is one window at most. Closing such a workspace keeps nothing for Reopen; a renamed or split
 * one is kept, as its windows and name are what Reopen brings back.
 */
export const isBlankTab = (tab: WorkspaceTab): boolean =>
  tab.title === null &&
  (tab.layout === null ||
    (Object.keys(tab.layout.panels ?? {}).length === 0 && windowsIn(tab.layout.grid?.root) <= 1));

export function initialTabs(): WorkspaceTabs {
  const tab = blankTab();
  return { tabs: [tab], active: tab.id };
}

/** The tabs as kept, or one empty tab when nothing usable is kept. */
export function loadTabs(raw: string | null): WorkspaceTabs {
  if (raw === null) return initialTabs();
  try {
    const kept = JSON.parse(raw) as Partial<WorkspaceTabs>;
    const tabs = Array.isArray(kept.tabs) ? kept.tabs.filter(isTab) : [];
    const first = tabs[0];
    if (first === undefined) return initialTabs();
    const active = tabs.some((tab) => tab.id === kept.active) ? (kept.active as string) : first.id;
    const closed = Array.isArray(kept.closed)
      ? kept.closed
          .filter(
            (entry): entry is ClosedTab =>
              typeof entry === "object" &&
              entry !== null &&
              isTab(entry.tab) &&
              Number.isInteger(entry.index) &&
              entry.index >= 0 &&
              !tabs.some((tab) => tab.id === entry.tab.id),
          )
          .slice(-MAX_CLOSED)
      : [];
    return closed.length > 0 ? { tabs, active, closed } : { tabs, active };
  } catch {
    return initialTabs();
  }
}

const indexOf = (state: WorkspaceTabs, id: string): number =>
  state.tabs.findIndex((tab) => tab.id === id);

/**
 * Puts a tab right after `after` (the active one when it is gone), made active or left behind it: a new workspace
 * (kitty's new tab; VS Code's default place for a new tab), or a chat opened in a workspace of its own (#2831).
 */
export function insertTab(
  state: WorkspaceTabs,
  tab: WorkspaceTab,
  after: string,
  activate: boolean,
): WorkspaceTabs {
  const at = indexOf(state, after) >= 0 ? indexOf(state, after) : indexOf(state, state.active);
  const tabs = [...state.tabs];
  tabs.splice(at + 1, 0, tab);
  return { ...state, tabs, active: activate ? tab.id : state.active };
}

/**
 * Closes a tab. The active one hands over to `owner`, the tab it was opened from, when given and still there, as a
 * browser goes back to the tab a tab just opened came from (#2831); else to its right neighbour, else its left one.
 * The last tab is replaced by an empty one. A tab that held something is kept, with its place, for Reopen (#2831); a
 * blank one is not.
 */
export function closeTab(state: WorkspaceTabs, id: string, owner?: string): WorkspaceTabs {
  const index = indexOf(state, id);
  if (index < 0) return state;
  const closing = state.tabs[index] as WorkspaceTab;
  const closed = isBlankTab(closing)
    ? (state.closed ?? [])
    : [...(state.closed ?? []), { tab: closing, index }].slice(-MAX_CLOSED);
  const kept = closed.length > 0 ? { closed } : {};
  const tabs = state.tabs.filter((tab) => tab.id !== id);
  if (tabs.length === 0) return { ...initialTabs(), ...kept };
  if (state.active !== id) return { tabs, active: state.active, ...kept };
  const next =
    tabs.find((tab) => tab.id === owner) ??
    (tabs[Math.min(index, tabs.length - 1)] as WorkspaceTab);
  return { tabs, active: next.id, ...kept };
}

/**
 * Brings back the workspace closed last, at its place, made active, as a browser's Ctrl+Shift+T. When only the blank
 * workspace that closing the last one left is there, the reopened one takes its place. Nothing to reopen: as it was. A
 * preview comes back kept: asked back, it is wanted.
 */
export function reopenTab(state: WorkspaceTabs): WorkspaceTabs {
  const last = state.closed?.at(-1);
  if (last === undefined) return state;
  const { preview: _preview, ...back } = last.tab;
  const closed = (state.closed ?? []).slice(0, -1);
  const kept = closed.length > 0 ? { closed } : {};
  const only = state.tabs.length === 1 ? state.tabs[0] : undefined;
  if (only !== undefined && isBlankTab(only)) return { tabs: [back], active: back.id, ...kept };
  const tabs = [...state.tabs];
  tabs.splice(Math.min(last.index, tabs.length), 0, back);
  return { tabs, active: back.id, ...kept };
}

/** The tab at `index` (from 0), as a browser's Ctrl+1…8; `last` for Ctrl+9. Past the end: as it was. */
export function goToTab(state: WorkspaceTabs, index: number | "last"): WorkspaceTabs {
  const tab = index === "last" ? state.tabs.at(-1) : state.tabs[index];
  return tab === undefined ? state : { ...state, active: tab.id };
}

/** The next or the previous tab, wrapping around. */
export function stepTab(state: WorkspaceTabs, step: 1 | -1): WorkspaceTabs {
  const count = state.tabs.length;
  const index = (indexOf(state, state.active) + step + count) % count;
  return { ...state, active: (state.tabs[index] as WorkspaceTab).id };
}

/** Moves the active tab one place left or right; at an end it stays. */
export function moveTab(state: WorkspaceTabs, step: 1 | -1): WorkspaceTabs {
  const from = indexOf(state, state.active);
  const to = from + step;
  if (from < 0 || to < 0 || to >= state.tabs.length) return state;
  const tabs = [...state.tabs];
  const [tab] = tabs.splice(from, 1);
  tabs.splice(to, 0, tab as WorkspaceTab);
  return { ...state, tabs };
}

/** Puts a tab at another place in the strip, dragged there: moved right, it lands after the tab it was dropped on. */
export function moveTabTo(state: WorkspaceTabs, id: string, to: number): WorkspaceTabs {
  const from = indexOf(state, id);
  if (from < 0 || to < 0 || to >= state.tabs.length || to === from) return state;
  const tabs = [...state.tabs];
  const [tab] = tabs.splice(from, 1);
  tabs.splice(to, 0, tab as WorkspaceTab);
  return { ...state, tabs };
}

/**
 * A workspace without a name takes the title of its first chat to have one (#2791), from that chat's window (`pane`),
 * and follows that window's chat as omp names it later (#2829): a new chat's first title is its first message. Another
 * window's chat never names it.
 */
export function nameAfterChat(
  state: WorkspaceTabs,
  id: string,
  title: string,
  pane: string,
): WorkspaceTabs {
  const tab = state.tabs.find((each) => each.id === id);
  if (tab === undefined) return state;
  const mine = (tab.firstPane ?? null) === null || tab.firstPane === pane;
  const named = (tab.firstTitle ?? null) !== null;
  if (named && (!mine || (tab.firstTitle === title && tab.firstPane === pane))) return state;
  return {
    ...state,
    tabs: state.tabs.map((each) =>
      each.id === id ? { ...each, firstTitle: title, firstPane: pane } : each,
    ),
  };
}

export function activateTab(state: WorkspaceTabs, id: string): WorkspaceTabs {
  return indexOf(state, id) < 0 ? state : { ...state, active: id };
}

/** Names a tab; an empty name goes back to its first chat's title. A name given keeps a preview (`keepTab`). */
export function renameTab(state: WorkspaceTabs, id: string, title: string): WorkspaceTabs {
  const name = title.trim();
  const named = {
    ...state,
    tabs: state.tabs.map((tab) =>
      tab.id === id ? { ...tab, title: name === "" ? null : name } : tab,
    ),
  };
  return name === "" ? named : keepTab(named, id);
}

/** Keeps a tab's windows as dockview writes them. A second window keeps a preview (`keepTab`). */
export function saveLayout(
  state: WorkspaceTabs,
  id: string,
  layout: SerializedDockview,
): WorkspaceTabs {
  const saved = {
    ...state,
    tabs: state.tabs.map((tab) => (tab.id === id ? { ...tab, layout } : tab)),
  };
  return windowsIn(layout.grid?.root) > 1 ? keepTab(saved, id) : saved;
}

/** A preview stops being one: the next chat opened no longer takes its place. As it was when it is none. */
export function keepTab(state: WorkspaceTabs, id: string): WorkspaceTabs {
  if (state.tabs.find((tab) => tab.id === id)?.preview !== true) return state;
  return {
    ...state,
    tabs: state.tabs.map((tab) => {
      if (tab.id !== id) return tab;
      const { preview: _preview, ...kept } = tab;
      return kept;
    }),
  };
}

/** Pins a tab, which also keeps a preview, or unpins it. */
export function pinTab(state: WorkspaceTabs, id: string, pinned: boolean): WorkspaceTabs {
  const kept = pinned ? keepTab(state, id) : state;
  return {
    ...kept,
    tabs: kept.tabs.map((tab) => {
      if (tab.id !== id) return tab;
      const { pinned: _pinned, ...rest } = tab;
      return pinned ? { ...rest, pinned: true } : rest;
    }),
  };
}

/** The preview workspace, if one is open. */
export const previewTab = (state: WorkspaceTabs): WorkspaceTab | undefined =>
  state.tabs.find((tab) => tab.preview === true);

/**
 * Stamps when tabs were last in front: `ids` now, and every tab never stamped (kept before stamping began, or opened
 * behind), so that one counts from now and none closes at once. As it was when nothing changes.
 */
export function touchTabs(
  state: WorkspaceTabs,
  ids: readonly string[],
  now: number,
): WorkspaceTabs {
  const touch = (tab: WorkspaceTab): boolean => ids.includes(tab.id) || tab.usedAt === undefined;
  if (!state.tabs.some(touch)) return state;
  return {
    ...state,
    tabs: state.tabs.map((tab) => (touch(tab) ? { ...tab, usedAt: now } : tab)),
  };
}

/**
 * The tabs to close for not being used for longer than `limit` ms: never the one in front, a pinned one, one never
 * stamped, nor one `busy` says to keep (its chat works or waits for you, or it was just opened).
 */
export function idleTabs(
  state: WorkspaceTabs,
  now: number,
  limit: number,
  busy: (id: string) => boolean,
): readonly string[] {
  return state.tabs
    .filter(
      (tab) =>
        tab.id !== state.active &&
        tab.pinned !== true &&
        tab.usedAt !== undefined &&
        now - tab.usedAt > limit &&
        !busy(tab.id),
    )
    .map((tab) => tab.id);
}
