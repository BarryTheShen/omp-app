import type { AppClient } from "@omp-app/client";

/** How long after it is asked the earliest such work starts. */
const AFTER_MS = 2_000;
/** It waits until the link has brought nothing for this long: the chats' opens come first. */
const QUIET_MS = 1_500;
/** On a link never that quiet (a reply streaming), it starts this long after it was asked. */
const LATEST_MS = 30_000;

/**
 * Runs `run` once the page's opening work is through: at least 2 seconds on, when every call has its answer and the link
 * has been quiet for 1.5 seconds (a stall on a bad link is quiet too, with answers still on their way), else after 30. For what the page wants soon but not first: on a slow link everything asked at the start
 * shares it with the chat's open, whose answers came seconds later behind them (a reload over a link like the owner's
 * from China, Dec 21). The iPhone app's pairing prompt uses it too. Returns what cancels it.
 */
export function whenLinkQuiet(
  client: Pick<AppClient, "quietMs" | "callsWaiting">,
  run: () => void,
): () => void {
  const askedAt = performance.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = (): void => {
    const busy = client.callsWaiting > 0 || (client.quietMs() ?? 0) < QUIET_MS;
    if (busy && performance.now() - askedAt < LATEST_MS) {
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

/** What is loaded ahead looks this often whether the link is free, and goes after this long all the same. */
const LOOK_MS = 100;
const NO_LONGER_MS = 10_000;

/**
 * Resolves once no call waits for its answer, whatever else comes over the link: for what is loaded before anyone asks
 * for it, one small call after the other. A file tapped while the threads loaded ahead stood 4 s behind them, over a link
 * that answered a ping in 0.3 s (the owner, from China, Dec 24).
 */
export async function whenNoneWaits(
  client: Pick<AppClient, "quietMs" | "callsWaiting">,
): Promise<void> {
  const until = performance.now() + NO_LONGER_MS;
  while ((client.callsWaiting > 0 || client.quietMs() === undefined) && performance.now() < until)
    await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
}
