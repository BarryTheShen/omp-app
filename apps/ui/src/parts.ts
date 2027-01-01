import { asSentence } from "@omp-app/contracts";
import { tellOfPart } from "./pageReload";

/**
 * The parts of the app that load later (Settings, the dashboard, the editor), and the service worker they come through
 * (`public/sw.js`).
 *
 * WebKit ends a worker as a newer one takes over, with the answers it still owes; and WebKitGTK and Chrome 155 remember a
 * script that did not come as lost for as long as the page lives (Safari and Chrome 158 ask again). The dashboard's was
 * on its way as an update's worker took over: it "could not be shown", and Try again did nothing (the owner's desktop
 * app, 2026-12-25). So a part is fetched under a lock that all windows of the app share, and a newer worker waits until
 * nobody holds it.
 */
const LOCK = "omp-app:parts";
/** With a part on its way, the newer worker's turn is looked for again this much later. */
const LOOK_AGAIN_MS = 5_000;
/** Parts wait for a worker that takes over, but not for one that does not manage to. */
const TAKES_OVER_WITHIN_MS = 5_000;
/** A script that fails this soon was not asked for: the browser remembers that it did not come. */
const REMEMBERED_WITHIN_MS = 100;

/**
 * A part whose script did not come. `remembered`: the browser no longer asks for it, and only the app loaded again gets
 * it (`Boundary.tsx`).
 */
export class PartLost extends Error {
  readonly remembered: boolean;

  constructor(part: string, remembered: boolean, cause: unknown) {
    super(
      `Could not load ${part}. ${asSentence(cause instanceof Error ? cause.message : String(cause))}`,
      {
        cause,
      },
    );
    this.name = "PartLost";
    this.remembered = remembered;
  }
}

/**
 * Fetches a part of the app, `name` for the log; no newer worker takes over meanwhile. One that does not come is asked for
 * once more, which the browsers that remember it answer at once.
 */
export async function fetchPart<T>(name: string, load: () => Promise<T>): Promise<T> {
  const fetched = async (): Promise<T> => {
    const from = performance.now();
    try {
      return await load();
    } catch {
      tellOfPart(name, "lost", Math.round(performance.now() - from));
    }
    const again = performance.now();
    try {
      return await load();
    } catch (why) {
      const remembered = performance.now() - again < REMEMBERED_WITHIN_MS;
      if (remembered) tellOfPart(name, "remembered", Math.round(again - from));
      throw new PartLost(name, remembered, why);
    }
  };
  // Without locks (a page that is not secure) there is no worker either.
  const locks = navigator.locks as LockManager | undefined;
  return locks === undefined ? fetched() : locks.request(LOCK, { mode: "shared" }, fetched);
}

/** Lets a newer worker of `registration` take over once no part is on its way through the one before it. */
export function letNewerTakeOver(registration: ServiceWorkerRegistration): void {
  const offer = async (): Promise<void> => {
    if (registration.waiting === null) return;
    const free = await navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
      if (lock !== null && registration.waiting !== null) await takesOver(registration.waiting);
      return lock !== null;
    });
    if (!free) window.setTimeout(() => void offer(), LOOK_AGAIN_MS);
  };
  const follow = (): void => {
    const coming = registration.installing;
    coming?.addEventListener("statechange", () => {
      if (coming.state === "installed") void offer();
    });
  };
  registration.addEventListener("updatefound", follow);
  follow();
  void offer();
}

/** Tells the waiting worker to take over, and settles once it has. */
function takesOver(next: ServiceWorker): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      window.clearTimeout(timer);
      next.removeEventListener("statechange", look);
      resolve();
    };
    const look = (): void => {
      if (next.state === "activated" || next.state === "redundant") done();
    };
    const timer = window.setTimeout(done, TAKES_OVER_WITHIN_MS);
    next.addEventListener("statechange", look);
    next.postMessage({ type: "omp-app:take-over" });
  });
}
