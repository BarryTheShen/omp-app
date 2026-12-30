/**
 * The chat's text ends right over the message box. What stands in the box, its cards and rows included, has it measured in the
 * same go as it is drawn (`useBoxSized`), so that the text moves with it, in one picture: iOS tells of a new height a picture
 * or more later (`onLayout`), and a card put away was gone before the text came down.
 */
import { createContext, useContext, useLayoutEffect } from "react";

/** Measures the box; nothing for a card that stands elsewhere (the dashboard's questions). */
export const BoxSizedContext = createContext<() => void>(() => undefined);

/** For a part of the box that may be drawn with another height by itself. */
export function useBoxSized(): void {
  const measures = useContext(BoxSizedContext);
  useLayoutEffect(measures);
}
