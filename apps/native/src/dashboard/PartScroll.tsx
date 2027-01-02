/**
 * What a part of the dashboard scrolls in, and the way back up in it: to a place that begins above what is shown
 * (`useFormsPlace`).
 */
import { createContext, type ReactNode, use, useRef, useState } from "react";
import { type HostInstance, ScrollView, type ScrollViewProps, View } from "react-native";

const BackTo = createContext<(place: HostInstance) => void>(() => undefined);

/** Scrolls the part up to a place in it that begins above what is shown. */
export const useBackTo = (): ((place: HostInstance) => void) => use(BackTo);

/** The room left above such a place. */
const ABOVE = 12;

export function PartScroll({ children, ...props }: ScrollViewProps): ReactNode {
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const inside = useRef<HostInstance>(null);
  const from = useRef(0);
  const [backTo] = useState(() => (place: HostInstance): void => {
    if (inside.current === null) return;
    place.measureLayout(inside.current, (_, top) => {
      if (top < from.current)
        scroll.current?.scrollTo({ y: Math.max(0, top - ABOVE), animated: false });
    });
  });
  return (
    <BackTo value={backTo}>
      <ScrollView
        {...props}
        ref={scroll}
        scrollEventThrottle={16}
        onScroll={({ nativeEvent }) => {
          from.current = nativeEvent.contentOffset.y;
        }}
      >
        <View ref={inside}>{children}</View>
      </ScrollView>
    </BackTo>
  );
}
