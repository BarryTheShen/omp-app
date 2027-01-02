import { useCallback, useLayoutEffect, useRef } from "react";

/** The name of the button a new one's form is opened with, among the places of `useFormsPlace`. */
export const NEW_ONE = "new";

/**
 * Takes the reader back to where a form of a list stood, once it closes: to the row of what it edited, or to the button it
 * was opened with. A form is as high as a phone's screen, and its last button is where the reader is as it closes: what
 * stood under the form came up there instead, and the rule just saved was out of sight.
 *
 * `form` is the id of what the open form edits, null for none. Gives each row, and the button (`NEW_ONE`), its ref.
 */
export function useFormsPlace<Place>(
  form: string | null,
  backTo: (place: Place) => void,
): (id: string) => (place: Place | null) => void {
  const places = useRef(new Map<string, Place>());
  const open = useRef(form);
  useLayoutEffect(() => {
    const closed = open.current;
    open.current = form;
    if (closed === null || form !== null) return;
    const place = places.current.get(closed) ?? places.current.get(NEW_ONE);
    if (place !== undefined) backTo(place);
  }, [form, backTo]);
  return useCallback(
    (id) => (place) => {
      if (place === null) places.current.delete(id);
      else places.current.set(id, place);
    },
    [],
  );
}
