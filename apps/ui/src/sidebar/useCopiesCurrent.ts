import type { AppClient } from "@omp-app/client";
import { type FolderPath, type SessionFile, SessionFileStore } from "@omp-app/contracts";
import { useEffect } from "react";
import {
  chatsToKeep,
  ENDED_REFRESH_MS,
  GROWN_EVERY_MS,
  GrownChats,
  REFRESH_MS,
  refreshListed,
} from "../chat/keepCurrent";
import { browserCopies } from "../chat/prefetch";
import { follow } from "../follow";
import { whenLinkQuiet } from "../linkQuiet";
import { followRunning } from "./followRunning";

/** After a return to the page the list's chats are looked at again, unless they were this short a time ago. */
const RECENT_MS = 60_000;

/**
 * Keeps this browser's copies of the folder's chats, and of any chat it holds one of, current while the page shows
 * (`keepCurrent.ts`): once the page's own work is through, every few minutes, soon after a turn ends, and when the page
 * is looked at again. Each whole window waits for the link to be quiet. `listed` gives the list as it is now.
 */
export function useCopiesCurrent(
  client: AppClient,
  folder: FolderPath,
  listed: () => { readonly sessions: readonly SessionFile[]; readonly pins: ReadonlySet<string> },
): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: `listed` reads refs; a new function is not a new list
  useEffect(() => {
    const copies = browserCopies(client);
    const grown = new GrownChats(client, copies);
    let running = false;
    let again = false;
    let last = 0;
    const quiet = () => new Promise<void>((next) => whenLinkQuiet(client, next));
    const run = (): void => {
      if (document.visibilityState === "hidden") return;
      if (running) {
        again = true;
        return;
      }
      running = true;
      last = Date.now();
      const { sessions, pins } = listed();
      refreshListed(client, copies, chatsToKeep(sessions, pins), { beforeWhole: quiet })
        .catch(() => undefined)
        .finally(() => {
          running = false;
          if (again) {
            again = false;
            run();
          }
        });
    };
    const readGrown = (): void => {
      if (document.visibilityState !== "hidden") grown.read();
    };
    let stopQuiet = whenLinkQuiet(client, run);
    const every = setInterval(run, REFRESH_MS);
    const everyGrown = setInterval(readGrown, GROWN_EVERY_MS);
    const back = (): void => {
      stopQuiet();
      if (document.visibilityState === "hidden") return;
      stopQuiet = whenLinkQuiet(client, () => {
        readGrown();
        if (Date.now() - last > RECENT_MS) run();
      });
    };
    document.addEventListener("visibilitychange", back);
    let ended: ReturnType<typeof setTimeout> | undefined;
    const stops = [
      follow(client.subscribe(SessionFileStore, "changed"), (change) => {
        if (change.kind === "removed") grown.remove(change.id);
        else grown.add(change);
      }),
      followRunning(client, (change) => {
        if (change.busy) return;
        clearTimeout(ended);
        ended = setTimeout(() => {
          readGrown();
          run();
        }, ENDED_REFRESH_MS);
      }),
    ];
    return () => {
      stopQuiet();
      clearInterval(every);
      clearInterval(everyGrown);
      clearTimeout(ended);
      document.removeEventListener("visibilitychange", back);
      for (const stop of stops) stop();
    };
  }, [client, folder]);
}
