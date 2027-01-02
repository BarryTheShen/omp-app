import type { AppClient } from "@omp-app/client";
import type { SessionEntry, ToolResultMessage } from "@omp-app/contracts/chat";
import { noModelOf, type SignedOut, signedOutOf } from "@omp-app/contracts/chat-host";
import {
  defaultRangeExtractor,
  elementScroll,
  useVirtualizer,
  type VirtualItem,
  type Virtualizer,
} from "@tanstack/react-virtual";
import { ArrowDown, LoaderCircle } from "lucide-react";
import {
  memo,
  type ReactNode,
  type RefObject,
  use,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { LiteContext } from "../lite/LiteContext";
import { useDrawn, useRowDrawn } from "../perf/drawn";
import { type TopState, useFollowTrace, useHoldTrace, useTopTrace } from "../perf/followTrace";
import { noteScrollWrite } from "../perf/scrollTrace";
import { useStillness } from "../perf/stillness";
import { useWaitProbe } from "../perf/waits";
import { usePhone } from "../phone";
import { ReadLine } from "../readLine";
import { SCROLL_KEYS, ScrollUnderWay, writesIn } from "../scrollUnderWay";
import { ToolCard } from "../vendor/collab-web/components/transcript/ToolCard";
import {
  AssistantBody,
  EntryRow,
  Row,
} from "../vendor/collab-web/components/transcript/Transcript";
import type { ActiveTool } from "../vendor/collab-web/lib/types";
import type { ToolRenderHost } from "../vendor/collab-web/tool-render/types";
import { EndRoom } from "./endRoom";
import { FailureRow } from "./FailureRow";
import { useGroupTools } from "./groupTools";
import type { Lacks } from "./harness";
import { MessageActions } from "./MessageActions";
import { NoModelRow } from "./NoModelRow";
import { ReadingPlaces } from "./readingPlaces";
import { replyOf, rowAt, type TranscriptRow, toolResults } from "./rows";
import { NoticeRow, ShellBlock } from "./ShellBlock";
import { SignedOutRow } from "./SignedOutRow";
import type { ChatSnapshot } from "./store";
import { ToolGroup } from "./ToolGroup";
import { readsSame, TranscriptRows } from "./transcriptRows";
import { userText } from "./userText";

/**
 * A first guess at a row's height; every row is measured once drawn. A guess too large is harmless at the end, where the
 * view stops at the real end; one too small leaves the view short of it, as near the end counts as at it (`AT_END_PX`).
 */
const ESTIMATED_ROW_PX = 72;

/** The mean height of the rows measured so far, or nothing before any is. */
function meanHeight(
  rows: readonly TranscriptRow[],
  sizes: ReadonlyMap<unknown, number>,
): number | undefined {
  let total = 0;
  let count = 0;
  for (const row of rows) {
    const size = sizes.get(row.key);
    if (size === undefined) continue;
    total += size;
    count += 1;
  }
  return count === 0 ? undefined : Math.round(total / count);
}

/**
 * The height a row not measured yet starts at, kept until it is measured. A row of an older window put in front starts at
 * the mean height of the rows measured, so that it takes about the room it will be drawn in (`spareFor`); its guess stays
 * its own, as one that changed would move the rows below it. Any other row starts at the guess. `measured` is TanStack's
 * size cache as of the last render.
 */
function useFirstHeights(
  rows: readonly TranscriptRow[],
  measured: RefObject<ReadonlyMap<unknown, number>>,
): (index: number) => number {
  const last = useRef<{ rows: readonly TranscriptRow[]; first: string | undefined } | null>(null);
  const inherited = useRef(new Map<string, number>());
  if (last.current?.rows !== rows) {
    const now = new Set(rows.map((row) => row.key));
    const oldFirst = last.current?.first;
    const at = oldFirst === undefined ? -1 : rows.findIndex((row) => row.key === oldFirst);
    const mean = at > 0 ? meanHeight(rows, measured.current) : undefined;
    if (mean !== undefined)
      for (const row of rows.slice(0, at))
        if (!measured.current.has(row.key)) inherited.current.set(row.key, mean);
    for (const key of [...inherited.current.keys()])
      if (!now.has(key) || measured.current.has(key)) inherited.current.delete(key);
    last.current = { rows, first: rows[0]?.key };
  }
  return (index) => {
    const row = rows[index];
    return (row === undefined ? undefined : inherited.current.get(row.key)) ?? ESTIMATED_ROW_PX;
  };
}

/**
 * Which resized rows move the scroll position with them, so that the line being read stays where it is. TanStack's
 * rule, read against the layout as it is now:
 * - A row measured for the first time moves it when the row starts above the top of the view: its estimate was wrong
 *   above the line being read. That includes a row across the top edge: older entries that land while the first row is
 *   read put a new row in the space above it, and its height pushed the first row down by the difference (165 px).
 * - A row measured again moves it only when it lies wholly above the view: a row across the top edge changed below the
 *   part being read. TanStack leaves this out while the reader scrolls up, as its write would break the scroll; here it
 *   waits for the scroll's end (`useHoldCorrectionsWhileReading`). Left out, the text jumped at one row after another once
 *   the chat's width had changed (a side panel opened), at each picture that got its size, and at a step folded since
 *   (up to 144 px a row, 2026-12-24).
 *
 * TanStack reads the row's place from a cache that an earlier row in the same batch of measurements may have made stale
 * (its correction moved the scroll position and the rows after it), which moved the line read by 332 px in WebKit.
 * Here `getVirtualItems()` rebuilds the places first; `measurementsCache` then holds the layout's places, as
 * `scrollOffset` is one (the drawn places differ while a correction is held: each row shifted back by the held amount).
 */
export function movesView(
  item: VirtualItem,
  _delta: number,
  instance: Virtualizer<HTMLDivElement, Element>,
): boolean {
  instance.getVirtualItems();
  const row = instance.measurementsCache[item.index] ?? item;
  const top = instance.scrollOffset ?? 0;
  if (!instance.itemSizeCache.has(item.key)) return row.start < top;
  return row.end <= top;
}

/** What TanStack does with a correction: writes it, or holds it while nothing can be written (`_canWriteScroll`). */
interface CorrectionInternals {
  applyScrollAdjustment?: (delta: number) => boolean;
  _awaitingCommandReadBack?: () => boolean;
  /** Set while the page's notice of changed rows is gone through: with `sync`, the rows are drawn in the same frame. */
  _resizeBatch?: { sync: boolean } | null;
}

/**
 * Keeps the line that is read where it is when something over it changes its height within its own row: a diagram that is
 * drawn or a card that answers, further up in a long reply. `movesView` leaves such a row alone, as it may as well have
 * changed under the line, and WebKitGTK (the desktop window's engine) then moved the text by all of it. The line is found
 * when the reader scrolls or presses, before anything changes (`ReadLine`), and asked how far it went when its row is
 * measured again. The browser's own anchoring is off (`.tl-scroll`): it would do the same a second time, and in WebKit a
 * frame late. Returns how much of a row's change stands over the line.
 */
function useLineInRow(
  scrollRef: RefObject<HTMLDivElement | null>,
  instance: Virtualizer<HTMLDivElement, Element>,
): {
  readonly grown: (item: VirtualItem) => number;
  /** Notes the position just written for the line. */
  readonly wrote: () => void;
  /** Finds the line once its row is on the screen, where none was found yet. */
  readonly shown: () => void;
  /** Finds it to the letter once the list rests. */
  readonly rested: () => void;
} {
  const read = useRef<{
    readonly key: VirtualItem["key"];
    readonly row: Element;
    readonly line: ReadLine;
  } | null>(null);
  /** What the list's position, whole pixels, left of the line's way. */
  const rest = useRef(0);
  /** The position as written for the line: its scroll is not the reader's. */
  const written = useRef(Number.NaN);
  /** The line is to be found anew once the list has heard of its row's change. */
  const later = useRef(false);
  /** The row changed in the very frame the reader scrolls in: the list has yet to hear of it, and by how much from the line. */
  const unheard = useRef<() => boolean>(() => false);
  unheard.current = () => {
    const row = read.current?.row;
    return (
      row instanceof HTMLElement &&
      row.isConnected &&
      Math.abs(row.offsetHeight - (instance.itemSizeCache.get(read.current?.key ?? "") ?? 0)) > 1
    );
  };
  /** `passing`: as the list scrolls on, which takes less than the line itself (`ReadLine.in`). */
  const look = useRef<(passing: boolean) => void>(() => undefined);
  look.current = (passing) => {
    later.current = false;
    read.current = null;
    rest.current = 0;
    const element = scrollRef.current;
    if (element === null || element.clientHeight === 0) return;
    const top = instance.scrollOffset ?? 0;
    const item = instance.getVirtualItemForOffset(top);
    const row = item === undefined ? undefined : instance.elementsCache.get(item.key);
    if (item === undefined || row === undefined || !row.isConnected || item.start >= top) return;
    const line = ReadLine.in(
      row,
      element.getBoundingClientRect().top,
      row.getBoundingClientRect().top,
      passing,
    );
    if (line !== null) read.current = { key: item.key, row, line };
  };
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element === null) return;
    if (
      typeof (instance as unknown as CorrectionInternals).applyScrollAdjustment !== "function" ||
      typeof (instance as unknown as CorrectionInternals)._awaitingCommandReadBack !== "function"
    )
      console.error(
        "TanStack Virtual has no applyScrollAdjustment: what is drawn late in a long reply moves its text again.",
      );
    const stop = new AbortController();
    const quietly = { passive: true, signal: stop.signal } as const;
    element.addEventListener(
      "scroll",
      () => {
        if (element.scrollTop === written.current) return;
        if (!later.current && unheard.current()) later.current = true;
        else look.current(true);
      },
      quietly,
    );
    element.addEventListener("pointerdown", () => look.current(false), {
      ...quietly,
      capture: true,
    });
    return () => stop.abort();
  }, [scrollRef, instance]);
  return {
    grown: (item) => {
      const { start } = instance.measurementsCache[item.index] ?? item;
      if (start >= (instance.scrollOffset ?? 0)) return 0;
      const last = read.current;
      const moved =
        last?.key === item.key && last.row.isConnected
          ? last.line.moved(last.row.getBoundingClientRect().top)
          : null;
      if (moved === null) {
        look.current(true);
        return 0;
      }
      const grown = Math.round(moved + rest.current);
      rest.current += moved - grown;
      return grown;
    },
    wrote: () => {
      written.current = scrollRef.current?.scrollTop ?? Number.NaN;
    },
    shown: () => {
      if (read.current === null || (later.current && !unheard.current())) look.current(true);
    },
    rested: () => {
      if (!unheard.current()) look.current(false);
    },
  };
}

