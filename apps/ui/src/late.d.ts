/** Something on its way this long says so ("Sending…"): on a good line it is there before that, and nothing flashes. */
export declare const SAID_AFTER_MS = 1000;
/** Whether what shows this has been there for `ms`. */
export declare function useLate(ms?: number): boolean;
