/**
 * What a finger went down on, by the name a screen reader gives it. "Tap on Chat" said only which screen: eight quick
 * taps in a second (2026-12-24) left open what did not answer. React Native hands a touch the element it hit
 * (`_targetInst`, React's own record of it), and the nearest thing around it with a label is what was meant.
 */

/** An element as React keeps it: what it is drawn from, and what it stands in. */
export interface TouchedElement {
  readonly return: TouchedElement | null;
  readonly memoizedProps: Readonly<Record<string, unknown>> | null;
}

const MOST_CHARS = 40;

export function touchedElement(event: object): TouchedElement | null {
  return (event as { readonly _targetInst?: TouchedElement | null })._targetInst ?? null;
}

/** The label of the nearest element around `on` that has one, `on` itself first; null when none has. */
export function touchedName(on: TouchedElement | null | undefined): string | null {
  for (let at = on ?? null; at !== null; at = at.return) {
    const label = at.memoizedProps?.accessibilityLabel;
    if (typeof label !== "string" || label === "") continue;
    return label.length > MOST_CHARS ? `${label.slice(0, MOST_CHARS - 1)}…` : label;
  }
  return null;
}