/** How near the end still counts as at the end: the list then follows new output. */
const AT_END_PX = 80;

/**
 * How far a reader's scroll up goes before it leaves the end. A touchpad's goes 2 to 12 px at a time: with `AT_END_PX` for
 * it too, one of less than 80 px was taken back a second later, 150 px in one step (the owner's desktop, Dec 25).
 */
const LEAVES_PX = 24;

/** The band at the top of a chat's transcript: Loading earlier messages, Try again, or the chat's beginning. */
const EDGE_PX = 44;

/**
 * How far from the top, in screens, the next older window is read: a fling on a phone reaches the top in a moment, and
 * the window is there by then.
 */
const NEAR_TOP_SCREENS = 2;

/** A list whose waits nobody asked to time (a subagent's log times its own). */
const UNTIMED: Pick<AppClient, "noteEvent"> = { noteEvent: () => undefined };

/** At rest on an iPhone or an iPad, the most rows read above the view drawn at once to be measured (`withRowsToMeasure`). */
const MEASURE_AT_REST_ROWS = 24;

/**
 * The rows to draw at rest on an iPhone or an iPad: those TanStack draws, and before them up to `most` rows read above
 * the view that are not measured yet, nearest first. Each is then measured while a scroll write lands, so a swipe up
 * meets no row whose size is a guess: one first measured during the swipe, taller or shorter than its guess, could only
 * be kept from moving the view by blank room above the first message, or by rows drawn above the transcript's top, out
 * of reach, until the next rest.
 */
export function withRowsToMeasure(
  shown: readonly number[],
  unmeasured: (index: number) => boolean,
  most: number,
): number[] {
  const first = shown[0];
  const extra: number[] = [];
  if (first !== undefined)
    for (let index = first - 1; index >= 0 && extra.length < most; index -= 1)
      if (unmeasured(index)) extra.push(index);
  return [...extra.reverse(), ...shown];
}

/** The day a chat began, under its first entry. */
const START_DATE = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

/**
 * Holds the list's position corrections while the reader scrolls with the wheel or the keys, and writes them once the
 * scroll has ended. A correction (for a row above the view measured for the first time) is a `scrollTop` write, and
 * WebKit stops a running scroll animation at such a write (`ScrollAnimator::scrollToPositionWithoutAnimation`): a wheel
 * step in the desktop window fell short by up to two thirds whenever a row above was measured. TanStack already holds
 * corrections while a write cannot land (`_canWriteScroll`, for a touch on iOS): it shows the rows shifted back by the
 * amount held, so the line being read stays put, and writes the whole amount in one paint once a write can land. The
 * reader's own scroll is one of those times here; the list's own writes (following new output, jumping to the end) are
 * not, and neither is a scroll that already ended. A wheel at an edge scrolls nothing: the hold ends soon after, and a
 * render writes what it held. The page itself says when a scroll has ended (`scrollend`): TanStack
 * takes 150 ms without a scroll event for it, and a page that halted for longer in the middle of a scroll then wrote what
 * it held and cut the rest of it off (up to 90 px of 400 in the desktop window's engine). All that is `ScrollUnderWay`,
 * which the app's other lists go by too. The hook is TanStack's own;
 * should a new version drop it, the page says so in the console (which fails every end-to-end spec) and scrolls as it did
 * before.
 */
function useHoldCorrectionsWhileReading(
  scrollRef: RefObject<HTMLDivElement | null>,
  instance: Virtualizer<HTMLDivElement, Element>,
): RefObject<boolean> {
  const [, render] = useReducer((count: number) => count + 1, 0);
  /** The hold, as the follow trace reads it. */
  const holding = useRef(false);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element === null) return;
    const internals = instance as unknown as { _canWriteScroll?: () => boolean };
    const canWrite = internals._canWriteScroll;
    if (typeof canWrite !== "function") {
      console.error(
        "TanStack Virtual has no _canWriteScroll: the transcript writes its corrections during scrolls again.",
      );
      return;
    }
    const reading = new ScrollUnderWay(element, (on) => {
      holding.current = on;
      if (!on) render();
    });
    // TanStack asks before every correction and flush.
    internals._canWriteScroll = () => canWrite() && !reading.on;
    return () => {
      reading.stop();
      holding.current = false;
      internals._canWriteScroll = canWrite;
    };
  }, [scrollRef, instance]);
  return holding;
}

/**
 * Keeps a reader who follows the end at it when the list gets shorter (the working row and the box grow as the chat goes
 * live): the list follows output that grows, not a view that shrinks.
 */
function useStayAtEndWhenShorter(
  scrollRef: RefObject<HTMLDivElement | null>,
  instance: Virtualizer<HTMLDivElement, Element>,
  following: RefObject<boolean>,
): void {
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element === null) return;
    let height = element.clientHeight;
    const observer = new ResizeObserver(() => {
      const before = height;
      height = element.clientHeight;
      if (height >= before || !following.current) return;
      if (element.scrollHeight - element.scrollTop - before <= AT_END_PX) instance.scrollToEnd();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [scrollRef, instance, following]);
}

/** The list's own count of its whole length, which its following, its writes and the page's scroll range go by. */
interface LengthInternals {
  _getLayoutTotalSize?: () => number;
}

/** How far under its place the beacon stands: deeper in the page than any part of a row. */
const BEACON_DEPTH = 64;

/**
 * Runs `look` in each frame that shows the list drawn anew, once it is laid out, and never for a drawing that gave way to
 * another before the page showed it. The page tells it by the size of an empty element in `place` that takes another
 * width with every drawing: a note taken a frame later missed the row that omp's next step took away within
 * milliseconds. The element stands deep, as a page tells of sizes changed while it tells of others only when they are
 * deeper than those, and else says that its round never ended.
 */
function useOnScreen(place: RefObject<HTMLElement | null>, look: () => void): void {
  const latest = useRef(look);
  latest.current = look;
  const beacon = useRef<HTMLElement | null>(null);
  const drawings = useRef(0);
  useLayoutEffect(() => {
    if (place.current === null) return;
    let deep = place.current;
    for (let depth = 0; depth < BEACON_DEPTH; depth += 1)
      deep = deep.appendChild(document.createElement("div"));
    beacon.current = deep;
    const shown = new ResizeObserver(() => latest.current());
    shown.observe(deep);
    return () => {
      shown.disconnect();
      place.current?.replaceChildren();
      beacon.current = null;
    };
  }, [place]);
  useLayoutEffect(() => {
    drawings.current = (drawings.current + 1) % 1_024;
    // (A page lays out in 64ths of a pixel.)
    if (beacon.current !== null) beacon.current.style.width = `${drawings.current / 32}px`;
  });
}

/**
 * Keeps what a chat's end loses as room for the next rows (`EndRoom`), for a reader at it or a little above: the list
 * counts it as part of its length, so whatever goes by the end stays where it is. The count is TanStack's own; should a
 * new version drop it, the page says so in the console (which fails every end-to-end spec) and the lines go up and down
 * again. Returns what notes the list as it is on the screen: a row that came and went between two frames was never
 * there. Not while a scroll has yet to leave the end: how far it went counts from the end, room and all.
 */
