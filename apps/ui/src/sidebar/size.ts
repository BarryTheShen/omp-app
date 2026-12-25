import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

/** The narrowest and widest the chat list goes, in CSS pixels (#2805). */
export const LIST_MIN_PX = 180;
export const LIST_MAX_PX = 480;
/** The narrowest and widest the side panel goes; a window with less room for it holds it narrower. */
export const PANEL_MIN_PX = 260;
export const PANEL_MAX_PX = 900;
/** The side panel's width until it is given one. */
export const SIDE_PANEL_PX = 320;
/** The least room a chat keeps beside an open side panel (#8): with less, the chat list steps aside for the panel. */
const CHAT_MIN_PX = 360;
/** The side panel's rail at the window's right edge: 40 px, 44 on a tablet. */
const RAIL_PX = 44;
/** The layout's own list width in a window of 1360 px or less; a wider window is far past where the list steps aside. */
const LIST_OWN_PX = 224;

const KEY = "omp-app:chat-list";
const PANEL_KEY = "omp-app:side-panel";

/**
 * The chat list as this device left it: its width (null for the layout's own, 244 px, 224 px on a smaller screen) and
 * whether it is hidden.
 */
export interface ChatListSize {
  readonly width: number | null;
  readonly hidden: boolean;
}

export const within = (px: number, min: number, max: number): number =>
  Math.round(Math.min(max, Math.max(min, px)));
const listWidth = (px: number): number => within(px, LIST_MIN_PX, LIST_MAX_PX);
const panelWidth = (px: number): number => within(px, PANEL_MIN_PX, PANEL_MAX_PX);

function kept(): ChatListSize {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    const value = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
    return {
      width:
        typeof value.width === "number" && Number.isFinite(value.width)
          ? listWidth(value.width)
          : null,
      hidden: value.hidden === true,
    };
  } catch {
    return { width: null, hidden: false };
  }
}

/**
 * The chat list's width and whether it is hidden (#2805), kept in this browser: a reload brings them back, and another
 * device keeps its own.
 */
export function useChatListSize(): ChatListSize & {
  /** A new width, held between the limits; null goes back to the layout's own. */
  readonly resize: (px: number | null) => void;
  readonly toggle: () => void;
} {
  const [size, setSize] = useState(kept);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(size));
    } catch {
      // A browser that keeps nothing still resizes and hides the list for this page.
    }
  }, [size]);
  const resize = useCallback(
    (px: number | null) =>
      setSize((current) => ({ ...current, width: px === null ? null : listWidth(px) })),
    [],
  );
  const toggle = useCallback(
    () => setSize((current) => ({ ...current, hidden: !current.hidden })),
    [],
  );
  return { ...size, resize, toggle };
}

/** The side panel's width, null until it is given one; kept in this browser as the chat list's is. */
export function usePanelWidth(): {
  readonly width: number | null;
  readonly resize: (px: number | null) => void;
} {
  const [width, setWidth] = useState(() => {
    const raw = Number(localStorage.getItem(PANEL_KEY));
    return raw > 0 ? panelWidth(raw) : null;
  });
  const resize = useCallback((px: number | null) => {
    const next = px === null ? null : panelWidth(px);
    setWidth(next);
    try {
      if (next === null) localStorage.removeItem(PANEL_KEY);
      else localStorage.setItem(PANEL_KEY, String(next));
    } catch {
      // A browser that keeps nothing still resizes the panel for this page.
    }
  }, []);
  return { width, resize };
}

/**
 * Whether this window is too narrow for the chat list, a side panel as it opens, its rail and a chat of 360 px (#8):
 * below 948 px with the layout's own list. Followed as the window resizes; it says nothing about the panel or the list.
 */
export function useNarrowForPanel(listWidth: number | null): boolean {
  const below = (listWidth ?? LIST_OWN_PX) + RAIL_PX + SIDE_PANEL_PX + CHAT_MIN_PX;
  const query = `(max-width: ${below - 1}px)`;
  const subscribe = useCallback(
    (notify: () => void) => {
      const media = matchMedia(query);
      media.addEventListener("change", notify);
      return () => media.removeEventListener("change", notify);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches);
}
