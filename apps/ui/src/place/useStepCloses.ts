import { useEffect, useRef } from "react";
import type { PlaceStore } from "./placeStore";

/** While a sheet lies over the app (`open`), a step back closes it and goes nowhere. */
export function useStepCloses(places: PlaceStore, open: boolean, close: () => void): void {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => (open ? places.over(() => latest.current()) : undefined), [places, open]);
}