function useEndRoom(
  instance: Virtualizer<HTMLDivElement, Element>,
  following: RefObject<boolean>,
  reader: RefObject<ReaderScroll>,
): { readonly note: () => void; readonly moved: EndRoom["moved"] } {
  const [room] = useState(() => new EndRoom());
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const note = useRef<() => void>(() => undefined);
  useLayoutEffect(() => {
    const element = instance.scrollElement;
    const internals = instance as unknown as LengthInternals;
    const length = internals._getLayoutTotalSize;
    if (typeof length !== "function") {
      console.error("TanStack Virtual has no _getLayoutTotalSize: a working chat's lines jump.");
      return;
    }
    // From the end: the rows the room goes by are the last ones.
    const startOf = (key: VirtualItem["key"]): number | undefined => {
      const rows = instance.measurementsCache;
      for (let index = rows.length - 1; index >= 0; index -= 1)
        if (rows[index]?.key === key) return rows[index]?.start;
      return undefined;
    };
    internals._getLayoutTotalSize = () => {
      const end = length();
      return end + room.roomFor(end, startOf);
    };
    note.current = () => {
      if (element === null || element.clientHeight === 0) return;
      if (following.current && scrolls(reader.current)) return;
      const end = length();
      room.drawn({
        room: room.roomFor(end, startOf),
        end,
        top: element.scrollTop,
        view: element.clientHeight,
        rows: instance.getVirtualItems(),
      });
    };
    // A view that gets shorter (the message box grows a line) takes the room before it moves the lines.
    let [width, view] = [element?.clientWidth ?? 0, element?.clientHeight ?? 0];
    const resized = new ResizeObserver(() => {
      const before = { width, view };
      [width, view] = [element?.clientWidth ?? 0, element?.clientHeight ?? 0];
      if (view === 0) return;
      const wrapped = width !== before.width;
      if (wrapped) room.clear();
      if (!following.current) return;
      if (!wrapped && (view >= before.view || !room.give(before.view - view))) return;
      flushSync(redraw);
      instance.scrollToEnd();
    });
    if (element !== null) resized.observe(element);
    return () => {
      resized.disconnect();
      internals._getLayoutTotalSize = length;
    };
  }, [instance, room, following, reader]);
  return { note: () => note.current(), moved: (row, px) => room.moved(row, px) };
}

/**
 * A row's height as it stands: the page's own measure of it when it changed, else read now. In a list that is hidden (a
 * phone's chat list shown over it) no row has any: each keeps the height it had, for when the list shows again.
 */
function rowHeight(
  row: Element,
  entry: ResizeObserverEntry | undefined,
  instance: Virtualizer<HTMLDivElement, Element>,
): number {
  const measured = entry?.borderBoxSize[0]?.blockSize;
  const height = measured === undefined ? (row as HTMLElement).offsetHeight : Math.round(measured);
  if (height > 0 || row.getClientRects().length > 0) return height;
  const index = instance.indexFromElement(row);
  const { getItemKey, estimateSize } = instance.options;
  return instance.itemSizeCache.get(getItemKey(index)) ?? estimateSize(index);
}

/**
 * Measures the rows just drawn whose height is not the one the list has, before they show. TanStack leaves that to the
 * page's own notice of it, and does without while the list moves itself to the end: the rows were then placed by their
 * old heights for a frame, a new one by a guess, and put right in the next. On film (Dec 27), the lines above went 30 to
 * 60 px up and down again with most steps omp took, and up in two moves with each line of a reply.
 */
function measureDrawn(instance: Virtualizer<HTMLDivElement, Element>): void {
  const scrolling = instance.isScrolling;
  instance.isScrolling = false;
  for (const [key, row] of instance.elementsCache)
    if (row.isConnected && (row as HTMLElement).offsetHeight !== instance.itemSizeCache.get(key))
      instance.measureElement(row);
  instance.isScrolling = scrolling;
}

/** What TanStack could not write of the list's position yet: its rows are drawn that much higher meanwhile. */
const heldBy = (instance: Virtualizer<HTMLDivElement, Element>): number =>
  (instance as unknown as { _holdOffset?: number })._holdOffset ?? 0;

/**
 * Keeps a chat that fits its window at its top. TanStack takes the list as scrolled by what its rows grow, and hears where
 * it is from the scroll that follows, of which such a list has none: a short chat in a tall window left out its first rows,
 * with an empty place where they belong.
 */
function useTopWhileItFits(
  scrollRef: RefObject<HTMLDivElement | null>,
  instance: Virtualizer<HTMLDivElement, Element>,
): void {
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element === null || element.clientHeight === 0 || !instance.scrollOffset) return;
    if (element.scrollHeight > element.clientHeight || heldBy(instance) !== 0) return;
    const lacks = instance.getVirtualItems()[0]?.index !== 0;
    instance.scrollOffset = 0;
    if (lacks) redraw();
  });
}

/**
 * How long the transcript goes without a touch, a wheel or a scroll before it counts as at rest. Longer than the 150 ms
 * TanStack waits after a touch's last scroll event, so its touch gesture has ended too and a write can land.
 */
const REST_MS = 250;

/**
 * Follows the reader's scroll. `moving` while a finger is on the transcript, a touch, a wheel or a scroll came less than
 * `REST_MS` ago, the position still changes (the end of a glide can move less than a pixel a frame with no scroll event
 * for a while), or it is past an edge (a bounce that has not settled). Once the scroll rests, `atRest` runs and the
 * transcript is drawn again.
 */
function useReaderRest(
  scrollRef: RefObject<HTMLDivElement | null>,
  atRest: RefObject<() => void>,
): RefObject<boolean> {
  const [, rest] = useReducer((count: number) => count + 1, 0);
  const moving = useRef(false);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element === null) return;
    let fingers = 0;
    let last = Number.NEGATIVE_INFINITY;
    let top = element.scrollTop;
    let timer = 0;
    const moved = (): void => {
      last = performance.now();
      top = element.scrollTop;
      moving.current = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(check, REST_MS);
    };
    const check = (): void => {
      if (fingers > 0) return;
      const now = element.scrollTop;
      const pastEdge = now < 0 || now > element.scrollHeight - element.clientHeight + 1;
      if (pastEdge || Math.abs(now - top) >= 1) {
        moved();
        return;
      }
      const quiet = performance.now() - last;
      if (quiet < REST_MS) {
        timer = window.setTimeout(check, REST_MS - quiet);
        return;
      }
      moving.current = false;
      atRest.current();
      rest();
    };
    const touched = (event: TouchEvent): void => {
      fingers = event.touches.length;
      moved();
    };
    const listening = { capture: true, passive: true } as const;
    element.addEventListener("touchstart", touched, listening);
    element.addEventListener("touchend", touched, listening);
    element.addEventListener("touchcancel", touched, listening);
    element.addEventListener("wheel", moved, listening);
    element.addEventListener("scroll", moved, listening);
    return () => {
      window.clearTimeout(timer);
      element.removeEventListener("touchstart", touched, { capture: true });
      element.removeEventListener("touchend", touched, { capture: true });
      element.removeEventListener("touchcancel", touched, { capture: true });
      element.removeEventListener("wheel", moved, { capture: true });
      element.removeEventListener("scroll", moved, { capture: true });
    };
  }, [scrollRef, atRest]);
  return moving;
}

/**
 * Spare room kept above the first row on an iPhone or an iPad. iOS ignores a scroll position written under a finger, a
 * glide overrides one written while it runs, and a bounce drops it, so a row measured above the line being read could
 * only be kept where it was by a write held until the scroll rested; the rows stayed drawn above the transcript's top
 * meanwhile, out of reach, and a fast swipe up stopped there until the reader paused. With spare room above, such a row
 * grows into it: the list's top padding gives way by as much, nothing below moves, and no position is written. Once the
 * scroll rests the spare room is set again with one write, which lands. Its size is what the rows not measured yet will
 * grow by, each to the mean measured row, with a quarter more while older entries remain, for rows taller than the
 * mean. No room is kept for entries not read yet: a swipe stops at the top of what is shown, and older entries go in
 * once it rests (`useOlderAtRest`). Room sized to the rest of the chat let a fling run hundreds of thousands of pixels
 * into blank room, far past what was read.
 */
function spareFor(
  rows: readonly TranscriptRow[],
  sizes: ReadonlyMap<unknown, number>,
  firstHeight: (index: number) => number,
  hasOlder: boolean,
): number {
  const { growth } = rowHeights(rows, sizes, firstHeight);
  return Math.round((hasOlder ? 1.25 : 1) * growth);
}

/**
 * The rows' mean height, of those measured (a typical row's before any is), and what the rows not measured yet will
 * grow by: each to the mean.
 */
function rowHeights(
  rows: readonly TranscriptRow[],
  sizes: ReadonlyMap<unknown, number>,
  firstHeight: (index: number) => number,
): { readonly mean: number; readonly growth: number } {
  let measuredPx = 0;
  let measuredRows = 0;
  let guessedPx = 0;
  let guessedRows = 0;
  rows.forEach((row, index) => {
    const size = sizes.get(row.key);
    if (size === undefined) {
      guessedPx += firstHeight(index);
      guessedRows += 1;
    } else {
      measuredPx += size;
      measuredRows += 1;
    }
  });
  const mean = measuredRows === 0 ? TYPICAL_ROW_PX : measuredPx / measuredRows;
  return { mean, growth: Math.max(0, mean * guessedRows - guessedPx) };
}

/** A row's height before any row of the chat has been measured: the app's traces showed means of 110 to 180 px a row. */
const TYPICAL_ROW_PX = 160;

/** A change of the wanted spare room smaller than this waits for a bigger one: each change is a write at rest. */
const SPARE_DRIFT_PX = 500;

