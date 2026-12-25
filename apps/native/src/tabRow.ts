/**
 * A row of tabs wider than the screen goes along with the choice: the chosen tab stands in the middle, as far as the row
 * goes. A tab picked at the row's edge stayed cut there.
 */
import { useCallback, useEffect, useRef } from "react";
import type { LayoutChangeEvent, ScrollViewInstance } from "react-native";

/** How far the row is scrolled for `tab` to stand in the middle of `room` points, within a row `length` long. */
export function tabRowOffset(
  tab: { readonly x: number; readonly width: number },
  room: number,
  length: number,
): number {
  return Math.max(0, Math.min(tab.x - (room - tab.width) / 2, length - room));
}

/** For the row's horizontal `ScrollView` (`row`) and each tab in it (`placed`). */
export function useTabRow<Tab>(chosen: Tab): {
  readonly row: {
    readonly ref: React.RefObject<ScrollViewInstance | null>;
    readonly onLayout: (event: LayoutChangeEvent) => void;
    readonly onContentSizeChange: (length: number) => void;
  };
  readonly placed: (tab: Tab) => (event: LayoutChangeEvent) => void;
} {
  const ref = useRef<ScrollViewInstance | null>(null);
  const places = useRef(new Map<Tab, { readonly x: number; readonly width: number }>());
  const room = useRef(0);
  const length = useRef(0);
  const latest = useRef(chosen);
  const show = useCallback((animated: boolean) => {
    const place = places.current.get(latest.current);
    // Not laid out yet: each part of the row that comes after says it again.
    if (place === undefined || room.current === 0 || length.current === 0) return;
    ref.current?.scrollTo({ x: tabRowOffset(place, room.current, length.current), animated });
  }, []);
  useEffect(() => {
    latest.current = chosen;
    show(true);
  }, [chosen, show]);
  const onLayout = useCallback(
    (event: LayoutChangeEvent) => {
      room.current = event.nativeEvent.layout.width;
      show(false);
    },
    [show],
  );
  const onContentSizeChange = useCallback(
    (next: number) => {
      length.current = next;
      show(false);
    },
    [show],
  );
  const placed = useCallback(
    (tab: Tab) => (event: LayoutChangeEvent) => {
      const { x, width } = event.nativeEvent.layout;
      places.current.set(tab, { x, width });
      if (tab === latest.current) show(false);
    },
    [show],
  );
  return { row: { ref, onLayout, onContentSizeChange }, placed };
}
