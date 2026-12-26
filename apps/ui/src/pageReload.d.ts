/**
 * The page's own reloads (Reload, Reconnect's fallback, a new launch link, a pairing), watched. On an iPhone's Home
 * Screen app a reload could start and never finish: the page went away for the network (its new link closed "going
 * away") but stayed, its old link open, and stopped answering until the app was swiped away (the server's log,
 * 2026-11-22 20:59). So a reload tells the server's debug log as it starts; a page still here 8 seconds later says so
 * and navigates afresh (`location.replace` to the same address with a new `reload` mark); still here 20 seconds after
 * the start, it says so and asks the person to reopen the app rather than leave them on a page that does nothing. The
 * page the reload lands on tells how long it took, up to the app being up, and what of it the page and its files took. A
 * plain reload took 0.1 to 4.5 seconds on that iPhone.
 *
 * From the press on, the window says "Reloading the app…": it keeps the old page's picture until the new one has
 * something to show, and that picture answers nothing, which over a slow line read as a frozen app (2026-12-23). Of 16
 * reloads from China in five days, 5 never landed and left no word: the start is also kept in local storage, so the next
 * time the app opens it tells of a reload the person gave up on.
 */
import type { ClientTraceReport } from "@omp-app/contracts";
/** A page still here this long after its reload asked for it navigates afresh. */
export declare const RETRY_AFTER_MS = 8000;
/** Still here this long after: the person is asked to reopen the app. */
export declare const GIVE_UP_AFTER_MS = 20000;
/** What the page says from the press on, and when it could not reload. */
export declare const RELOADING_WORDS = "Reloading the app\u2026";
export declare const REOPEN_WORDS = "The app did not reload. Close it (on an iPhone, swipe it away) and open it again.";
interface Started {
    readonly at: number;
    readonly how: string;
    readonly retried?: boolean;
}
/** What a watched reload does to the page, given by the browser (`reloadPage`) or a test. */
export interface ReloadDeps {
    readonly reload: () => void;
    readonly replace: (href: string) => void;
    readonly href: () => string;
    readonly now: () => number;
    readonly later: (run: () => void, ms: number) => void;
    /** Keeps the start for the page it lands on (session storage). */
    readonly keep: (started: Started) => void;
    readonly tell: (stage: string, how: string, marks: Record<string, number>) => void;
    readonly askToReopen: () => void;
}
/** Starts a reload and watches it: a fresh navigation after 8 seconds, the person asked to reopen after 20. */
export declare function watchReload(how: string, deps: ReloadDeps): void;
/**
 * Tells the server's debug log of a part of the app whose script did not come (`parts.ts`), `after_ms` after it was asked
 * for: nothing said so when the app loaded one ahead, and its person met it hours later.
 */
export declare function tellOfPart(part: string, how: "lost" | "remembered", afterMs: number): void;
/** Reloads the page, watched (see the file's head); `how` names who asked, for the log. */
export declare function reloadPage(how: string): void;
/**
 * Sends the reload traces to the server's debug log from now on (those of before first); on the page a reload landed
 * on, tells how long it took and takes the retry's mark off the address; on a page opened after one that never landed,
 * says so. `waited` takes the wait itself, as the person had it. Returns what stops it.
 */
export declare function traceReloads(report: (trace: ClientTraceReport) => void, waited?: (name: string, ms: number) => void): () => void;
export {};
