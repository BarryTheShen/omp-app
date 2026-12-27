import { useSyncExternalStore } from "react";
import { pageStorages } from "../pageStorages";
import { isPhone } from "../phone";

/** Where this page keeps the side panel's state (`pageStorages`): each window of the desktop app has its own. */
const STORAGE_KEY = "omp-app.ui.panel";

export interface PanelState {
  /** Whether the side column shows. */
  readonly open: boolean;
  /** The panel it shows: a registry id. */
  readonly panel: string;
}

const CLOSED: PanelState = { open: false, panel: "usage" };

function stored(): PanelState {
  try {
    const raw = pageStorages().reduce<string | null>(
      (found, storage) => found ?? storage.getItem(STORAGE_KEY),
      null,
    );
    const kept: unknown = JSON.parse(raw ?? "null");
    if (
      typeof kept === "object" &&
      kept !== null &&
      "open" in kept &&
      typeof kept.open === "boolean" &&
      "panel" in kept &&
      typeof kept.panel === "string"
    )
      return { open: kept.open, panel: kept.panel };
  } catch {
    // Storage may be off, or hold something else: the panel starts closed.
  }
  return CLOSED;
}

let state: PanelState | null = null;
const listeners = new Set<() => void>();
const current = (): PanelState => {
  state ??= stored();
  return state;
};

function update(next: PanelState): void {
  state = next;
  try {
    for (const storage of pageStorages()) storage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage may be off; the panel still opens for this page.
  }
  for (const listener of [...listeners]) listener();
}

/** Shows or hides the side column, on the panel it showed last. */
export const togglePanel = (): void => update({ ...current(), open: !current().open });
/** Shows the side column on one panel. */
export const showPanel = (panel: string): void => update({ open: true, panel });
export const hidePanel = (): void => update({ ...current(), open: false });

/**
 * The desktop window opens a panel by name with this page event: a click on its notification of an agent's request
 * opens Agent access (`apps/desktop/src-tauri/src/access.rs`, `open_access_panel`).
 */
export const SHOW_PANEL_EVENT = "omp-app:show-panel";
if (typeof window !== "undefined")
  window.addEventListener(SHOW_PANEL_EVENT, (event) => {
    const panel = (event as CustomEvent<unknown>).detail;
    if (typeof panel === "string" && panel !== "") showPanel(panel);
  });

/**
 * Opens something a panel shows in the chat's place, one of its subagents (#18): on a phone the panel is a screen in the
 * chat's place (`ChatDetails`), so it steps aside for the chat, where what it opened is; on a desktop it stays beside it.
 */
export function openInChat(open: () => void): void {
  open();
  if (isPhone()) hidePanel();
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export function usePanelState(): PanelState {
  return useSyncExternalStore(subscribe, current);
}
