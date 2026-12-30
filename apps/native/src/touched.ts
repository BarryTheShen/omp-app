/**
 * What a finger went down on, by the name a screen reader gives it. "Tap on Chat" said only which screen: eight quick
 * taps in a second (2026-12-24) left open what did not answer. React Native hands a touch the view it hit (`target`),
 * which knows what React drew it from (`__internalInstanceHandle`): the nearest thing around it with a label is what was
 * meant. The field is React Native's own, so a test looks whether the installed one still has it.
 */

/** An element as React keeps it: what it is drawn from, and what it stands in. */
export interface TouchedElement {
  readonly return: TouchedElement | null;
  readonly memoizedProps: Readonly<Record<string, unknown>> | null;
}

const MOST_CHARS = 40;

export function touchedElement(event: object): TouchedElement | null {
  const { target } = event as {
    readonly target?: { readonly __internalInstanceHandle?: TouchedElement | null } | null;
  };
  return target?.__internalInstanceHandle ?? null;
}

/** Whether a tap there is answered: by `on` or anything it stands in. Taken for so where `on` is not known. */
export function touchedControl(on: TouchedElement | null): boolean {
  if (on === null) return true;
  for (let at: TouchedElement | null = on; at !== null; at = at.return) {
    const { onPress, onClick, accessibilityRole } = at.memoizedProps ?? {};
    if (typeof onPress === "function" || typeof onClick === "function") return true;
    if (accessibilityRole === "button" || accessibilityRole === "link") return true;
  }
  return false;
}

/** Code, a table or a formula on a line of its own in a text's Markdown: too wide for the screen, it scrolls by itself. */
const WIDE_PART = /^[ \t>]*(?:```|~~~|\|)|-[ \t]*\|[ \t]*:?-|\$\$/m;

/**
 * Whether a swipe that began on `on` is the page's own: not one in a sheet, whose touches reach the app's root as the
 * page's do and which has nothing to go back to, nor one in what scrolls sideways itself (a file's long lines) or may
 * without saying so to the app: a text's wide parts, and a figure, which is a web page (`dom`).
 */
export function touchedPage(on: TouchedElement | null | undefined): boolean {
  for (let at = on ?? null; at !== null; at = at.return) {
    const { onRequestClose, horizontal, markdown, dom } = at.memoizedProps ?? {};
    if (typeof onRequestClose === "function" || horizontal === true || dom !== undefined)
      return false;
    if (typeof markdown === "string" && WIDE_PART.test(markdown)) return false;
  }
  return true;
}

/** Where on the screen a finger went down, in tenths of it: what a tap on something without a name is told by. */
export function touchedPlace(
  x: number,
  y: number,
  screen: { readonly width: number; readonly height: number },
): string {
  const tenths = (part: number, whole: number): number => Math.round((part / whole) * 10) * 10;
  return `at ${tenths(x, screen.width)}%, ${tenths(y, screen.height)}%`;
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
