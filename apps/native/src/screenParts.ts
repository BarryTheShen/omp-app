/**
 * The parts on the screen, as React Native keeps them, in the form `misfits.ts` looks at: what each is, how it is set,
 * where it is, its words, and a name for its place by the app's own components.
 *
 * React Native 0.88 gives every view the reading half of a web page's tree (`childNodes`, `getBoundingClientRect`), and
 * React keeps for each what it was made by. Nothing here makes a view, or asks for one to be laid out.
 */
import type { Box, Part } from "./misfits";

type Props = Readonly<Record<string, unknown>>;

/** React's record of a part: what it is made by, and what it stands in. */
export interface Made {
  readonly type: unknown;
  readonly return: Made | null;
  readonly stateNode?: unknown;
}

/** A view of React Native's, as far as it is read here; its bare texts have no `tagName`. */
export interface ShownView {
  readonly tagName?: string;
  readonly childNodes: ArrayLike<ShownView>;
  readonly textContent: string | null;
  readonly __internalInstanceHandle?: Made;
  readonly getBoundingClientRect?: () => Box;
  /** Its place in the layout, in the part around it: what moves either is not in it, how far a list is scrolled is. */
  readonly offsetLeft?: number;
  readonly offsetTop?: number;
  readonly offsetParent?: ShownView | null;
}

const NOWHERE: Box = { x: 0, y: 0, width: 0, height: 0 };
const NONE: Props = {};
/** The places in the layout are whole points, one for each part around: this far off is rounding. */
const ROUNDED_PT = 6;

/** What every screen is made of, by React Native and the libraries the app uses: it says nothing about a place. */
const MATERIAL =
  /^(Text|TextImpl|View|Image|BaseImage|Pressable|ScrollView|TextInput|InternalTextInput|Modal|ModalImpl|Animated|Virtualized|Cell|List|Section|FlashList|RecyclerView|ViewHolder|Gesture|Wrap|Touchable|Context|SafeArea|Screen|RNS|Native|Stack|Drawer|Navigation|PreventRemove|Scene|Header|Frame|Ensure|Static|Theme|Locale|Linking|Portal|Fragment|Suspense|Svg|Symbol|Blur|Glass|App$|Connected$|Root)/;
/** How many of the app's own parts name a place. */
const MOST_NAMES = 4;

/** The name of the function or class a part is made by; null for a plain view. */
function nameOf(type: unknown): string | null {
  if (type === null || (typeof type !== "function" && typeof type !== "object")) return null;
  const { displayName, name, render, type: within } = type as Record<string, unknown>;
  for (const one of [displayName, name]) if (typeof one === "string" && one !== "") return one;
  return nameOf(render ?? within ?? null);
}

/** Where a part is: the app's own parts around it, the outermost first (`ChatPills › CountPill`). */
export function placeOf(made: Made | null | undefined): string {
  const names: string[] = [];
  for (let at = made ?? null; at !== null && names.length < MOST_NAMES; at = at.return) {
    const name = nameOf(at.type);
    if (name === null || !/^[A-Z]\w/.test(name) || MATERIAL.test(name) || name === names[0])
      continue;
    names.unshift(name);
  }
  return names.join(" › ").slice(-100);
}

/** How a part is set now: React changes this one record with each update, while what a view was made with grows old. */
function propsOf(made: Made | undefined): Props {
  const { canonical } = (made?.stateNode ?? {}) as { canonical?: { currentProps?: Props } };
  return canonical?.currentProps ?? NONE;
}

/** A style as one record, of the lists of lists the app writes. */
function flat(style: unknown): Props {
  if (Array.isArray(style)) return Object.assign({}, ...style.map(flat));
  return typeof style === "object" && style !== null ? (style as Props) : NONE;
}

/** How far a view stands from its place in the layout. */
function movedBy(view: ShownView, { x, y }: Box): number {
  let [left, top] = [0, 0];
  for (let at: ShownView | null | undefined = view; at != null; at = at.offsetParent) {
    left += at.offsetLeft ?? 0;
    top += at.offsetTop ?? 0;
  }
  return Math.hypot(x - left, y - top);
}

export function partOf(view: ShownView): Part {
  const made = view.__internalInstanceHandle;
  const props = propsOf(made);
  return {
    kind: (view.tagName ?? "").replace("RN:", ""),
    props,
    style: flat(props.style),
    box: () => view.getBoundingClientRect?.() ?? NOWHERE,
    moved: () => movedBy(view, view.getBoundingClientRect?.() ?? NOWHERE) > ROUNDED_PT,
    parts: () =>
      Array.from(view.childNodes).flatMap((one) =>
        one.tagName === undefined ? [] : [partOf(one)],
      ),
    words: () => view.textContent ?? "",
    place: () => placeOf(made),
  };
}

/** Everything the app shows, from one view of it; null before that view is up. */
export function screenOf(view: unknown): Part | null {
  const { ownerDocument } = (view ?? {}) as {
    ownerDocument?: { documentElement?: ShownView } | null;
  };
  const all = ownerDocument?.documentElement;
  return all === undefined ? null : partOf(all);
}
