import type { DockviewPanelApi } from "dockview-react";

/** Panes that must ask before they close, by their dockview api: whether each may close now. */
const GUARDS = new WeakMap<DockviewPanelApi, () => boolean>();

/**
 * Makes a pane ask before the person closes it (its tab's ×, the close-pane key, the palette): `guard` answers whether
 * it may close now, and when not, asks the person itself (a file with edits not saved shows "Close without saving?").
 * Returns the undo, for the pane's unmount.
 */
export function guardPaneClose(api: DockviewPanelApi, guard: () => boolean): () => void {
  GUARDS.set(api, guard);
  return () => {
    if (GUARDS.get(api) === guard) GUARDS.delete(api);
  };
}

/** Whether a pane may close now: true unless its guard keeps it open (and asks). */
export const mayClosePane = (api: DockviewPanelApi): boolean => GUARDS.get(api)?.() ?? true;
