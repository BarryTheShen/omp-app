/**
 * Stand-ins for React Native's views that measure as `screen` says: enough of them to draw the whole list
 * (`wholeList.ts`). The scroll view goes where it is sent, and along with the list's anchor, as iOS moves it for
 * `maintainVisibleContentPosition`.
 */
import {
  createElement,
  forwardRef,
  type ReactNode,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
} from "react";

/** A phone's screen, with the list over all of it. */
export const screen = {
  width: 402,
  height: 874,
  /** The height of the list's header, and of a row by its key. */
  header: 0,
  heightOf: (_key: string): number => 50,
  /** The height of the list's footer. */
  foot: 0,
  /** How high the list last drew its rows, together, with the room it keeps over the first (`over`). */
  rows: 0,
  over: 0,
  /** How far the scroll view stands from its top. */
  offset: 0,
  /** A glide of the scroll view, for as many pictures more. */
  glide: null as { readonly to: number; readonly pictures: number } | null,
  onScroll: undefined as ((event: unknown) => void) | undefined,
  /** iOS is at work on something else: what the list asks of it waits (`iosIsFree`). */
  busy: false,
  /** What is asked for once the rows are there comes a picture after them. */
  late: false,
  /** The rows are to be seen. */
  shown: false,
  /** iOS was asked to scroll, and tells where it is. */
  answers: false,
};

/** The list as React drew it last. iOS goes straight to that, over all it was not free for. */
const tree = { anchor: 0, rows: 0, over: 0, shown: false, start: 0 };
/** Where the list's anchor is on the screen, and the start it was given last. */
let anchored = 0;
let started = 0;
let waiting: (() => void)[] = [];
let forNextPicture: (() => void)[] = [];
const ofIos = (work: () => void): void => {
  if (screen.busy) waiting.push(work);
  else work();
};
const asked = (work: () => void): void => {
  if (screen.late) forNextPicture.push(work);
  else ofIos(work);
};
const mount = (): void => {
  if (tree.start !== started) screen.offset = tree.start;
  started = tree.start;
  screen.offset += tree.anchor - anchored;
  anchored = tree.anchor;
  screen.rows = tree.rows;
  screen.over = tree.over;
  screen.shown = tree.shown;
};
/** iOS does all that waited, in the order it was asked for. */
export const iosIsFree = (): void => {
  screen.busy = false;
  const work = waiting;
  waiting = [];
  for (const one of work) one();
};

/** iOS's own glide, 0.3 seconds. */
const GLIDE_PICTURES = 19;

/** Nothing scrolls past the last row. */
export const scrollTo = (offset: number): void => {
  const furthest = Math.max(0, screen.header + screen.rows + screen.foot - screen.height);
  screen.offset = Math.max(0, Math.min(furthest, offset));
};

/** The screen's next picture. */
export const nextPicture = (): void => {
  const work = forNextPicture;
  forNextPicture = [];
  for (const one of work) ofIos(one);
  if (screen.glide === null) return;
  const { to, pictures } = screen.glide;
  scrollTo(screen.offset + (to - screen.offset) / pictures);
  screen.glide = pictures > 1 ? { to, pictures: pictures - 1 } : null;
};

type Style = Readonly<Record<string, unknown>>;
const flat = (style: unknown): Style =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flat)) : ((style || {}) as Style);

/** What a view is to the list, by what the list gives it. */
function partOf(style: Style, index: number | undefined) {
  if (index !== undefined) return "row";
  if (style.overflow === "hidden") return "list";
  if (typeof style.top === "number" && style.top > 500_000) return "anchor";
  if ("marginTop" in style && style.height === 0) return "header's end";
  return "opacity" in style ? "rows" : "other";
}

interface ViewProps {
  readonly style?: unknown;
  readonly index?: number;
  readonly children?: ReactNode;
}
type Measured = (x: number, y: number, width: number, height: number) => void;

const View = forwardRef<unknown, ViewProps>(({ style: given, index, children }, ref) => {
  const style = flat(given);
  const part = partOf(style, index);
  const top = Number(style.top);
  const element = useRef<HTMLElement>(null);
  const isNew = useRef(true);
  useLayoutEffect(() => {
    if (part === "anchor") {
      tree.anchor = top;
      if (isNew.current) anchored = top;
      isNew.current = false;
    } else if (part === "rows") {
      tree.over = Number(style.marginTop ?? 0);
      tree.rows = Number(style.height) + tree.over;
      tree.shown = style.opacity !== 0;
    } else return;
    ofIos(mount);
  });
  useImperativeHandle(ref, () => ({
    measureLayout: (_from: unknown, measured: Measured) => {
      if (part === "list") return measured(0, 0, screen.width, screen.height);
      if (part === "header's end") return measured(0, screen.header, screen.width, 0);
      const key = element.current?.querySelector("[data-key]")?.getAttribute("data-key");
      measured(0, 0, screen.width, key === undefined || key === null ? 0 : screen.heightOf(key));
    },
  }));
  const row = part === "row" ? { "data-row": "", "data-top": top } : {};
  return createElement("div", { ref: element, ...row }, children);
});

interface Asked {
  readonly x?: number;
  readonly y: number;
  readonly animated?: boolean;
}

interface ScrollProps {
  readonly onScroll?: (event: unknown) => void;
  /** Where it goes as it is given another, with all that is drawn then. */
  readonly contentOffset?: { readonly y: number };
  readonly children?: ReactNode;
}
const ScrollView = forwardRef<unknown, ScrollProps>((props, ref) => {
  const { onScroll, contentOffset, children } = props;
  screen.onScroll = onScroll;
  const isNew = useRef(true);
  useLayoutEffect(() => {
    tree.start = contentOffset?.y ?? 0;
    if (isNew.current) started = 0;
    isNew.current = false;
    ofIos(mount);
  });
  useImperativeHandle(ref, () => ({
    scrollTo: ({ x = 0, y, animated }: Asked) => {
      asked(() => {
        // One to where it is already is none (React Native's `scrollToOffset:`).
        if (x === 0 && y === screen.offset) return;
        screen.glide = animated === true ? { to: y, pictures: GLIDE_PICTURES } : null;
        if (screen.glide !== null) return;
        scrollTo(y);
        screen.answers = true;
      });
    },
    scrollToEnd: () => asked(() => scrollTo(Number.POSITIVE_INFINITY)),
  }));
  return createElement("div", null, children);
});

/** What `react-native` exports of them (`fakeReactNative.ts`). */
export const views = {
  View,
  ScrollView,
  RefreshControl: View,
  Animated: {
    View,
    ScrollView,
    Value: class {},
    createAnimatedComponent: (component: unknown) => component,
    event: (_moves: unknown, { listener }: { readonly listener: unknown }) => listener,
  },
};
