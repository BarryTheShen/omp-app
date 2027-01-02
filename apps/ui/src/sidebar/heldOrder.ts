import { useEffect, useRef, useState } from "react";
import { ListHold } from "./listHold";

/** `ids` in the order they stood in `was`; those that were not there come last, so that no other row moves for them. */
export function keptOrder(was: readonly string[], ids: readonly string[]): readonly string[] {
  const now = new Set(ids);
  const before = new Set(was);
  return [...was.filter((id) => now.has(id)), ...ids.filter((id) => !before.has(id))];
}

/**
 * The chat list's order while somebody aims at something in it (`ListHold`): a chat that begins to work goes to the top
 * once they no longer do, not under their finger. What it gives orders the ids to draw, once a drawing; `of` names the
 * list, and another folder's or a search's begins anew.
 */
export function useHeldOrder(
  hold: ListHold,
  of: string,
): (ids: readonly string[]) => readonly string[] {
  const drawn = useRef<{ readonly of: string; readonly ids: readonly string[] }>({ of, ids: [] });
  const next = useRef(drawn.current);
  const waits = useRef(false);
  const [, draw] = useState(0);
  useEffect(() => {
    drawn.current = next.current;
  });
  useEffect(
    () =>
      hold.subscribe(() => {
        if (!hold.get() && waits.current) draw((times) => times + 1);
      }),
    [hold],
  );
  return (ids) => {
    const order =
      hold.get() && drawn.current.of === of && drawn.current.ids.length > 0
        ? keptOrder(drawn.current.ids, ids)
        : ids;
    waits.current = order.some((id, at) => id !== ids[at]);
    next.current = { of, ids: order };
    return order;
  };
}

/** How long a list that was just opened still takes its order from what the server says. */
const SETTLES_MS = 1_500;

/** On a phone the whole list is under the finger: held from the first touch, or soon after it opens, until it shuts. */
export function useOpenHold(open: boolean): ListHold {
  const [hold] = useState(() => new ListHold());
  useEffect(() => {
    if (!open) return;
    const settled = setTimeout(() => hold.set(true), SETTLES_MS);
    return () => {
      clearTimeout(settled);
      hold.set(false);
    };
  }, [open, hold]);
  return hold;
}
