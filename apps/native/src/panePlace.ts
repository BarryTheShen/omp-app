/**
 * Where a part of a wide window stands and how wide it is, for what is inside: a figure's height by its width, a menu
 * that opens over the part it belongs to rather than across the window. Null on the phone, whose parts are the window's
 * width.
 */
import { createContext, useContext } from "react";
import { useWindowDimensions } from "react-native";
import { gutterOf, titleRoom } from "./layout";

export interface PanePlace {
  /** From the window's left edge. */
  readonly left: number;
  readonly width: number;
}

export const PanePlaceContext = createContext<PanePlace | null>(null);

export const usePanePlace = (): PanePlace | null => useContext(PanePlaceContext);

/** The most the title of the page around takes. In a wide window the page is what is beside the chat list. */
export function useTitleRoom(): number {
  const { width } = useWindowDimensions();
  return titleRoom(usePanePlace()?.width ?? width);
}

/** The width a chat's rows have here: the window's on the phone, at most the reading width in a wide part. */
export function useRowsWidth(): number {
  const { width } = useWindowDimensions();
  const place = usePanePlace();
  return place === null ? width : place.width - 2 * gutterOf(place.width);
}