/**
 * How a rest changes the spare room: to what `spareFor` wants, unless that is a small drift, which waits for a bigger
 * one. At the chat's beginning, room the reader sees is a blank gap above the first message, and no row above the view
 * can grow into it: it all goes, whatever its size.
 */
export function spareChangeAtRest(
  spare: number,
  wanted: number,
  scrollTop: number,
  hasOlder: boolean,
): number {
  const target = !hasOlder && scrollTop < spare ? 0 : wanted;
  const change = target - spare;
  return target !== 0 && Math.abs(change) < SPARE_DRIFT_PX ? 0 : change;
}

/**
 * Older entries read during a swipe on iOS wait until the scroll rests (`moving`), then go in at once: put in during the
 * swipe, they would need room above the first row that is not kept (`spareFor`), and TanStack would hold the rest of
 * the correction and draw rows above the transcript's top, out of the swipe's reach. So a swipe stops at the top of what
 * is shown, where the top band says earlier messages are loading, and the next one goes on from there. Elsewhere
 * (`untilRest` false: a computer's writes land), older entries go in at once. Returns the entries to draw and how many
 * older ones wait.
 */
function useOlderAtRest(
  entries: readonly SessionEntry[],
  moving: RefObject<boolean>,
  untilRest: boolean,
): { readonly shown: readonly SessionEntry[]; readonly waiting: number } {
  // The oldest entry drawn: entries in front of it came from an older window since the last render that drew them.
  const first = useRef<SessionEntry | undefined>(undefined);
  const older = first.current === undefined ? 0 : entries.indexOf(first.current);
  const waiting = older > 0 && untilRest && moving.current ? older : 0;
  const shown = useMemo(
    () => (waiting === 0 ? entries : entries.slice(waiting)),
    [entries, waiting],
  );
  useLayoutEffect(() => {
    first.current = shown[0];
  });
  return { shown, waiting };
}

/** iOS's WebKit, as TanStack Virtual tells it: an iPhone or an iPod, or an iPad (a Mac with a touch screen). */
function iosWebKit(): boolean {
  return (
    /iP(hone|od|ad)/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 0)
  );
}

/** TanStack Virtual 3.19.9's record that the last position it read was past an edge (a bounce). */
interface BounceInternals {
  _reportedOverscroll?: unknown;
}

/**
 * Tells TanStack the bounce is over once the transcript rests within its bounds. TanStack reads the position only at
 * scroll events and once more 150 ms after the last of them, and writes nothing while that read was past an edge, since
 * WebKit drops a write during a bounce. On an iPhone the end of a bounce at the top could settle after both reads, with
 * no event: TanStack kept the read past the top, and a correction it held during the swipe (rows measured above,
 * earlier messages put in) was never written. The rows above stayed drawn above the top, seen in each new bounce and out
 * of reach, until a scroll down sent a new event or the chat was opened again. The draw that follows writes it.
 */
function settleBounce(
  element: HTMLElement | null,
  instance: Virtualizer<HTMLDivElement, Element>,
): void {
  const internals = instance as unknown as BounceInternals;
  if (element === null || internals._reportedOverscroll !== true) return;
  const top = element.scrollTop;
  if (top >= 0 && top <= element.scrollHeight - element.clientHeight + 1)
    internals._reportedOverscroll = false;
}

/** How long after the reader's wheel, touch, scroll key or scrollbar press a scroll still counts as the reader's. */
const READER_SCROLL_MS = 1_000;

/** The reader's own scroll: when it last moved or began (`performance.now()`), and whether it goes up, from the end. */
interface ReaderScroll {
  at: number;
  up: boolean;
}

/** Whether the reader scrolls now. */
const scrolls = (reader: ReaderScroll): boolean => performance.now() - reader.at < READER_SCROLL_MS;

/** The keys of `SCROLL_KEYS` that go up. */
const UP_KEYS = new Set(["ArrowUp", "PageUp", "Home"]);

/** Where the reader was in each chat of this tab, for going back to it (`place`). */
const places = new ReadingPlaces(() => sessionStorage);

/** How many older windows are read to find the row a chat was left at, before it opens at its end after all. */
const PLACE_WINDOWS = 5;
/** How long that may take from when the end shows: later, the view would be taken from a reader who reads there by now. */
const PLACE_WITHIN_MS = 2_500;
/** How long after going to a place older entries put in above it take the view there again (`goTo`): its frames, and spare. */
const GOING_MS = 1_000;

/**
 * Keeps a reader who follows the latest output at the end (#2778). Following is the reader's own choice: it changes
 * only with a scroll the reader makes (a wheel, a touch, a scroll key, the scrollbar), off when it leaves the end and on
 * when it comes back, and with Jump to latest. TanStack's own following decides from how far the view is from the end
 * at the moment output arrives, and that distance is wrong while rows grew and their new height is not measured yet: in
 * the desktop window, without the focus, the view was left 100 to 240 px short for good, with no input. So after every
 * render, a reader who follows and is not at the end itself is taken there, unless the reader's own scroll is under
 * way; and TanStack's is off for one who does not (`scrollEndThreshold`). Near the end (`AT_END_PX`) decides only whether a reader's scroll follows: a view short of the end
 * by less stayed short for a whole reply (30 px, when a message's copy shown as it was sent and the working line gave
 * way to omp's copy and the reply in one render, which TanStack does not take for new output). A scroll up leaves the
 * end sooner than one down comes back to it (`LEAVES_PX`). Returns `follow`, which starts following (Jump to latest), and
 * whether the reader follows, as state, for Jump to latest: it is offered only to a reader who does not (#2821).
 */
function useFollowLatest(
  scrollRef: RefObject<HTMLDivElement | null>,
  instance: Virtualizer<HTMLDivElement, Element>,
  /** Whether the reader follows, as the list's other parts read it; false at first for a chat opened above its end. */
  following: RefObject<boolean>,
  reader: RefObject<ReaderScroll>,
): {
  readonly follow: () => void;
  readonly follows: boolean;
  /** Whether the reader has scrolled since the list was shown. */
  readonly scrolled: RefObject<boolean>;
} {
  // While a reader follows, output arriving leaves the end for one render, and the view is taken back after it.
  const [follows, setFollows] = useState(following.current);
  const scrolled = useRef(false);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element === null) return;
    const input = (up: boolean): void => {
      reader.current = { at: performance.now(), up };
    };
    const onWheel = (event: WheelEvent): void => input(event.deltaY < 0);
    const onTouch = (): void => input(false);
    // Which way a finger goes, the scroll itself tells: until then it may go up.
    const onDrag = (): void => input(true);
    const onKey = (event: KeyboardEvent): void => {
      if (!writesIn(event.target) && SCROLL_KEYS.has(event.key)) input(UP_KEYS.has(event.key));
    };
    // A press on the scrollbar (outside the content box) can drag the view; a press on the content cannot.
    const onPointer = (event: PointerEvent): void => {
      if (event.offsetX > element.clientWidth || event.offsetY > element.clientHeight) input(true);
    };
    // A scroll soon after the reader's input is the reader's, and so is the rest of that scroll (a fling glides on). A
    // list hidden (`display: none`, a phone's chat list shown over it) ends the reader's scroll: its position drops to 0
    // with no height, and shown again the list moves itself, and either, read as the reader's within a second of a
    // wheel, put a reader who had just scrolled up back to following the end (#152).
    let top = element.scrollTop;
    const onScroll = (): void => {
      const before = top;
      top = element.scrollTop;
      if (element.clientHeight === 0) {
        reader.current.at = Number.NEGATIVE_INFINITY;
        return;
      }
      if (!scrolls(reader.current)) return;
      reader.current = {
        at: performance.now(),
        up: top === before ? reader.current.up : top < before,
      };
      scrolled.current = true;
      following.current =
        element.scrollHeight - top - element.clientHeight <=
        (reader.current.up ? LEAVES_PX : AT_END_PX);
      setFollows(following.current);
    };
    const hidden = new ResizeObserver(() => {
      if (element.clientHeight === 0) reader.current.at = Number.NEGATIVE_INFINITY;
    });
    hidden.observe(element);
    const passive = { passive: true } as const;
    element.addEventListener("wheel", onWheel, passive);
    element.addEventListener("touchstart", onTouch, passive);
    element.addEventListener("touchmove", onDrag, passive);
    element.addEventListener("keydown", onKey);
    element.addEventListener("pointerdown", onPointer, passive);
    element.addEventListener("scroll", onScroll, passive);
    return () => {
      element.removeEventListener("wheel", onWheel);
      element.removeEventListener("touchstart", onTouch);
      element.removeEventListener("touchmove", onDrag);
      element.removeEventListener("keydown", onKey);
      element.removeEventListener("pointerdown", onPointer);
      element.removeEventListener("scroll", onScroll);
      hidden.disconnect();
    };
  }, [scrollRef, reader, following]);

  // After every render: rows added or measured, the box resized, a scroll ended.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element === null || element.clientHeight === 0) return;
    if (scrolls(reader.current)) return;
    measureDrawn(instance);
    if (!following.current) return;
    if (element.scrollHeight - element.scrollTop - element.clientHeight <= 1) return;
    instance.scrollToEnd();
  });

  const follow = (): void => {
    following.current = true;
    setFollows(true);
  };
  return { follow, follows, scrolled };
}

