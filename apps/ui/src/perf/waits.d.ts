import type { AppClient } from "@omp-app/client";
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
export declare const LEFT_QUIETLY_MS = 500;
export declare function waitProbe(client: Pick<AppClient, "noteEvent">, name: string, screen?: string, now?: () => number): WaitProbe;
/**
 * The app left the front (another app, a hidden page) or came back to it. A wait on show then ends for its person as they
 * leave it, and one still there when they come back begins anew: the time away is nobody's wait.
 */
export declare function waitsInFront(inFront: boolean): void;
/** A wait on the screen: a `waitProbe` that stops while the app is not in front (`waitsInFront`). */
export declare function waitOnShow(client: Pick<AppClient, "noteEvent">, name: string, screen?: string, now?: () => number): WaitProbe;
/** Times what the person waits for until `coming` is there: the rest of a step they opened. Returns it unchanged. */
export declare function timedWait<T>(client: Pick<AppClient, "noteEvent">, name: string, coming: Promise<T>, screen?: string): Promise<T>;
/**
 * Times a wait the person sees while `waiting` is true: from the first render that waits until one that does not, or
 * until the component goes away or the app leaves the front first. `nothing` as it ends: what they waited for held nothing
 * they did not see already, so nobody waited.
 */
export declare function useWaitProbe(client: Pick<AppClient, "noteEvent">, name: string, waiting: boolean, screen?: string, nothing?: boolean): void;
