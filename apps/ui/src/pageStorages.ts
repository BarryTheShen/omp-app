import { desktopBridge } from "./desktop/bridge";

/** The first desktop window's label, whose state the next start begins with. */
const FIRST_WINDOW = "main";

/**
 * Where this page keeps what it shows: every storage is written, and the first that holds any is read. A browser tab and
 * the first desktop window keep it in sessionStorage, which a reload brings back as it was, and in localStorage, which a
 * new tab and the next start begin with: whatever window wrote last. Any other desktop window, which the desktop app opens
 * at an address with `?window=<label>`, has sessionStorage only: closing the window drops it. A browser tab ignores the
 * query.
 */
export function pageStorages(
  inDesktopWindow: boolean = desktopBridge() !== null,
  search: string = window.location.search,
): readonly Storage[] {
  const label = new URLSearchParams(search).get("window");
  const another = label !== null && label !== "" && label !== FIRST_WINDOW;
  return inDesktopWindow && another ? [sessionStorage] : [sessionStorage, localStorage];
}
