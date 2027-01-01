/**
 * This chat's way to the person's own browser: an address of its own at the app's door (`browser/door.ts`), given to omp
 * as the relay's (`browser.relayUrl`), so that the app knows which chat uses the browser. Its helpers share it. An address
 * the person set themselves stays.
 */
import type { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { cfgBrowserRelayUrl } from "@oh-my-pi/pi-coding-agent/tools/browser/settings";

/** The door's address, set by the server for its chats. */
export const BROWSER_DOOR_ENV = "OMP_APP_BROWSER_DOOR";

/** Gives omp the address of the chat with this id; to be called again once the chat has another (a fork, a new chat). */
export function ownBrowserDoor(
  settings: Settings,
  env: Readonly<Record<string, string | undefined>>,
): (chat: string) => void {
  const door = env[BROWSER_DOOR_ENV];
  if (!door || cfgBrowserRelayUrl.get(settings)) return () => undefined;
  let known = "";
  return (chat) => {
    if (chat === known) return;
    known = chat;
    cfgBrowserRelayUrl.override(settings, `${door}/chat/${chat}`);
  };
}
