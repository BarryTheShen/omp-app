/**
 * The ` ```ui ` language: the body of one component, written by the model. Optional statements first (`useState`,
 * `useMemo`, helpers), then markup, which starts at the first line beginning with `<` in column 0. Only the components of
 * {@link UI_COMPONENTS} exist: no HTML tags, no `style`, no imports, no network, no DOM.
 *
 * The program runs in a sandbox that never draws: it returns a {@link UiTree}, which each app draws with its own
 * components (so the theme, dark mode and the phone's layout come for free). Functions in props come back as numbered
 * handles; a reader's gesture is sent to the sandbox as a {@link UiCall}, and the sandbox answers with a new tree.
 */

/** The components a card may use, with the props each app understands (others are ignored). */
export const UI_COMPONENTS = {
  Card: ["title", "subtitle"],
  Grid: ["columns"],
  Row: ["gap", "align"],
  Box: ["gap"],
  Title: [],
  Text: ["muted", "size", "weight"],
  Badge: ["tone"],
  Stat: ["label", "value", "delta", "unit"],
  Progress: ["value", "max", "label"],
  Table: ["columns", "rows"],
  List: ["items", "ordered"],
  KeyValue: ["items"],
  Steps: ["items", "current"],
  Flow: ["items"],
  Callout: ["tone", "title"],
  Chart: ["kind", "labels", "series", "unit"],
  Sparkline: ["values"],
  Slider: ["label", "value", "min", "max", "step", "onChange", "unit"],
  Toggle: ["label", "value", "onChange"],
  Select: ["label", "value", "options", "onChange"],
  Segmented: ["value", "options", "onChange"],
  Input: ["label", "value", "placeholder", "onChange"],
  Button: ["label", "onPress", "tone"],
  Equation: ["tex", "display"],
  Code: ["text", "language"],
  Icon: ["name"],
} as const;

export type UiComponent = keyof typeof UI_COMPONENTS;

export function isUiComponent(name: string): name is UiComponent {
  return Object.hasOwn(UI_COMPONENTS, name);
}

/** A handle standing for a function of the card's program; calling it is a {@link UiCall}. */
export interface UiHandle {
  $handle: number;
}

export type UiProp =
  | string
  | number
  | boolean
  | null
  | UiHandle
  | UiProp[]
  | { [key: string]: UiProp };

/** What the sandbox returns: text, or an element of the closed list (or an unknown name, drawn as a chip). */
export type UiTree = string | UiElement;

export interface UiElement {
  type: string;
  props: Record<string, UiProp>;
  children: UiTree[];
}

/** A reader's gesture on a card, sent to its sandbox: call handle `handle` with `args`. */
export interface UiCall {
  handle: number;
  args: UiProp[];
}

/** What a sandbox answers. */
export type UiReply =
  | { kind: "tree"; tree: UiTree }
  | { kind: "error"; message: string }
  /** A side effect the card asks for; the app runs it only for the reader's latest gesture on that card, once. */
  | { kind: "effect"; effect: "send" | "copy" | "open"; value: string };

/** Splits a ` ```ui ` body into its statements and its markup (from the first line starting with `<`). */
export function splitUi(source: string): { statements: string; markup: string } {
  let at = 0;
  while (at < source.length) {
    if (source[at] === "<") return { statements: source.slice(0, at), markup: source.slice(at) };
    const next = source.indexOf("\n", at);
    if (next === -1) break;
    at = next + 1;
  }
  return { statements: source, markup: "" };
}

/**
 * The components a body names so far, in order of first use, for the "Building…" card while it streams. Read by
 * `indexOf` over `<` (capped at 64 names).
 */
export function uiComponentsNamed(source: string): string[] {
  const names: string[] = [];
  let at = source.indexOf("<");
  while (at !== -1 && names.length < 64) {
    let end = at + 1;
    while (end < source.length && /[A-Za-z0-9]/.test(source[end] ?? "")) end++;
    const name = source.slice(at + 1, end);
    if (name && /^[A-Z]/.test(name) && !names.includes(name)) names.push(name);
    at = source.indexOf("<", end);
  }
  return names;
}

/** Whether `value` is a handle. */
export function isUiHandle(value: unknown): value is UiHandle {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { $handle?: unknown }).$handle === "number"
  );
}

/** More elements or levels than this is no card: drawing it would hold the page. */
const TREE_ELEMENTS_MAX = 5_000;
const TREE_LEVELS_MAX = 64;

/** Whether what a card's sandbox sent is a tree an app can draw: its program is the model's, and can post anything. */
export function isUiTree(value: unknown): value is UiTree {
  let left = TREE_ELEMENTS_MAX;
  const isTree = (part: unknown, level: number): boolean => {
    if (typeof part === "string") return true;
    if (typeof part !== "object" || part === null || level > TREE_LEVELS_MAX) return false;
    left -= 1;
    const { type, props, children } = part as Partial<Record<keyof UiElement, unknown>>;
    return (
      left >= 0 &&
      typeof type === "string" &&
      typeof props === "object" &&
      props !== null &&
      Array.isArray(children) &&
      children.every((child) => isTree(child, level + 1))
    );
  };
  return isTree(value, 1);
}

/** The number of elements in a tree (for height estimates and the build-up's stagger). */
export function uiTreeSize(tree: UiTree): number {
  if (typeof tree === "string") return 0;
  let size = 1;
  for (const child of tree.children) size += uiTreeSize(child);
  return size;
}
