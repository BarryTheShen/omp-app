/**
 * The whole of FlashList with our patch, drawn by React in a page: its rows and where they stand on the screen, as older
 * ones land, the reader scrolls, and React drops a render.
 */
import { jest } from "bun:test";
// @ts-expect-error jsdom carries no types here.
import { JSDOM } from "jsdom";
import { act, createElement, Suspense, startTransition, use } from "react";
import "./fakeReactNative";
import { nextPicture, screen, scrollTo } from "./fakeViews";

export interface Row {
  readonly key: string;
}
type Props = { readonly data: readonly Row[] } & Readonly<Record<string, unknown>>;

/** What the scroll view says of itself with each scroll: how far it stands from its top, and how high all in it is. */
export interface Place {
  readonly y: number;
  readonly content: number;
}

const FRAME_MS = 16;
/** So many points a frame: a quick finger. */
const STEP = 300;

/** The page React draws in, with timers a test moves on. Closed, it leaves nothing to the tests after it. */
export function openPage(): { close(): void } {
  const { window } = new JSDOM("<!doctype html><body></body>");
  const globals = {
    window,
    document: window.document,
    IS_REACT_ACT_ENVIRONMENT: true,
    requestAnimationFrame: (run: () => void) => setTimeout(run, FRAME_MS),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
  };
  const before = Object.getOwnPropertyDescriptors(globalThis);
  Object.assign(globalThis, globals);
  jest.useFakeTimers();
  return {
    close() {
      jest.useRealTimers();
      for (const name of Object.keys(globals)) {
        const was = before[name as keyof typeof before];
        if (was === undefined) delete (globalThis as Record<string, unknown>)[name];
        else Object.defineProperty(globalThis, name, was);
      }
    },
  };
}

/** Something beside the list that is never ready to be drawn. */
const never = new Promise<never>(() => {});
const NeverReady = () => use(never);

/** Draws the list, and gives it `settles` ms to come to rest. */
export async function wholeList(
  at: {
    readonly header: number;
    readonly foot?: number;
    readonly heightOf: (key: string) => number;
    /** What the list asks of iOS comes a picture after its rows. */
    readonly late?: boolean;
  },
  first: Props,
  settles = 500,
) {
  Object.assign(screen, {
    rows: 0,
    over: 0,
    offset: 0,
    foot: 0,
    glide: null,
    busy: false,
    late: false,
    shown: false,
    answers: false,
    ...at,
  });
  const dist = "../node_modules/@shopify/flash-list/dist";
  const { PlatformConfig } = await import(`${dist}/native/config/PlatformHelper.js`);
  PlatformConfig.supportsOffsetCorrection = true;
  const { RecyclerView } = await import(`${dist}/recyclerview/RecyclerView.js`);
  // @ts-expect-error react-dom carries no types here.
  const { createRoot } = await import("react-dom/client");
  const page = document.createElement("div");
  const root = createRoot(page);
  let props = first;
  /** The keys of the rows drawn since they were last asked for. */
  let drawn: string[] = [];
  const renderItem = ({ item }: { readonly item: Row }) => {
    drawn.push(item.key);
    return createElement("i", { "data-key": item.key });
  };
  const keyExtractor = (row: Row) => row.key;
  const drawing = (shown: Props, ready: boolean) =>
    createElement(
      Suspense,
      { fallback: null },
      createElement(RecyclerView, { keyExtractor, renderItem, ...shown }),
      ready ? null : createElement(NeverReady),
    );
  let told = 0;
  const tell = (place: Place = list.place()) =>
    act(async () => {
      told = place.y;
      screen.answers = false;
      screen.onScroll?.({
        nativeEvent: {
          contentOffset: { x: 0, y: place.y },
          contentSize: { width: screen.width, height: place.content },
          layoutMeasurement: { width: screen.width, height: screen.height },
        },
      });
    });
  const list = {
    place: (): Place => ({
      y: screen.offset,
      content: screen.header + screen.rows + screen.foot,
    }),
    /** The list hears of a scroll, which may have been told of where the scroll view was before. */
    tell,
    draw: (changes: Partial<Props>) =>
      act(async () => {
        props = { ...props, ...changes };
        root.render(drawing(props, true));
      }),
    /** React begins to draw the list with these, finds something beside it not ready, and drops it all. */
    drawInVain: (changes: Partial<Props>) =>
      act(async () => startTransition(() => root.render(drawing({ ...props, ...changes }, false)))),
    /** Time goes by, and iOS tells of nothing. */
    passes: () => act(async () => jest.advanceTimersByTime(FRAME_MS)),
    /** Time goes by; the list hears where its scroll view went meanwhile. `seen`: each picture, before it does. */
    async wait(ms: number, seen?: () => void) {
      for (let gone = 0; gone < ms; gone += FRAME_MS) {
        nextPicture();
        seen?.();
        await act(async () => jest.advanceTimersByTime(FRAME_MS));
        if (screen.offset !== told || screen.answers) await tell();
      }
    },
    /** The reader scrolls there, frame by frame, and on when rows measured on the way moved the list meanwhile. */
    async scroll(to: number) {
      for (let rested = Number.NaN; screen.offset !== rested; ) {
        rested = screen.offset;
        for (let last = Number.NaN; screen.offset !== to && screen.offset !== last; ) {
          last = screen.offset;
          scrollTo(last + Math.max(-STEP, Math.min(STEP, to - last)));
          await tell();
          await list.wait(FRAME_MS);
        }
        await list.wait(400);
      }
    },
    drawn: () => {
      const keys = drawn;
      drawn = [];
      return keys;
    },
    /** The rows on the screen, from its top: each with the place its top stands at. */
    onScreen: () =>
      list
        .views()
        .filter(({ key, top }) => top < screen.height && top + screen.heightOf(key) > 0)
        .sort((a, b) => a.top - b.top),
    /** All rows it has views of, those out of sight too, in no order. */
    views: () =>
      [...page.querySelectorAll("[data-row]")].map((row) => ({
        key: row.querySelector("[data-key]")?.getAttribute("data-key") ?? "",
        top: screen.header + screen.over + Number(row.getAttribute("data-top")) - screen.offset,
      })),
    /** The longest stretch of the screen where a row belongs and none is drawn. */
    empty: () => {
      let drawnTo = Math.max(0, screen.header + screen.over - screen.offset);
      const end = Math.min(screen.height, screen.header + screen.rows - screen.offset);
      let most = 0;
      for (const { key, top } of list.onScreen()) {
        most = Math.max(most, top - drawnTo);
        drawnTo = Math.max(drawnTo, top + screen.heightOf(key));
      }
      return Math.max(most, end - drawnTo);
    },
    close: () => act(async () => root.unmount()),
  };
  await list.draw({});
  await list.wait(settles);
  return list;
}
