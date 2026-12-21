import type { AppClient } from "@omp-app/client";

/** How long after it is asked the earliest such work starts. */
const AFTER_MS = 2_000;
/** It waits until the link has brought nothing for this long: the chats' opens come first. */
const QUIET_MS = 1_500;
/** On a link never that quiet (a reply streaming), it starts this long after it was asked. */
const LATEST_MS = 30_000;

/**
 * Runs `run` once the page's opening work is through: at least 2 seconds on, when the link has been quiet for 1.5
 * seconds, else after 30. For what the page wants soon but not first: on a slow link everything asked at the start
 * shares it with the chat's open, whose answers came seconds later behind them (a reload over a link like the owner's
 * from China, Dec 21). The iPhone app's pairing prompt uses it too. Returns what cancels it.
 */
export function whenLinkQuiet(client: Pick<AppClient, "quietMs">, run: () => void): () => void {
  const askedAt = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = (): void => {
    if ((client.quietMs() ?? 0) < QUIET_MS && performance.now() - askedAt < LATEST_MS) {
      timer = setTimeout(check, 500);
      return;
    }
    timer = undefined;
    run();
  };
  timer = setTimeout(check, AFTER_MS);
  return () => {
    if (timer !== undefined) clearTimeout(timer);
  };
}