/**
 * The transcript as a virtual list in TanStack Virtual's chat mode (https://tanstack.com/virtual/latest/docs/chat.md):
 * anchored to the end, it follows new output only while the reader is at the end, keeps the reader's place when older
 * entries are added on top, and draws only the rows on screen. The rows are collab-web's.
 */
export function TranscriptList({
  snapshot,
  onNearTop,
  actions,
  welcome,
  host,
  label = "Transcript",
  edge = false,
  beginning = "Beginning of the chat",
  place,
  client = UNTIMED,
  onDrawn,
  onFollows,
  onSending,
}: {
  readonly snapshot: ChatSnapshot;
  /** Reads the next older window (the chat's `loadOlder`); also Try again's. */
  readonly onNearTop: () => void;
  readonly actions: RowActions;
  /**
   * A new chat's greeting while it is empty, and what a suggestion row does when picked (the lite view's, #2845); null
   * for a saved chat, which shows its entries as they load.
   */
  readonly welcome: { readonly folder: string; readonly onSuggest: (text: string) => void } | null;
  /** What the tool cards may open (a task card's subagents). */
  readonly host?: ToolRenderHost;
  /** The list's name for a screen reader. */
  readonly label?: string;
  /**
   * The transcript shows its top: Loading earlier messages while older entries are left to read, Try again once a read
   * of them failed, and its beginning once its first entry is shown.
   */
  readonly edge?: boolean;
  /** The words at its beginning: a chat's, or an agent's log's. */
  readonly beginning?: string;
  /** The chat's id: going back to it shows the place the reader left it (`places`); none for an unsaved chat. */
  readonly place?: string | null;
  /** Whom a wait at the top for older messages is told to. */
  readonly client?: Pick<AppClient, "noteEvent">;
  /** Hears each state of the chat once it is on the screen. */
  readonly onDrawn?: (snapshot: ChatSnapshot) => void;
  /** Hears whether the list follows the chat's end, or the reader is further up in it. */
  readonly onFollows?: (follows: boolean) => void;
  /** Has the list go to its end with each message sent. */
  readonly onSending?: (toEnd: () => void) => () => void;
}): ReactNode {
  useDrawn("transcript");
  useEffect(() => onDrawn?.(snapshot), [onDrawn, snapshot]);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // The place the reader left this chat, taken once as the list mounts.
  const [kept] = useState(() =>
    place === null || place === undefined ? undefined : places.get(place),
  );
  const {
    stream,
    streamDone,
    failing,
    activeTools,
    jobs,
    working,
    activity,
    phase,
    olderLoad,
    shell,
  } = snapshot;
  /** What the transcript does once the reader's scroll rests; set below, once the list exists. */
  const atRest = useRef<() => void>(() => undefined);
  const moving = useReaderRest(scrollRef, atRest);
  // The spare room above the first row (`spareFor`): on iOS, in a chat's transcript.
  const ios = useMemo(iosWebKit, []);
  const spare = useRef(0);
  const measured = useRef<ReadonlyMap<unknown, number>>(new Map());
  const { shown: entries, waiting } = useOlderAtRest(snapshot.entries, moving, ios && edge);
  // Older entries already read but waiting for the scroll to rest count as entries still to show.
  const hasOlder = snapshot.hasOlder || waiting > 0;
  // The lite view (#2844) leaves out omp's status lines: at each start they list the tools it mounted, which would fill
  // an empty chat in a side panel. A warning or an error stays.
  const lite = use(LiteContext) !== null;
  const notices = useMemo(
    () =>
      lite ? snapshot.notices.filter((notice) => notice.level !== "status") : snapshot.notices,
    [lite, snapshot.notices],
  );
  const grouping = useGroupTools();
  // Only what is new is worked out, and a row that draws the same stays the object it was (`TranscriptRows`).
  const [transcript] = useState(() => new TranscriptRows());
  const rows = useMemo(
    () =>
      transcript.update(
        {
          entries,
          stream,
          streamDone,
          failing,
          activeTools,
          working,
          activity,
          phase,
          shell,
          notices,
          hasOlder,
        },
        grouping,
      ),
    [
      transcript,
      entries,
      stream,
      streamDone,
      failing,
      activeTools,
      working,
      activity,
      phase,
      shell,
      notices,
      hasOlder,
      grouping,
    ],
  );
  const results = useMemo(() => toolResults(entries, jobs), [entries, jobs]);
  const firstHeight = useFirstHeights(rows, measured);
  // A phone's screen is small: the chat starts right under its top bar (each row keeps its own 10 px).
  const phone = usePhone();
  // The room above the first row: a computer's 24 px, and a chat's top band.
  const headRoom = (phone ? 0 : 24) + (edge && rows.length > 0 ? EDGE_PX : 0);
  // What the spare room should be: read at rest with the sizes measured since this draw.
  const spareWanted = (sizes: ReadonlyMap<unknown, number>): number =>
    ios && edge ? spareFor(rows, sizes, firstHeight, hasOlder) : 0;
  const wanted = useRef(spareWanted);
  wanted.current = spareWanted;
  // Older rows put in front, at rest, take what spare room there is, and TanStack keeps the rows drawn in their places
  // for the rest with a scroll write, which lands at rest.
  // A chat opens with none: the first rest, after its move to the end, sets it with one write once the rows in view are
  // measured, so a chat shorter than the screen (which never scrolls, so never rests) keeps its first row at the top.
  const front = useRef<string | undefined>(undefined);
  const firstKey = rows[0]?.key;
  if (firstKey !== front.current) {
    const at =
      front.current === undefined ? -1 : rows.findIndex((row) => row.key === front.current);
    if (at > 0) {
      let added = 0;
      for (let index = 0; index < at; index += 1)
        added += measured.current.get(rows[index]?.key) ?? firstHeight(index);
      spare.current -= Math.min(spare.current, added);
    }
    front.current = firstKey;
  }
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const reader = useRef<ReaderScroll>({ at: Number.NEGATIVE_INFINITY, up: false });
  // Not for a chat opened at the place the reader left it.
  const following = useRef(kept === undefined);
  // A row that changed its height by itself (a figure drawn, a picture loaded) moves the rows below it in the frame that
  // draws it. TanStack leaves that to React's next turn: the rows stood over each other for a frame, and for 0.2 s where
  // the figures being drawn kept the page busy. After the page's notice of every changed row, and before it paints.
  const resized = useRef(false);
  const redrawInFrame = (): void => {
    if (resized.current || scrolls(reader.current)) return;
    resized.current = true;
    queueMicrotask(() => {
      resized.current = false;
      flushSync(redraw);
    });
  };
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: firstHeight,
    getItemKey: (index) => rows[index]?.key ?? index,
    anchorTo: "end",
    // Not while the reader leaves the end: until their scroll has gone `scrollEndThreshold` px, each new row took them back
    // to it, and in WebKit ended the scroll (two wheel steps of 3,000 px up went nowhere while omp wrote, Dec 27).
    followOnAppend: following.current && !(reader.current.up && scrolls(reader.current)),
    // Whoever does not follow is nowhere at the end for it: within `AT_END_PX` it moved their lines with all omp wrote.
    scrollEndThreshold: following.current ? AT_END_PX : -1,
    overscan: 6,
    ...(kept?.sizes === undefined ? {} : { initialMeasurementsCache: kept.sizes }),
    rangeExtractor: (range) => {
      const shown = defaultRangeExtractor(range);
      return ios && edge && !moving.current
        ? withRowsToMeasure(
            shown,
            (index) => !measured.current.has(rows[index]?.key),
            MEASURE_AT_REST_ROWS,
          )
        : shown;
    },
    paddingStart: headRoom + spare.current,
    paddingEnd: 16,
    measureElement: (row, entry, instance) => {
      const height = rowHeight(row, entry, instance);
      const key = instance.options.getItemKey(instance.indexFromElement(row));
      if (entry !== undefined && height !== instance.itemSizeCache.get(key)) redrawInFrame();
      return height;
    },
    // Each write is noted for the scroll trace, which tells a jump the list wrote from one the browser made, and which
    // writer: a row's correction (`adjustments`) or a move to a place.
    scrollToFn: (offset, options, instance) => {
      const from = instance.scrollElement?.scrollTop ?? offset;
      const adjust = options.adjustments ?? 0;
      if (adjust !== 0) noteScrollWrite(adjust, "adjust");
      if (offset - from !== 0) noteScrollWrite(offset - from, "move");
      elementScroll(offset, options, instance);
    },
  });
  const lineInRow = useLineInRow(scrollRef, virtualizer);
  // During the reader's scroll, what grows above the view takes spare room too, while some is left.
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, delta, instance) => {
    const whole = movesView(item, delta, instance);
    const internals = instance as unknown as CorrectionInternals;
    const grown = whole ? delta : lineInRow.grown(item);
    if (grown === 0) return false;
    // A list that follows its end is moved to it; what is lost over the line leaves no room under it.
    if (!whole && following.current) {
      endRoom.moved(item.key, grown);
      return false;
    }
    if (spare.current > 0 && moving.current && grown <= spare.current) {
      spare.current -= grown;
      instance.options.paddingStart = headRoom + spare.current;
      return false;
    }
    if (whole) return true;
    if (internals._awaitingCommandReadBack?.() === true) {
      // Told where to go and not there yet: what it goes to is that much further down in its row.
      const going = gone.current?.place;
      if (going !== undefined) goTo({ key: going.key, into: going.into + grown });
    } else {
      internals.applyScrollAdjustment?.(grown);
      lineInRow.wrote();
    }
    if (internals._resizeBatch) internals._resizeBatch.sync = true;
    return false;
  };
  measured.current = virtualizer.itemSizeCache;
  const keepPlace = useRef<() => void>(() => undefined);
  /** The rests so far, for the top's recorder (`useTopTrace`). */
  const rests = useRef(0);
  atRest.current = () => {
    const element = scrollRef.current;
    if (element === null) return;
    keepPlace.current();
    lineInRow.rested();
    rests.current += 1;
    // A correction held during the swipe is written first: `settleBounce`, then the draw's `_willUpdate`.
    settleBounce(element, virtualizer);
    if (heldBy(virtualizer) !== 0) flushSync(redraw);
    // The spare room set again (or taken away once the chat's beginning is shown and every row above is measured, or
    // the reader sees it there): every row moves by the same amount and the scroll position with them, in one paint.
    const change = spareChangeAtRest(
      spare.current,
      wanted.current(virtualizer.itemSizeCache),
      element.scrollTop,
      hasOlder,
    );
    if (change === 0 || heldBy(virtualizer) !== 0) return;
    // Set from the position before the change: a smaller room shortens the content, and at its end the browser has
    // already moved the position by as much when the list is drawn again; adding the change to that moved it twice.
    const before = element.scrollTop;
    spare.current += change;
    virtualizer.scrollOffset = Math.max(0, (virtualizer.scrollOffset ?? 0) + change);
    flushSync(redraw);
    noteScrollWrite(change, "spare");
    element.scrollTop = before + change;
  };
  useLayoutEffect(() => {
    if (typeof (virtualizer as unknown as BounceInternals)._reportedOverscroll !== "boolean")
      console.error(
        "TanStack Virtual has no _reportedOverscroll: a bounce at the top can leave the rows above out of reach again.",
      );
  }, [virtualizer]);
  const holding = useHoldCorrectionsWhileReading(scrollRef, virtualizer);
  useStayAtEndWhenShorter(scrollRef, virtualizer, following);
  const { follow, follows, scrolled } = useFollowLatest(scrollRef, virtualizer, following, reader);
  useEffect(() => onFollows?.(follows), [onFollows, follows]);
  const goToEnd = (): void => {
    // A scroll still gliding on is over with it.
    reader.current.at = Number.NEGATIVE_INFINITY;
    follow();
    // At once, not smooth: during a smooth scroll TanStack measures only the rows near its end and drops the others'
    // sizes, so a row drawn on the way kept the estimated height for good, drawn over the next row or apart from it
    // (#2839).
    virtualizer.scrollToEnd();
  };
  const toEnd = useRef(goToEnd);
  toEnd.current = goToEnd;
  useEffect(() => onSending?.(() => toEnd.current()), [onSending]);
  useTopWhileItFits(scrollRef, virtualizer);
  const endRoom = useEndRoom(virtualizer, following, reader);
  const watchText = useStillness(scrollRef, virtualizer.elementsCache, following, reader, client);
  const beaconPlace = useRef<HTMLDivElement>(null);
  useOnScreen(beaconPlace, () => {
    endRoom.note();
    watchText();
    lineInRow.shown();
  });
  const atEnd = virtualizer.isAtEnd(AT_END_PX);
  useFollowTrace(scrollRef, virtualizer, {
    atEnd,
    rows: rows.length,
    working,
    holding,
    following,
  });
  useHoldTrace(scrollRef, virtualizer);
  // What the top's recorder reads at each sample: the spare room and the older entries, which TanStack does not know.
  const topNow = (): TopState => ({
    spare: spare.current,
    waiting,
    load: olderLoad === "loading" ? 1 : olderLoad === "failed" ? 2 : 0,
    older: snapshot.hasOlder,
    shown: entries.length,
    read: snapshot.entries.length,
    moving: moving.current,
    rests: rests.current,
  });
  const topState = useRef(topNow);
  topState.current = topNow;
  useTopTrace(scrollRef, virtualizer, topState, ios && edge);

  // Start at the latest entry once the first window is there, or at the place the reader left this chat when its row is
  // still among the rows (the page kept the chat).
  const empty = rows.length === 0;
  const rowsNow = useRef(rows);
  rowsNow.current = rows;
  /** The place last gone to and when, while older entries may still go in above it before the list is there. */
  const gone = useRef<{
    readonly place: { readonly key: VirtualItem["key"]; readonly into: number };
    readonly at: number;
  } | null>(null);
  /**
   * Takes the view to a place, when its row is among the rows; false when it is not. Again a frame later: shown again or
   * opened, the list keeps its end in view by itself first (TanStack's anchor at the end, after a resize it sees
   * once this has run), which took the view back to the end.
   */
  const goTo = (at: { readonly key: VirtualItem["key"]; readonly into: number }): boolean => {
    gone.current = null;
    const go = (): boolean => {
      const index = rowAt(rowsNow.current, at.key);
      const start = index === -1 ? undefined : virtualizer.getOffsetForIndex(index, "start")?.[0];
      if (start === undefined) return false;
      virtualizer.scrollToOffset(start + at.into);
      return true;
    };
    if (!go()) return false;
    gone.current = { place: at, at: performance.now() };
    requestAnimationFrame(() => {
      if (!following.current && gone.current?.place === at) go();
    });
    return true;
  };
  // Until the list has seen the scroll it was told to make, TanStack leaves that position as it is when older entries
  // go in above (its `_awaitingCommandReadBack`): the chat then stood as far above the place as they are high. WebKit
  // tells of a scroll late, and 3 of 10 reloads there read a window in that time.
  const oldestRow = rows[0]?.key;
  // biome-ignore lint/correctness/useExhaustiveDependencies: as the oldest row changes; the rest is read through refs
  useLayoutEffect(() => {
    const last = gone.current;
    if (last === null) return;
    const over = performance.now() - last.at > GOING_MS || reader.current.at > last.at;
    if (following.current || over) gone.current = null;
    else goTo(last.place);
  }, [oldestRow]);
  // The older windows that may still be read to find the row the chat was left at: a page loaded again, or a chat opened
  // afresh, has only its newest window. The chat's end shows meanwhile, and a reader who scrolls or sends stays there.
  const [toFind, setToFind] = useState(kept === undefined ? 0 : PLACE_WINDOWS);
  const searching = toFind > 0;
  const finding = useRef(false);
  finding.current = searching;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, with the rows and the place as the first window shows
  useLayoutEffect(() => {
    if (empty || (kept !== undefined && goTo(kept))) return;
    virtualizer.scrollToEnd();
  }, [virtualizer, empty]);
  const oldestRead = snapshot.entries[0]?.id;
  const askedBefore = useRef<string | undefined>(undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `goTo` and `follow` read the moment through refs
  useLayoutEffect(() => {
    if (toFind === 0 || empty || kept === undefined) return;
    if (scrolled.current || following.current || goTo(kept)) {
      setToFind(0);
      return;
    }
    // The window asked for is on its way.
    if (olderLoad === "loading" || (askedBefore.current === oldestRead && olderLoad !== "failed"))
      return;
    if (toFind === 1 || !hasOlder || olderLoad === "failed") {
      setToFind(0);
      follow();
      return;
    }
    askedBefore.current = oldestRead;
    setToFind(toFind - 1);
    onNearTop();
  }, [toFind, empty, kept, rows, oldestRead, olderLoad, hasOlder, onNearTop]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `follow` reads the moment through refs
  useEffect(() => {
    if (!searching || empty) return;
    const late = setTimeout(() => {
      setToFind(0);
      if (!scrolled.current) follow();
    }, PLACE_WITHIN_MS);
    return () => clearTimeout(late);
  }, [searching, empty]);
  // Where the reader is, kept while the list is shown: a list hidden (`display: none`, as under a phone's chat list) has
  // lost its position by the time it shows again or is left, and draws no rows meanwhile. Shown again, it goes back
  // there; left for another chat, the place is kept for coming back (`places`). At the end, there is no place.
  const placeNow = useRef<{ readonly key: VirtualItem["key"]; readonly into: number } | null>(
    kept === undefined ? null : { key: kept.key, into: kept.into },
  );
  const notePlace = useRef<() => void>(() => undefined);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `goTo` reads the rows of the moment through a ref
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element === null) return;
    let shown = element.clientHeight > 0;
    const note = (): void => {
      // Shown again, the list moves itself before the observer below sees it shown: that is not the reader's place.
      if (!shown || element.clientHeight === 0) return;
      // At the end only until the place it was left at is read.
      if (finding.current && !scrolled.current) return;
      if (following.current) {
        placeNow.current = null;
        return;
      }
      const top = virtualizer.scrollOffset ?? element.scrollTop;
      const item = virtualizer.getVirtualItemForOffset(top);
      if (item !== undefined) placeNow.current = { key: item.key, into: top - item.start };
    };
    notePlace.current = note;
    const resized = new ResizeObserver(() => {
      const now = element.clientHeight > 0;
      const at = placeNow.current;
      if (now && !shown && !following.current && at !== null) goTo(at);
      shown = now;
    });
    element.addEventListener("scroll", note, { passive: true });
    resized.observe(element);
    return () => {
      element.removeEventListener("scroll", note);
      resized.disconnect();
      if (place === null || place === undefined) return;
      const at = following.current ? null : placeNow.current;
      places.keep(place, at === null ? null : { ...at, sizes: virtualizer.takeSnapshot() });
    };
  }, [place, virtualizer, following]);
  /** Kept as the scroll rests and as the page goes away, for the page a reload brings. */
  keepPlace.current = () => {
    if (place === null || place === undefined) return;
    // The list may have moved since its last scroll was told, with a figure drawn over the line.
    notePlace.current();
    places.keep(place, following.current ? null : placeNow.current);
  };
  useEffect(() => {
    const goes = (): void => keepPlace.current();
    window.addEventListener("pagehide", goes);
    return () => window.removeEventListener("pagehide", goes);
  }, []);
  // The render that first shows a window is drawn from the top, before the list has moved to the latest entry: its
  // first rows are not the reader near the top, and taking them so read 1 MB of older entries on every open (#2768). One
  // frame on, the move's scroll event has come (a frame's scroll events run before its animation frames).
  const [positioned, setPositioned] = useState(false);
  useEffect(() => {
    if (empty) return;
    const frame = requestAnimationFrame(() => setPositioned(true));
    return () => cancelAnimationFrame(frame);
  }, [empty]);

  const items = virtualizer.getVirtualItems();
  // Once every row read above the view is measured at rest, the spare room kept for them is set again, a frame on, as
  // at a rest: by then little of it is needed.
  let toMeasure = false;
  if (ios && edge)
    for (let index = (items[0]?.index ?? 0) - 1; index >= 0 && !toMeasure; index -= 1)
      toMeasure = !measured.current.has(rows[index]?.key);
  const measuring = useRef(false);
  useEffect(() => {
    const was = measuring.current;
    measuring.current = toMeasure;
    if (!was || toMeasure || moving.current) return;
    const frame = requestAnimationFrame(() => {
      if (!moving.current) atRest.current();
    });
    return () => cancelAnimationFrame(frame);
  });
  // Older entries are read while the reader is within two screens of the top, again after each window read, so a
  // window shorter than that fills the screen from older entries once positioned. A read that failed waits for Try again
  // or for the link to come back (the chat's `loadOlder`).
  const offset = virtualizer.scrollOffset;
  const screen = scrollRef.current?.clientHeight ?? 0;
  // Measured from the first row: the spare room above it is not content.
  const nearTop =
    positioned && offset !== null && offset - spare.current < NEAR_TOP_SCREENS * screen;
  const oldestKey = rows[0]?.key;
  useEffect(() => {
    if (nearTop && hasOlder && waiting === 0 && olderLoad === "idle" && oldestKey !== undefined) {
      onNearTop();
    }
  }, [nearTop, hasOlder, waiting, olderLoad, oldestKey, onNearTop]);
  // The reader is at the band that says older messages load: that is waited for, a read out of their sight is not.
  const atBand = positioned && offset !== null && offset - spare.current < EDGE_PX;
  useWaitProbe(client, "chat: older messages", atBand && olderLoad === "loading", "chat");
  // The top band sits right above the first row where the list draws it (its layout place, shifted back by a correction
  // TanStack holds), whether or not the first row is among the rows drawn now: placed anywhere else, rows were drawn
  // over it.
  const bandTop =
    (virtualizer.measurementsCache[0]?.start ?? headRoom) - heldBy(virtualizer) - headRoom;
  // A swipe into spare room nothing filled (the margin kept for rows still to grow, or room left past the chat's
  // beginning) runs on above the first row, where nothing is drawn: the band is below the screen then, so its words
  // show at the screen's top until rows come or the scroll rests (which takes unneeded room away). Checked at each
  // scroll as well as each draw: scrolling through that room changes no row, so the list is not drawn again.
  const bandWords =
    edge && rows.length > 0 && !(hasOlder && olderLoad === "failed" && waiting === 0);
  const [outran, setOutran] = useState(false);
  const checkOutran = useRef<() => void>(() => undefined);
  checkOutran.current = () => {
    const element = scrollRef.current;
    setOutran(bandWords && element !== null && element.scrollTop + element.clientHeight < bandTop);
  };
  useLayoutEffect(() => checkOutran.current());
  useEffect(() => {
    const element = scrollRef.current;
    if (element === null) return;
    const onScroll = (): void => checkOutran.current();
    element.addEventListener("scroll", onScroll, { passive: true });
    return () => element.removeEventListener("scroll", onScroll);
  }, []);
  const firstAt = entries[0]?.timestamp;
  const began = firstAt === undefined ? null : new Date(firstAt);

  return (
    // At least a quarter of the chat stays the conversation's, under questions or an approval too (#2795). A chat
    // too short for that, a quarter and the message box and a question's choices (a phone held sideways, a window about
    // 400 px high), keeps 20rem for the message box and the question instead, so their choices stay in view (#2807).
    <div className="relative min-h-[min(25%,max(0px,calc(100%_-_20rem)))] flex-1">
      <section
        ref={scrollRef}
        className="tr-root tl-scroll"
        aria-label={label}
        data-tour={edge ? "transcript" : undefined}
      >
        <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
          {edge && rows.length > 0 && (
            <div
              className="absolute top-0 left-0 flex w-full items-center justify-center gap-2 px-3 text-t3 text-xs"
              style={{ height: EDGE_PX, transform: `translateY(${bandTop}px)` }}
              data-transcript-edge={!hasOlder ? "start" : waiting > 0 ? "loading" : olderLoad}
            >
              {!hasOlder ? (
                <span>
                  {beginning}
                  {began !== null && !Number.isNaN(began.getTime())
                    ? ` · ${START_DATE.format(began)}`
                    : ""}
                </span>
              ) : olderLoad === "failed" && waiting === 0 ? (
                <>
                  <span>Could not load earlier messages.</span>
                  <Button
                    size="sm"
                    variant="secondary"
                    className="max-sm:h-11"
                    onClick={() => onNearTop()}
                  >
                    Try again
                  </Button>
                </>
              ) : (
                <>
                  <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
                  <span>Loading earlier messages…</span>
                </>
              )}
            </div>
          )}
          {items.map((item) => {
            const row = rows[item.index];
            if (row === undefined) return null;
            return (
              <div
                key={item.key}
                ref={virtualizer.measureElement}
                data-index={item.index}
                // The row's own key, which a prepend does not shift: the scroll trace follows a row by it.
                data-key={String(item.key)}
                // What the row is: the scroll trace names a row that grows or shrinks by it.
                data-kind={row.kind}
                className="tl-item group/msg absolute top-0 left-0 w-full"
                style={{ transform: `translateY(${item.start}px)` }}
              >
                <RowView
                  row={row}
                  results={results}
                  active={activeTools}
                  actions={actions}
                  host={host}
                />
              </div>
            );
          })}
          <div ref={beaconPlace} aria-hidden className="invisible absolute top-0 left-0" />
        </div>
      </section>
      {outran && (
        <div
          role="status"
          className="pointer-events-none absolute top-2 left-1/2 flex h-6 -translate-x-1/2 items-center gap-1.5 rounded-full border border-l2 bg-l1 px-2.5 text-xs text-t3 shadow-md"
        >
          {hasOlder ? (
            <>
              <LoaderCircle aria-hidden className="size-3.5 animate-spin" />
              <span>Loading earlier messages…</span>
            </>
          ) : (
            <span>{beginning}</span>
          )}
        </div>
      )}
      {empty && welcome !== null && (
        <Welcome folder={welcome.folder} lacks={snapshot.lacks} onSuggest={welcome.onSuggest} />
      )}
      {!empty && !atEnd && !follows && (
        // Only for a reader who left the end; on a phone a round button in the corner, clear of the text being read.
        <Button
          variant="secondary"
          size="sm"
          className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full border-l2 px-3 shadow-md max-sm:right-3 max-sm:left-auto max-sm:size-11 max-sm:translate-x-0 max-sm:px-0"
          aria-label="Jump to latest"
          onClick={goToEnd}
        >
          <ArrowDown />
          <span className="max-sm:sr-only">Jump to latest</span>
        </Button>
      )}
    </div>
  );
}

