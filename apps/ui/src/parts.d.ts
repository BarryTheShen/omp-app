/**
 * A part whose script did not come. `remembered`: the browser no longer asks for it, and only the app loaded again gets
 * it (`Boundary.tsx`).
 */
export declare class PartLost extends Error {
    readonly remembered: boolean;
    constructor(part: string, remembered: boolean, cause: unknown);
}
/**
 * Fetches a part of the app, `name` for the log; no newer worker takes over meanwhile. One that does not come is asked for
 * once more, which the browsers that remember it answer at once.
 */
export declare function fetchPart<T>(name: string, load: () => Promise<T>): Promise<T>;
/** Lets a newer worker of `registration` take over once no part is on its way through the one before it. */
export declare function letNewerTakeOver(registration: ServiceWorkerRegistration): void;
