/**
 * What the server answers about a file, asked once and never again by itself; `ask` is a new function for another file.
 * `failure` is what went wrong on the way, or, by `setFailure`, afterwards.
 */
export declare function useAnswer<T>(ask: () => Promise<T>): {
    readonly answer: T | null;
    readonly failure: string | null;
    readonly setFailure: (why: string) => void;
};