/** The end of a folder's path, which names it: `…/projects/omp-app` for a long one. */
function folderTail(folder: string): string {
  const parts = folder.split("/").filter((part) => part !== "");
  return parts.length <= 2 ? folder : `…/${parts.slice(-2).join("/")}`;
}

/** The greeting of an empty chat where the framing app sets none. */
const GREETING = "What do you want to work on?";

/**
 * A new chat's first screen: where omp will work, and the keys of the message box (a phone's return key adds a line).
 * In the lite view, another app's assistant (#2845), the framing app's greeting and suggestions instead.
 */
function Welcome({
  folder,
  lacks,
  onSuggest,
}: {
  readonly folder: string;
  readonly lacks: Lacks;
  readonly onSuggest: (text: string) => void;
}): ReactNode {
  const phone = usePhone();
  const lite = use(LiteContext);
  if (lite !== null)
    return (
      <LiteWelcome
        greeting={lite.greeting ?? GREETING}
        suggestions={lite.suggestions}
        onSuggest={onSuggest}
      />
    );
  const keys: readonly (readonly [string, string])[] = [
    ...(lacks.has("commands") ? [] : ([["/", "commands"]] as const)),
    ["@", "files and chats"],
    ...(lacks.has("shell") ? [] : ([["!", "shell"]] as const)),
    ...(phone ? [] : ([["Enter", "send"]] as const)),
  ];
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
      <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="size-9 opacity-90" />
      <p className="text-base font-medium text-t1">{GREETING}</p>
      <p className="max-w-full truncate font-mono text-xs text-t3">{folderTail(folder)}</p>
      <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-t3">
        {keys.map(([key, label]) => (
          <li key={key}>
            <kbd className="rounded-sm border border-l2 px-1 font-mono text-[11px] text-t2">
              {key}
            </kbd>{" "}
            {label}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The lite view's empty chat (#2845): the framing app's greeting, at its text size, and the suggestions it passed as
 * rows; a row picked is sent as the message. No folder and no keys: there it is that app's assistant, not a terminal.
 */
function LiteWelcome({
  greeting,
  suggestions,
  onSuggest,
}: {
  readonly greeting: string;
  readonly suggestions: readonly string[];
  readonly onSuggest: (text: string) => void;
}): ReactNode {
  return (
    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 px-6 text-center">
      <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" className="size-9 opacity-90" />
      <p className="text-[length:calc(var(--host-text-size,14px)*8/7)] font-medium text-t1">
        {greeting}
      </p>
      {suggestions.length > 0 && (
        <ul
          aria-label="Suggestions"
          className="pointer-events-auto flex w-full max-w-80 flex-col gap-1.5"
        >
          {suggestions.map((text) => (
            <li key={text}>
              <button
                type="button"
                className="w-full rounded-lg border border-l2 bg-card px-3 py-2 text-left text-[length:var(--host-text-size,14px)] text-t1 outline-none hover:bg-l1 focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onSuggest(text)}
              >
                {text}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * What rows offer: a failed request's Retry, Switch model and the app's own continue after a usage limit, stopping a `!`
 * command, dismissing a notice, and Edit on your messages (only while omp is idle).
 */
export interface RowActions {
  /** With Switch model, absent where no chat runs (a subagent's transcript): a failed request then only tells. */
  readonly onRetry?: () => Promise<void>;
  /** When the app continues the chat by itself after a usage limit (#2781); null when it will not. */
  readonly continuesAt: number | null;
  /** "Don't continue": the chat stays stopped after its usage limit. */
  readonly onDontContinue: () => Promise<void>;
  readonly onSwitchModel?: () => void;
  /** Signs in to a provider the chat says is signed out, by its name; absent where no chat runs (a subagent's transcript). */
  readonly onSignIn?: (name: string, mcp?: boolean) => Promise<boolean>;
  /** Whether a sign-in the chat says is missing still is. */
  readonly isSignInMissing?: (what: SignedOut) => Promise<boolean>;
  /** Whether the chat has no model; null until that is known. */
  readonly noModel?: boolean | null;
  /** Opens Settings at the sign-in of the chat's program, for one without a model. */
  readonly onSetUpModel?: () => void;
  readonly onStopShell: () => Promise<void>;
  /** A saved `!` run's whole output, for one whose output the window brought cut (a subagent's transcript is read whole). */
  readonly onWholeShellOutput?: (entryId: string) => Promise<string>;
  readonly onDismissNotice: (id: number) => void;
  /** A shared service's link in the chat was followed (#2788). */
  readonly onShareOpened: (shareId: string) => void;
  /**
   * A chat that could not open: open it afresh (Try again), or a new chat in its place. Absent where no chat opens (a
   * subagent's transcript).
   */
  readonly onReopen?: () => void;
  readonly onNewChat?: () => void;
  readonly onEdit: (entryId: string) => void;
  readonly canEdit: boolean;
}

interface RowViewProps {
  readonly row: TranscriptRow;
  readonly results: ReadonlyMap<string, ToolResultMessage>;
  readonly active: ReadonlyMap<string, ActiveTool>;
  readonly actions: RowActions;
  readonly host: ToolRenderHost | undefined;
}

/** A row's view, drawn again only when the row or what it reads of its tool calls is another (`TranscriptRows`). */
const RowView = memo(function RowView({
  row,
  results,
  active,
  actions,
  host,
}: RowViewProps): ReactNode {
  useRowDrawn();
  // The reply being written and the one saved are the same elements: as it ends, nothing of it is made again.
  const reply = replyOf(row);
  if (reply !== null)
    return (
      <Row
        kind="assistant"
        gutter="agent"
        {...(row.kind === "entry" ? { title: row.entry.timestamp } : {})}
      >
        <AssistantBody
          message={reply.message}
          results={results}
          active={active}
          pending={reply.pending}
          host={host}
          {...(row.kind === "entry" ? { entryId: row.entry.id } : {})}
        />
      </Row>
    );
  switch (row.kind) {
    case "stream":
      return null;
    case "entry": {
      const text = userText(row.entry);
      // A message read from the stream has no id of omp's until the file is read back after the turn.
      const editable = actions.canEdit && !row.entry.id.startsWith("live-");
      const { id } = row.entry;
      const message = <EntryRow entry={row.entry} results={results} active={active} host={host} />;
      if (text !== null) {
        return (
          <MessageActions text={text} onEdit={editable ? () => actions.onEdit(id) : null}>
            {message}
          </MessageActions>
        );
      }
      return message;
    }
    case "failure": {
      const noModel = noModelOf(row.error);
      if (noModel !== null)
        return (
          <Row kind="assistant" gutter="">
            <NoModelRow
              what={noModel}
              tries={row.tries}
              missing={actions.noModel ?? null}
              {...(row.latest ? { onSignIn: actions.onSetUpModel, onRetry: actions.onRetry } : {})}
            />
          </Row>
        );
      const signedOut = signedOutOf(row.error);
      if (signedOut !== null)
        return (
          <Row kind="assistant" gutter="">
            <SignedOutRow
              what={signedOut}
              tries={row.tries}
              {...(row.latest
                ? {
                    isMissing: actions.isSignInMissing,
                    onSignIn: actions.onSignIn,
                    onRetry: actions.onRetry,
                    onSwitchModel: actions.onSwitchModel,
                  }
                : {})}
            />
          </Row>
        );
      return (
        <Row kind="assistant" gutter="">
          <FailureRow
            error={row.error}
            latest={row.latest}
            tries={row.tries}
            continuesAt={actions.continuesAt}
            onRetry={actions.onRetry}
            onSwitchModel={actions.onSwitchModel}
            onDontContinue={actions.onDontContinue}
          />
        </Row>
      );
    }
    case "tools":
      return (
        <Row kind="assistant" gutter={row.first ? "agent" : ""}>
          {row.tools.map((tool) => (
            <ToolCard
              key={tool.toolCallId}
              toolCallId={tool.toolCallId}
              name={tool.toolName}
              intent={tool.intent}
              args={tool.args}
              running
              partialResult={tool.partialResult}
              host={host}
            />
          ))}
        </Row>
      );
    case "working":
      return (
        <Row kind="assistant" gutter="agent">
          <div className="tr-shimmer">{row.said ?? "thinking…"}</div>
        </Row>
      );
    case "shell":
      return (
        <Row kind="assistant" gutter="">
          <ShellBlock
            run={row.run}
            onStop={actions.onStopShell}
            onWhole={actions.onWholeShellOutput}
          />
        </Row>
      );
    case "toolgroup":
      return (
        <Row kind="assistant" gutter="">
          <ToolGroup
            groupKey={row.key}
            items={row.items}
            results={results}
            active={active}
            host={host}
            busy={row.busy === true}
          />
        </Row>
      );
    case "notice": {
      const noModel = noModelOf(row.notice.text);
      if (noModel !== null)
        return (
          <Row kind="assistant" gutter="">
            <NoModelRow
              what={noModel}
              missing={actions.noModel ?? null}
              onSignIn={actions.onSetUpModel}
              onDismiss={() => actions.onDismissNotice(row.notice.id)}
            />
          </Row>
        );
      const signedOut = signedOutOf(row.notice.text);
      if (signedOut !== null)
        return (
          <Row kind="assistant" gutter="">
            <SignedOutRow
              what={signedOut}
              isMissing={actions.isSignInMissing}
              onSignIn={actions.onSignIn}
              onSwitchModel={actions.onSwitchModel}
              onDismiss={() => actions.onDismissNotice(row.notice.id)}
            />
          </Row>
        );
      return (
        <Row kind="assistant" gutter="">
          <NoticeRow
            notice={row.notice}
            onDismiss={actions.onDismissNotice}
            onShareOpened={actions.onShareOpened}
            onReopen={actions.onReopen}
            onNewChat={actions.onNewChat}
          />
        </Row>
      );
    }
  }
}, sameView);

function sameView(was: RowViewProps, now: RowViewProps): boolean {
  return (
    was.row === now.row &&
    was.actions === now.actions &&
    was.host === now.host &&
    readsSame(now.row, was.results, now.results) &&
    readsSame(now.row, was.active, now.active)
  );
}
