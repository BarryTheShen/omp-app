import { type ComponentType, type ReactNode } from "react";
/**
 * A component whose code loads when it is first wanted, or earlier with `preload`, and that draws at once once its code
 * is there. `React.lazy` suspends at its first draw even when its code was loaded long before (it learns so from a
 * promise, a moment later), and React then shows a suspended boundary's content no sooner than 300 ms after its
 * fallback (`FALLBACK_THROTTLE_MS` in react-dom 19): every first open of a preloaded page waited that long. This one
 * suspends only while its code is really loading. One that failed to load is tried again the next time it is wanted.
 * `name` is for the log (`parts.ts`).
 */
export declare function loadable<P extends object>(name: string, load: () => Promise<ComponentType<P>>): {
    readonly Component: (props: P) => ReactNode;
    readonly preload: () => Promise<ComponentType<P>>;
};
