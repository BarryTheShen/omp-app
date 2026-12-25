import type { AppClient } from "@omp-app/client";
import { useEffect, useRef } from "react";

/**
 * Something the person can see waiting (a panel's "Reading…", a list not there yet), timed from when it shows waiting to
 * when its content shows, or until they leave it first (`<name> (left)`): the device's `wait` events, for the hourly
 * slow-load report and the network log. The owner: "Probes should always exist for all kinds of real user feedback for
 * delay and stuff" (2026-12-20).
 */
export interface WaitProbe {
  /** The content showed; a file saved says how big it was, in bytes: a big one may take longer. */
  shown(bytes?: number): void;
  /** The person left before it did. */
  left(): void;
  /** There was nothing to show that they did not see already: nobody waited. */
  nothing(): void;
}

/** A wait left sooner than this (a panel passed through) says nothing. */
export const LEFT_QUIETLY_MS = 500;

export function waitProbe(
  client: Pick<AppClient, "noteEvent">,
  name: string,
  screen?: string,
  now: () => number = Date.now,
): WaitProbe {
  const started = now();
  let told = false;
  const tell = (what: string, ms: number, bytes?: number) => {
    told = true;
    client.noteEvent({
      type: "wait",
      name: what.slice(0, 120),
      ms,
      ...(screen ? { screen } : {}),
      ...(bytes === undefined ? {} : { kb: Math.ceil(bytes / 1024) }),
    });
  };
  return {
    shown: (bytes) => {
      if (!told) tell(name, now() - started, bytes);
    },
    left: () => {
      if (told) return;
      const ms = now() - started;
      if (ms < LEFT_QUIETLY_MS) {
        told = true;
        return;
      }
      tell(`${name} (left)`, ms);
    },
    nothing: () => {
      told = true;
    },
  };
}

/** The waits on show now, each told as the app leaves the front or comes back. */
const onShow = new Set<(inFront: boolean) => void>();

/**
 * The app left the front (another app, a hidden page) or came back to it. A wait on show then ends for its person as they
 * leave it, and one still there when they come back begins anew: the time away is nobody's wait.
 */
export function waitsInFront(inFront: boolean): void {
  for (const tell of [...onShow]) tell(inFront);
}

/** A wait on the screen: a `waitProbe` that stops while the app is not in front (`waitsInFront`). */
export function waitOnShow(
  client: Pick<AppClient, "noteEvent">,
  name: string,
  screen?: string,
  now?: () => number,
): WaitProbe {
  let probe: WaitProbe | null = waitProbe(client, name, screen, now);
  const tell = (inFront: boolean): void => {
    if (inFront) probe ??= waitProbe(client, name, screen, now);
    else {
      probe?.left();
      probe = null;
    }
  };
  onShow.add(tell);
  const over = (tellIt: (probe: WaitProbe) => void): void => {
    onShow.delete(tell);
    if (probe !== null) tellIt(probe);
    probe = null;
  };
  return {
    shown: (bytes) => over((one) => one.shown(bytes)),
    left: () => over((one) => one.left()),
    nothing: () => over((one) => one.nothing()),
  };
}

/** Times what the person waits for until `coming` is there: the rest of a step they opened. Returns it unchanged. */
export function timedWait<T>(
  client: Pick<AppClient, "noteEvent">,
  name: string,
  coming: Promise<T>,
  screen?: string,
): Promise<T> {
  const wait = waitOnShow(client, name, screen);
  coming.then(
    () => wait.shown(),
    () => wait.left(),
  );
  return coming;
}

/**
 * Times a wait the person sees while `waiting` is true: from the first render that waits until one that does not, or
 * until the component goes away or the app leaves the front first. `nothing` as it ends: what they waited for held nothing
 * they did not see already, so nobody waited.
 */
export function useWaitProbe(
  client: Pick<AppClient, "noteEvent">,
  name: string,
  waiting: boolean,
  screen?: string,
  nothing = false,
): void {
  const wait = useRef<WaitProbe | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `nothing` counts as the wait ends
  useEffect(() => {
    if (waiting) wait.current ??= waitOnShow(client, name, screen);
    else {
      if (nothing) wait.current?.nothing();
      else wait.current?.shown();
      wait.current = null;
    }
  }, [client, name, waiting, screen]);
  useEffect(
    () => () => {
      wait.current?.left();
      wait.current = null;
    },
    [],
  );
}
