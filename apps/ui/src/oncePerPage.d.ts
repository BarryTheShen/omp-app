/**
 * A script of its own that a page loads once, when it is first wanted (`parts.ts`; `name` is for the log): later calls get
 * the same. One that fails is tried again by the next call.
 */
export declare function oncePerPage<T>(name: string, load: () => Promise<T>): () => Promise<T>;
