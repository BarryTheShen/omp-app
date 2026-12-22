import { useEffect, useState } from "react";

type ToursModule = typeof import("./tours");

/**
 * The tours and What's new entries, a separate script loaded after the page starts: at 268 KB of source they were the
 * largest part of the app's own script (206 of 1,237 KB built, Dec 19), which every update downloads before the page
 * shows anything; on a slow link that is seconds.
 */
let loaded: ToursModule | undefined;
let loading: Promise<ToursModule> | undefined;

export function loadTours(): Promise<ToursModule> {
  loading ??= import("./tours").then((module) => {
    loaded = module;
    return module;
  });
  return loading;
}

/** The tours once loaded (undefined until then); the first caller starts the load. */
export function useTours(): ToursModule | undefined {
  const [tours, setTours] = useState(loaded);
  useEffect(() => {
    if (tours !== undefined) return;
    let active = true;
    void loadTours().then((module) => {
      if (active) setTours(module);
    });
    return () => {
      active = false;
    };
  }, [tours]);
  return tours;
}
