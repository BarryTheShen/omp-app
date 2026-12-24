/**
 * The parts of the screen a tour points at, by name (`PHONE_TOURS`' `target`): a part wraps itself in `TourTarget`, and
 * a step measures it where it is on screen when it shows. A step may first open what it points into (the details panel
 * at Workbench): the screen that can do it registers the action by name (`useTourAction`).
 */
import { type ComponentRef, type ReactNode, type RefObject, useEffect, useRef } from "react";
import { type StyleProp, View, type ViewStyle } from "react-native";

export interface TargetRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const targets = new Map<string, RefObject<ComponentRef<typeof View> | null>>();
const actions = new Map<string, () => void>();

/** A tour points at the chat in front: the others' parts have names no tour uses. */
export const tourName = (name: string, front: boolean): string =>
  front ? name : `${name} (behind)`;

/** Where the part named `name` is on screen now, or null when it is not on screen. */
export function measureTarget(name: string): Promise<TargetRect | null> {
  const view = targets.get(name)?.current;
  if (view === null || view === undefined) return Promise.resolve(null);
  return new Promise((resolve) => {
    view.measureInWindow((x, y, width, height) =>
      resolve(width > 0 && height > 0 ? { x, y, width, height } : null),
    );
  });
}

/** Runs the action named `name` (opening what a step points into); false when no screen offers it now. */
export function runTourAction(name: string): boolean {
  const action = actions.get(name);
  if (action === undefined) return false;
  action();
  return true;
}

/** A part of the screen a tour can point at. */
export function TourTarget({
  name,
  style,
  children,
}: {
  readonly name: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}): ReactNode {
  const ref = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    targets.set(name, ref);
    return () => {
      if (targets.get(name) === ref) targets.delete(name);
    };
  }, [name]);
  return (
    <View ref={ref} collapsable={false} style={style}>
      {children}
    </View>
  );
}

/** Offers an action a tour step can run first, while the screen that does it is mounted. */
export function useTourAction(name: string, action: () => void): void {
  const latest = useRef(action);
  latest.current = action;
  useEffect(() => {
    const run = () => latest.current();
    actions.set(name, run);
    return () => {
      if (actions.get(name) === run) actions.delete(name);
    };
  }, [name]);
}
