import { type ComponentType, createElement, type ReactNode, use } from "react";
import { oncePerPage } from "./oncePerPage";

/** A part drawn this soon after its code failed to load shows that; later, its code is asked for again. */
const FAILURE_KEPT_MS = 1_000;

/**
 * A component whose code loads when it is first wanted, or earlier with `preload`, and that draws at once once its code
 * is there. `React.lazy` suspends at its first draw even when its code was loaded long before (it learns so from a
 * promise, a moment later), and React then shows a suspended boundary's content no sooner than 300 ms after its
 * fallback (`FALLBACK_THROTTLE_MS` in react-dom 19): every first open of a preloaded page waited that long. This one
 * suspends only while its code is really loading. One that failed to load is tried again the next time it is wanted.
 * `name` is for the log (`parts.ts`).
 */
export function loadable<P extends object>(
  name: string,
  load: () => Promise<ComponentType<P>>,
): {
  readonly Component: (props: P) => ReactNode;
  readonly preload: () => Promise<ComponentType<P>>;
} {
  let loaded: ComponentType<P> | undefined;
  let failed: { readonly why: unknown; readonly at: number } | undefined;
  const fetched = oncePerPage(name, load);
  let coming: Promise<ComponentType<P>> | undefined;
  const preload = (): Promise<ComponentType<P>> => {
    coming ??= fetched().then(
      (component) => {
        loaded = component;
        return component;
      },
      (why: unknown) => {
        coming = undefined;
        failed = { why, at: performance.now() };
        throw why;
      },
    );
    return coming;
  };
  const Component = (props: P): ReactNode => {
    if (loaded !== undefined) return createElement(loaded, props);
    // React draws the part again when its load failed, to show that. A load begun by that draw would fail as well and be
    // drawn again, without an end: 550 requests a second on a dead line, and never a word of it (until 2026-12-24).
    if (failed !== undefined && performance.now() - failed.at < FAILURE_KEPT_MS) throw failed.why;
    return createElement(use(preload()), props);
  };
  return { Component, preload };
}
