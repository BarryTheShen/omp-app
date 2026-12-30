/**
 * An iPhone for the whole chat screen (`cases.ts`), after React Native's own source: what React drew is on the screen a
 * picture later, all of it at once and in order with what the app asks of the scroll view (`MountingCoordinator`,
 * `RCTMountingManager`); a list whose content gets shorter is cut to its lowest place first and moved along with its
 * anchor after, by no less than half a point (`RCTScrollViewComponentView`); the end of a momentum is told after a scroll
 * of the app's own as well. And iOS tells of a scroll a picture late.
 */
import { mock } from "bun:test";
import {
  createElement,
  forwardRef,
  type ReactNode,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";

export interface ShownRow {
  readonly key: string;
  readonly top: number;
  readonly height: number;
}
/** What React drew, as far as the list goes. */
interface Tree {
  readonly list: string;
  readonly start: number;
  readonly anchor: number;
  /** Where the rows begin and end, and how high all that scrolls is. */
  readonly first: number;
  readonly rowsEnd: number;
  readonly content: number;
  readonly rows: readonly ShownRow[];
}
type Told = (event: unknown, height?: number) => void;

const VIEW = { width: 402, height: 874 };
/** iOS's own glide, 0.3 seconds, and what a flick keeps of its speed from one picture to the next. */
const GLIDE_PICTURES = 19;
const KEEPS = 0.94;

export const phone = {
  /** The page React draws to. */
  page: null as HTMLElement | null,
  offset: 0,
  on: null as Tree | null,
  finger: null as number | null,
  momentum: 0,
};
/** A size of type: iOS draws all text in it at once, and tells the app of it on its own. */
const typeSize = () => {
  const hears = new Set<() => void>();
  let size = 1;
  return {
    is: (now: number) => {
      size = now;
      for (const hear of hears) hear();
    },
    use: () =>
      useSyncExternalStore(
        (hear) => {
          hears.add(hear);
          return () => hears.delete(hear);
        },
        () => size,
      ),
  };
};
export const type = { drawn: typeSize(), told: typeSize() };
let glide: { readonly to: number; readonly pictures: number } | null = null;
/** React Native takes the reader to have the list: content that gets shorter leaves it where it is. */
let byReader = false;
let drawn: Tree | null = null;
let asked: (() => void)[] = [];
let events: (() => void)[] = [];
let list: Readonly<Record<string, Told | undefined>> = {};
const layouts = new Set<() => void>();

const lowest = (): number => Math.max(0, (phone.on?.content ?? 0) - VIEW.height);
const tell = (name: string): void => {
  const nativeEvent = {
    contentOffset: { x: 0, y: phone.offset },
    contentSize: { width: VIEW.width, height: phone.on?.content ?? 0 },
    layoutMeasurement: VIEW,
    velocity: { x: 0, y: phone.momentum / 16 },
  };
  events.push(() => list[name]?.({ nativeEvent }));
};
const goTo = (y: number): void => {
  if (y === phone.offset) return;
  phone.offset = y;
  tell("onScroll");
};

const numberOf = (value: string | undefined): number => Number(value ?? 0);
/** How high a view is: as it says, or as high as what is in it. */
function heightOf(element: HTMLElement): number {
  const { height, padding, floats } = element.dataset;
  if (floats !== undefined) return 0;
  if (height !== undefined) return numberOf(height);
  let sum = numberOf(padding);
  for (const child of element.children) sum += heightOf(child as HTMLElement);
  return sum;
}
function treeNow(): Tree | null {
  const scroll = phone.page?.querySelector<HTMLElement>("[data-scroll]") ?? null;
  if (scroll === null) return null;
  let [content, first, rowsEnd, anchor] = [0, 0, 0, 0];
  let rows: readonly ShownRow[] = [];
  for (const part of scroll.children as unknown as Iterable<HTMLElement>) {
    if (part.dataset.part === "anchor") anchor = numberOf(part.dataset.top);
    if (part.dataset.part === "rows") {
      first = content + numberOf(part.dataset.over);
      content = first;
      rows = [...part.querySelectorAll<HTMLElement>("[data-part=row]")].flatMap((row) => {
        const key = row.querySelector<HTMLElement>("[data-key]")?.dataset.key;
        const top = numberOf(row.dataset.top);
        return key === undefined ? [] : [{ key, top, height: heightOf(row) }];
      });
    }
    content += heightOf(part);
    if (part.dataset.part === "rows") rowsEnd = content;
  }
  const { scroll: name = "", start } = scroll.dataset;
  return { list: name, start: numberOf(start), anchor, first, rowsEnd, content, rows };
}
const mount = (): void => {
  const [was, now] = [phone.on, drawn];
  if (now === was) return;
  phone.on = now;
  if (now === null || was?.list !== now.list) {
    [phone.offset, phone.finger, phone.momentum, glide, byReader] = [0, null, 0, null, false];
    if (now !== null) goTo(now.start);
    return;
  }
  if (now.start !== was.start) goTo(now.start);
  if (now.content < was.content && !byReader && phone.offset > lowest()) goTo(lowest());
  const by = now.anchor - was.anchor;
  if (Math.abs(by) > 0.5) goTo(phone.offset + by);
};
/** React is done with a piece of work: iOS gets what it drew. */
export function drew(): void {
  for (const look of layouts) look();
  const now = treeNow();
  if (JSON.stringify(now) === JSON.stringify(drawn)) return;
  const taller = now !== null && now.content !== drawn?.content ? now.content : null;
  drawn = now;
  asked.push(mount);
  if (taller !== null) events.push(() => list.onContentSizeChange?.(VIEW.width, taller));
}

export function touches(by: number): void {
  glide = null;
  phone.momentum = 0;
  phone.finger = by;
  tell("onScrollBeginDrag");
  byReader = true;
}
/** The finger lets go of the list, which goes on at `flick` points a picture. */
export function letsGo(flick: number): void {
  phone.finger = null;
  phone.momentum = flick;
  tell("onScrollEndDrag");
  if (flick === 0) byReader = false;
}
/** The next picture: iOS does what it was asked for, and moves what moves. */
export function nextPicture(): void {
  const work = asked;
  asked = [];
  for (const one of work) one();
  if (phone.on === null) return;
  const within = (y: number) => Math.max(0, Math.min(Math.max(lowest(), phone.offset), y));
  if (phone.finger !== null) goTo(within(phone.offset + phone.finger));
  else if (phone.momentum !== 0) {
    const from = phone.offset;
    goTo(within(from + phone.momentum));
    phone.momentum *= KEEPS;
    if (phone.offset !== from && Math.abs(phone.momentum) >= 1) return;
    phone.momentum = 0;
    tell("onMomentumScrollEnd");
    byReader = false;
  } else if (glide !== null) {
    const { to, pictures } = glide;
    goTo(phone.offset + (to - phone.offset) / pictures);
    glide = pictures > 1 ? { to, pictures: pictures - 1 } : null;
    if (glide === null) tell("onMomentumScrollEnd");
  }
}
/** iOS tells the app of all that was. */
export function tells(): void {
  const told = events;
  events = [];
  for (const one of told) one();
}
/** The rows on the screen, each where it stands there. */
export const seen = (): readonly ShownRow[] =>
  (phone.on?.rows ?? [])
    .map((row) => ({ ...row, top: (phone.on?.first ?? 0) + row.top - phone.offset }))
    .filter(({ top, height }) => top < VIEW.height && top + height > 0)
    .sort((one, other) => one.top - other.top);
/** The most of the screen in one piece where a row belongs and none is drawn. */
export const empty = (): number => {
  if (phone.on === null) return 0;
  const { first, rowsEnd } = phone.on;
  const until = Math.min(VIEW.height, rowsEnd - phone.offset);
  let [most, from] = [0, Math.max(0, first - phone.offset)];
  for (const { top, height } of seen()) {
    most = Math.max(most, top - from);
    from = Math.max(from, top + height);
  }
  return Math.round(Math.max(most, until - from));
};
/** How far the end of the chat is below the screen; less than 0: how much of the screen is under it. */
export const below = (): number => lowest() - phone.offset;

type Style = Readonly<Record<string, unknown>>;
const flat = (style: unknown): Style =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : ((style || {}) as Style);
/** What a view is to the list, by what the list gives it. */
function partOf(style: Style, index: number | undefined) {
  if (index !== undefined) return "row";
  if (typeof style.top === "number" && style.top > 500_000) return "anchor";
  return "marginTop" in style && "opacity" in style ? "rows" : undefined;
}
interface ViewProps {
  readonly style?: unknown;
  readonly index?: number;
  readonly onLayout?: Told;
  /** A row of the chat: its key. */
  readonly rowKey?: string;
  readonly children?: ReactNode;
}
type Measured = (x: number, y: number, width: number, height: number) => void;
export const View = forwardRef<unknown, ViewProps>((props, ref) => {
  const { index, onLayout, rowKey, children } = props;
  const style = flat(props.style);
  const element = useRef<HTMLDivElement>(null);
  const hears = useRef(onLayout);
  hears.current = onLayout;
  const isList = style.overflow === "hidden";
  useLayoutEffect(() => {
    let was = -1;
    const look = () => {
      const now = element.current;
      if (now === null || hears.current === undefined) return;
      const height = isList ? VIEW.height : heightOf(now);
      if (height === was) return;
      was = height;
      events.push(() => {
        const layout = { x: 0, y: 0, width: VIEW.width, height };
        if (element.current !== null) hears.current?.({ nativeEvent: { layout } });
      });
    };
    layouts.add(look);
    return () => {
      layouts.delete(look);
    };
  }, [isList]);
  useImperativeHandle(ref, () => ({
    element,
    getBoundingClientRect: () => ({
      height: element.current === null ? 0 : heightOf(element.current),
    }),
    measureLayout: (from: { readonly element: typeof element }, measured: Measured) => {
      const now = element.current;
      if (now === null || isList) return measured(0, 0, VIEW.width, VIEW.height);
      let y = 0;
      if (from.element.current?.contains(now) === true)
        for (let at = now.previousElementSibling; at !== null; at = at.previousElementSibling)
          y += heightOf(at as HTMLElement);
      measured(0, y, VIEW.width, heightOf(now));
    },
  }));
  const say = (value: unknown) => (typeof value === "number" ? value : undefined);
  const part = partOf(style, index);
  return createElement(
    "div",
    {
      ref: element,
      "data-part": part,
      "data-key": rowKey,
      "data-top": say(style.top),
      "data-height": say(style.height),
      "data-padding": say(style.paddingTop),
      "data-over": say(style.marginTop),
      "data-floats": style.position === "absolute" && part !== "row" ? "" : undefined,
    },
    children,
  );
});

interface ScrollProps {
  readonly contentOffset?: { readonly y: number };
  readonly children?: ReactNode;
}
interface Asked {
  readonly y: number;
  readonly animated?: boolean;
}
let lists = 0;
export const ScrollView = forwardRef<unknown, ScrollProps>((props, ref) => {
  const name = useRef("");
  if (name.current === "") name.current = `list ${++lists}`;
  useLayoutEffect(() => {
    list = props as typeof list;
  });
  useImperativeHandle(ref, () => {
    const scroll = (to: () => number, animated = false) => {
      // What was drawn before is there before.
      drew();
      asked.push(() => {
        const y = Math.max(0, Math.min(lowest(), to()));
        phone.momentum = 0;
        glide = animated ? { to: y, pictures: GLIDE_PICTURES } : null;
        if (animated || y === phone.offset) return;
        goTo(y);
        tell("onMomentumScrollEnd");
      });
    };
    return {
      scrollTo: ({ y, animated }: Asked) => scroll(() => y, animated),
      scrollToEnd: ({ animated }: Partial<Asked> = {}) => scroll(lowest, animated),
    };
  }, []);
  const { contentOffset, children } = props;
  return createElement(
    "div",
    { "data-scroll": name.current, "data-start": contentOffset?.y ?? 0 },
    children,
  );
});

const nothing = () => null;
const watches = () => ({ remove: () => {} });
/** What the screen's `Pressable`s do, by their labels. */
export const buttons = new Map<string, () => void>();
interface Button {
  readonly accessibilityLabel?: string;
  readonly onPress?: () => void;
}
mock.module("react-native", () => ({
  View,
  ScrollView,
  Text: nothing,
  ActivityIndicator: nothing,
  RefreshControl: nothing,
  Pressable: ({ accessibilityLabel = "", onPress = () => {} }: Button) => {
    buttons.set(accessibilityLabel, onPress);
    return null;
  },
  Animated: {
    View,
    ScrollView,
    Value: class {},
    createAnimatedComponent: (component: unknown) => component,
    event: (_moves: unknown, { listener }: { readonly listener: unknown }) => listener,
  },
  Alert: {},
  AppState: { currentState: "active", addEventListener: watches },
  Dimensions: { get: () => VIEW, addEventListener: watches },
  I18nManager: { isRTL: false },
  Keyboard: { addListener: watches, dismiss: () => {} },
  PixelRatio: {
    getPixelSizeForLayoutSize: (points: number) => Math.round(points * 3),
    roundToNearestPixel: (points: number) => Math.round(points * 3) / 3,
  },
  Platform: { OS: "ios", select: (of: { readonly ios: unknown }) => of.ios },
  StyleSheet: { create: (styles: unknown) => styles, flatten: flat, absoluteFill: {} },
  useWindowDimensions: () => ({ ...VIEW, fontScale: type.told.use() }),
}));
