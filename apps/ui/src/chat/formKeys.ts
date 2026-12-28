import { isImeEnter } from "../keys/ime";

/** The form's buttons, but not its round marks and tick boxes, which are buttons too: Enter on one of those submits. */
const OWN_ENTER = "button:not([role='radio'], [role='checkbox'])";

/**
 * What a key pressed anywhere in omp's question form does to the whole form: Esc skips it, Enter submits it. Enter on a
 * button is that button's (on Skip or Hide it sent the form), and a key an input method takes is the input method's (Esc
 * there gives up a word, not the answers).
 */
export function formKey(event: {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly nativeEvent: KeyboardEvent;
  readonly target: EventTarget;
}): "skip" | "submit" | null {
  if (event.nativeEvent.isComposing) return null;
  if (event.key === "Escape") return "skip";
  if (event.key !== "Enter" || event.shiftKey || isImeEnter(event)) return null;
  return (event.target as Element).matches(OWN_ENTER) ? null : "submit";
}
