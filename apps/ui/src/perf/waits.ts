import type { AppClient } from "@omp-app/client";
import { useEffect, useRef } from "react";

/**
 * Something the person can see waiting (a panel's "Reading…", a list not there yet), timed from when it shows waiting to
 * when its content shows, or until they leave it first (`<name> (left)`): the device's `wait` events, for the hourly
 * slow-load report and the network log. The owner: "Probes should always exist for all kinds of real user feedback for
 * delay and stuff" (2026-12-20).
 */
export interface WaitProbe {
  /** The content showed. */
  shown(): void;
  /** The person left before it did. */
  left(): void;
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
  const tell = (what: string, ms: number) => {
    told = true;
    client.noteEvent({ type: "wait", name: what.slice(0, 120), ms, ...(screen ? { screen } : {}) });
  };
  return {
    shown: () => {
      if (!told) tell(name, now() - started);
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
  };
}

/**
 * Times a wait the person sees while `waiting` is true: from the first render that waits until one that does not, or
 * until the component goes away first.
 */
export function useWaitProbe(
  client: Pick<AppClient, "noteEvent">,
  name: string,
  waiting: boolean,
  screen?: string,
): void {
  const probe = useRef<WaitProbe | null>(null);
  useEffect(() => {
    if (waiting) probe.current ??= waitProbe(client, name, screen);
    else if (probe.current !== null) {
      probe.current.shown();
      probe.current = null;
    }
  }, [client, name, waiting, screen]);
  useEffect(
    () => () => {
      probe.current?.left();
      probe.current = null;
    },
    [],
  );
}
