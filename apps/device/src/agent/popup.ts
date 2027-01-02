/**
 * An agent's request shown by this computer's agent itself while no desktop window watches (the app is closed): the
 * same lasting notification the window shows (`apps/desktop/src-tauri/src/access.rs`), with the desktop's question
 * sound, whose click starts the desktop app, which opens on Agent access while a request waits. Nothing here asks a
 * password: Allow in the panel does.
 */

import { spawn } from "node:child_process";
import { brand } from "@omp-app/contracts/brand";
import { busSocket, Notifications } from "./session-bus";

export interface Popup {
  /** Takes the notification away (answered elsewhere, or a window now shows the requests). */
  close(): void;
}

export type ShowPopup = (summary: string, body: string, clicked: () => void) => Popup;

/** Control characters go; they say nothing, and some desktops draw them. */
const plain = (text: string): string =>
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing control characters is the point
  text.replace(/[\u0000-\u001f\u007f]/g, "");

/** Notification bodies may be read as markup (the freedesktop `body-markup`): shown as text, never as markup. */
const asText = (text: string): string =>
  plain(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** What shows notifications on this session bus: over one connection, kept while any of them is open. */
export function popups(socket: string | null): ShowPopup {
  let bus: Promise<Notifications> | null = null;
  /** What a click on each does, by the desktop's number for it. */
  const open = new Map<number, () => void>();
  let coming = 0;
  const rest = (): void => {
    if (open.size > 0 || coming > 0) return;
    void bus?.then((each) => each.close()).catch(() => undefined);
    bus = null;
  };
  const connected = (path: string): Promise<Notifications> => {
    const made = Notifications.open(
      path,
      (signal, id, action) => {
        if (signal === "ActionInvoked" && action === "default") open.get(id)?.();
        if (signal === "NotificationClosed" && open.delete(id)) rest();
      },
      () => {
        // (One let go of ends later than the next begins.)
        if (bus !== made) return;
        open.clear();
        bus = null;
      },
    );
    return made;
  };
  return (summary, body, clicked) => {
    if (socket === null) return { close: () => undefined };
    let closed = false;
    let id: number | null = null;
    const takeAway = (): void => {
      if (id === null || !open.delete(id)) return;
      void bus
        ?.then((each) => each.takeAway(id as number))
        .catch(() => undefined)
        .then(rest);
    };
    coming += 1;
    bus ??= connected(socket);
    bus
      .then((each) => each.show(plain(summary), asText(body), "Open Agent access"))
      .then((shown) => {
        id = shown;
        open.set(shown, clicked);
        if (closed) takeAway();
      })
      .catch(() => undefined)
      .then(() => {
        coming -= 1;
        rest();
      });
    return {
      close() {
        closed = true;
        takeAway();
      },
    };
  };
}

export const showPopup: ShowPopup = popups(busSocket(process.env));

/** Starts the desktop app (its launcher, as the applications menu does). */
export function openDesktopApp(): void {
  const started = spawn("gtk-launch", ["omp-app-desktop"], { stdio: "ignore", detached: true });
  started.on("error", () => undefined);
  started.unref();
}
