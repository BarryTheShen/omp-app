import type { AppClient } from "@omp-app/client";
import { useEffect, useState } from "react";
import { bringServedBuild, onPageChanged, pageChanged } from "./pageChanged";

/** How often an open page asks whether the app it runs is still the one served. */
const CHECK_EVERY_MS = 10 * 60_000;

/** The entry script a page of the app loads (`/assets/index-….js`), from its HTML or a path; null when there is none. */
export function entryScriptOf(text: string): string | null {
  return /\/assets\/index-[A-Za-z0-9_-]+\.js/.exec(text)?.[0] ?? null;
}

/** This page's own entry script; null under the dev server, which has none. */
function runningEntryScript(): string | null {
  for (const script of document.querySelectorAll<HTMLScriptElement>("script[src]")) {
    const entry = entryScriptOf(new URL(script.src, window.location.href).pathname);
    if (entry !== null) return entry;
  }
  return null;
}

/** What the page knows of newer pages than its own: the server serves another build, which a reload loads. */
export type AppUpdate = { readonly kind: "none" } | { readonly kind: "served" };

const NONE: AppUpdate = { kind: "none" };
const SERVED: AppUpdate = { kind: "served" };

/** The server's build against this page's: the page (`/`) the server serves now names its entry script. */
async function servedUpdate(mine: string): Promise<AppUpdate> {
  const answer = await fetch("/", { cache: "no-store" });
  const served = entryScriptOf(answer.ok ? await answer.text() : "");
  return served !== null && served !== mine ? SERVED : NONE;
}

/**
 * Whether the app was updated since this page loaded (#2787). A release or a UI deploy serves another build, while an
 * open page keeps running its own until it reloads, and the server's answers can stop fitting it ("Server returned an
 * invalid result"). Checked when the connection opens again (a release restarts the server), when the page is shown
 * or focused again (a UI deploy restarts nothing), and every 10 minutes; told once the other build's files are here.
 */
export function useAppUpdated(client: AppClient): AppUpdate {
  const [update, setUpdate] = useState<AppUpdate>(() => (pageChanged() ? SERVED : NONE));
  // The service worker answered this load with a kept page and found the server serves another (`pageChanged.ts`).
  useEffect(() => onPageChanged(() => setUpdate(SERVED)), []);
  useEffect(() => {
    const mine = runningEntryScript();
    if (mine === null) return;
    let alive = true;
    let checking = false;
    const check = (): void => {
      if (!alive || checking) return;
      checking = true;
      servedUpdate(mine)
        .then(async (found) => {
          // Its files first: a reload offered before them would show this build again, or an empty page.
          if (found === SERVED) await bringServedBuild();
          // Each look's answer stands.
          if (alive) setUpdate(found);
        })
        .catch(() => undefined)
        .finally(() => {
          checking = false;
        });
    };
    // The page's first connection is to the server that just served it: only a connection opened again (a release
    // restarted the server) asks. Asking at the first one added a request on a slow link while the chat opened.
    let connectedBefore = client.connectionState === "open";
    const stopState = client.onConnectionState((state) => {
      if (state.state !== "open") return;
      if (connectedBefore) check();
      connectedBefore = true;
    });
    const onShown = (): void => {
      if (document.visibilityState === "visible") check();
    };
    document.addEventListener("visibilitychange", onShown);
    window.addEventListener("focus", onShown);
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    return () => {
      alive = false;
      stopState();
      document.removeEventListener("visibilitychange", onShown);
      window.removeEventListener("focus", onShown);
      window.clearInterval(timer);
    };
  }, [client]);
  return update;
}
