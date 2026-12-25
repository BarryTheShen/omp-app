import { useEffect, useState } from "react";
import { oncePerPage } from "../oncePerPage";

type ToursModule = typeof import("./tours");

/**
 * The tours and What's new entries, a separate script loaded after the page starts: at 268 KB of source they were the
 * largest part of the app's own script (206 of 1,237 KB built, Dec 19), which every update downloads before the page
 * shows anything; on a slow link that is seconds.
 */
let loaded: ToursModule | undefined;

export const loadTours = oncePerPage("tours", () =>
  import("./tours").then((module) => {
    loaded = module;
    return module;
  }),
);

/** The tours once loaded (undefined until then); the first caller starts the load. */
export function useTours(): ToursModule | undefined {
  const [tours, setTours] = useState(loaded);
  useEffect(() => {
    if (tours !== undefined) return;
    let active = true;
    // One that does not come is asked for again by the next part of the page that wants it.
    loadTours().then(
      (module) => active && setTours(module),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [tours]);
  return tours;
}
