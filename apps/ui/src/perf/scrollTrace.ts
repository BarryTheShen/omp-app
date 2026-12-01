import type { ClientTraceReport } from "@omp-app/contracts";
import {
  biggestJumps,
  clientTags,
  frameMarks,
  type RowSize,
  rowBehindJump,
  rowsCameAndWent,
  runningAnimations,
  type ScrollFrame,
  type ScrollWriter,
  scrollMoves,
  watchFrames,
} from "./frames";

/** A scroll has ended when no scroll event came for this long. */
const QUIET_MS = 300;
/** The longest one report watches; a longer scroll is reported as two. */
const LONGEST_MS = 4_000;
/** At most this many reports per page load, at least this far apart, so the log keeps a sample, not a stream. */
const MOST_REPORTS = 12;
const APART_MS = 5_000;
/** A scroll this short in frames or distance says nothing about how scrolling feels... */
const FEWEST_FRAMES = 10;
const LEAST_PX = 200;
/** ...unless the reader's input made it jump this far in one frame (a chat opening at its end jumps with none). */
const JUMP_PX = 600;
/** Inputs this long before a scroll's first event count as what started it. */
const LEAD_MS = 400;
/** How many of the largest one-frame jumps a report lists. */
const JUMPS = 3;
/** Keys that scroll the element with the focus. */
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

/** The app's own scroll position writes since the last frame a trace drew, down positive (`noteScrollWrite`). */
let written = 0;
/** The same writes by writer, to name the one that wrote the most in the frame. */
const writtenBy = new Map<ScrollWriter, number>();

/**
 * Notes a write the app made to a scroll position, `px` down positive, and which writer made it: TanStack Virtual's
 * corrections and moves in the transcript, and its spare room's. A trace lists them with the jumps they made.
 */
export function noteScrollWrite(px: number, by: ScrollWriter): void {
  written += px;
  writtenBy.set(by, (writtenBy.get(by) ?? 0) + px);
}

/** The writer that wrote the most since the frame before, and starts the next frame's count. */
function takeWriter(): ScrollWriter | undefined {
  let most: ScrollWriter | undefined;
  for (const [by, px] of writtenBy)
    if (px !== 0 && (most === undefined || Math.abs(px) > Math.abs(writtenBy.get(most) ?? 0)))
      most = by;
  writtenBy.clear();
  return most;
}

/** An input that can scroll the page: a wheel or touchpad step (its size in pixels), a scroll key, a scrollbar press. */
interface Input {
  readonly at: number;
  readonly kind: "wheel" | "key" | "bar";
  readonly px: number;
}

interface Gesture {
  readonly target: Element;
  readonly started: number;
  readonly frames: ScrollFrame[];
  /** Each frame's drawn transcript rows by key (empty outside the transcript), in step with `frames`. */
  readonly sizes: ReadonlyMap<string, RowSize>[];
  readonly watch: ReturnType<typeof watchFrames>;
  /** Animations running when the gesture began. */
  readonly animationsAtStart: number;
  quiet: ReturnType<typeof setTimeout> | undefined;
}

/** The transcript row under the middle of the view, by its key, and where it is on screen. */
interface Anchor {
  readonly key: string;
  readonly top: number;
}

function middleRow(target: Element): Anchor | null {
  const box = target.getBoundingClientRect();
  const row = document
    .elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    ?.closest<HTMLElement>("[data-key]");
  const key = row?.dataset.key;
  if (row === null || row === undefined || key === undefined || !target.contains(row)) return null;
  return { key, top: row.getBoundingClientRect().top };
}

/** The height of each transcript row drawn now, by its key, with its kind and place in the list. */
function rowSizes(target: Element): ReadonlyMap<string, RowSize> {
  const sizes = new Map<string, RowSize>();
  for (const row of target.querySelectorAll<HTMLElement>(".tl-item[data-key]"))
    sizes.set(row.dataset.key ?? "", {
      height: row.offsetHeight,
      kind: row.dataset.kind ?? "row",
      index: Number(row.dataset.index),
    });
  return sizes;
}

/** A row kind as a mark's name takes it: lower case letters, digits and `_`, starting with a letter. */
function markWord(kind: string): string {
  const word = kind
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 20);
  return /^[a-z]/.test(word) ? word : `k${word}`;
}

/**
 * Measures how the page scrolls: for a sample of scroll gestures, how often it drew a frame, how long its longest
 * frames were, how far the scrolled element jumped between two frames, with the window's size and the engine; what
 * started the gesture (wheel steps and their size, scroll keys, a scrollbar press, or nothing: the app scrolled); and
 * for the largest one-frame jumps, how far the transcript's content moved on screen and how much it grew in that
 * frame, which tells a correction the reader never sees from the view jumping, and what the app wrote to the position
 * in that frame and how the finger moved, which tells a jump the app made from one the browser made against the finger
 * (a bounce). `report` sends each to the server's debug log. Returns the function that stops it.
 */
export function traceScrolling(report: (trace: ClientTraceReport) => void): () => void {
  let gesture: Gesture | null = null;
  let reports = 0;
  let lastReport = Number.NEGATIVE_INFINITY;
  /** Where the finger is on screen, or null with none down. */
  let finger: number | null = null;
  /** The latest inputs, newest last. */
  const inputs: Input[] = [];
  const note = (input: Input): void => {
    inputs.push(input);
    if (inputs.length > 64) inputs.shift();
  };

  const finish = (): void => {
    const ended = gesture;
    if (ended === null) return;
    gesture = null;
    clearTimeout(ended.quiet);
    const stats = ended.watch.stop();
    const moves = scrollMoves(ended.frames.map((frame) => frame.top));
    const during = inputs.filter((input) => input.at >= ended.started - LEAD_MS);
    const felt = stats.frames >= FEWEST_FRAMES && moves.movedPx >= LEAST_PX;
    if (!felt && (moves.maxJumpPx < JUMP_PX || during.length === 0)) return;
    reports += 1;
    lastReport = performance.now();
    const inTranscript = ended.target.closest("section[aria-label='Transcript']") !== null;
    const wheels = during.filter((input) => input.kind === "wheel").map((input) => input.px);
    const jumps: Record<string, number> = {};
    biggestJumps(ended.frames, JUMPS).forEach((jump, index) => {
      const name = `jump${index + 1}`;
      jumps[`${name}_px`] = Math.abs(jump.movedPx);
      jumps[`${name}_up`] = jump.movedPx < 0 ? 1 : 0;
      jumps[`${name}_frame`] = jump.frame;
      if (jump.seenPx !== null) jumps[`${name}_seen_px`] = Math.abs(jump.seenPx);
      if (jump.grewPx !== 0)
        jumps[`${name}_${jump.grewPx > 0 ? "grew" : "shrank"}_px`] = Math.abs(jump.grewPx);
      if (jump.wrotePx !== 0) {
        jumps[`${name}_wrote_px`] = Math.abs(jump.wrotePx);
        jumps[`${name}_wrote_up`] = jump.wrotePx < 0 ? 1 : 0;
        // Which writer: `adjust` (a row measured), `move` (following the end, going to a row) or `spare` (at rest).
        if (jump.wroteBy !== undefined) jumps[`${name}_wrote_by_${jump.wroteBy}`] = 1;
      }
      // The finger's move on screen in that frame (`finger_down`: pulling the view up the chat), or no finger down.
      if ((ended.frames[jump.frame]?.finger ?? null) === null) jumps[`${name}_no_finger`] = 1;
      else if (jump.fingerPx !== null) {
        jumps[`${name}_finger_px`] = Math.abs(jump.fingerPx);
        jumps[`${name}_finger_down`] = jump.fingerPx > 0 ? 1 : 0;
      }
      // The rows that came into or went from the list in that frame, nearest the chat's end: a row drawn for a frame, or
      // one row swapped for another, moves the view without any drawn row changing its height.
      const { came, went } = rowsCameAndWent(ended.sizes, jump.frame);
      if (came !== null) {
        jumps[`${name}_came_${markWord(came.kind)}_px`] = came.height;
        jumps[`${name}_came_from_last`] = came.fromLast;
      }
      if (went !== null) {
        jumps[`${name}_went_${markWord(went.kind)}_px`] = went.height;
        jumps[`${name}_went_from_last`] = went.fromLast;
      }
      // The drawn row whose height change made the jump, in its frame or the one before (none: a row not drawn, or
      // the list's estimate of one, changed).
      const after = ended.sizes[jump.frame];
      const row = rowBehindJump(ended.sizes, jump);
      if (row === null) {
        if (after !== undefined && after.size > 0) jumps[`${name}_row_none`] = 1;
        return;
      }
      jumps[`${name}_row_${markWord(row.kind)}_${row.changePx > 0 ? "grew" : "shrank"}_px`] =
        Math.abs(row.changePx);
      jumps[`${name}_row_index`] = row.index;
      jumps[`${name}_row_lag`] = row.lag;
      // 0: the last row drawn (the end of the chat when the view is at the end).
      jumps[`${name}_row_from_last`] =
        Math.max(...[...(after?.values() ?? [])].map((size) => size.index)) - row.index;
    });
    report({
      marks: {
        ...frameMarks(stats),
        scroll_ms: Math.round(performance.now() - ended.started),
        animations_start: ended.animationsAtStart,
        moved_px: moves.movedPx,
        max_jump_px: moves.maxJumpPx,
        still_frames: moves.stillFrames,
        wheel_events: wheels.length,
        ...(wheels.length > 0
          ? {
              wheel_px: Math.round(wheels.reduce((sum, px) => sum + px, 0)),
              wheel_min_px: Math.round(Math.min(...wheels) * 100) / 100,
              wheel_max_px: Math.round(Math.max(...wheels)),
            }
          : {}),
        keys: during.filter((input) => input.kind === "key").length,
        bar_presses: during.filter((input) => input.kind === "bar").length,
        ...jumps,
      },
      gaps: [...stats.longGaps],
      supported: ["scroll-frames", ...clientTags(), inTranscript ? "transcript" : "elsewhere"],
    });
  };

  const onScroll = (event: Event): void => {
    const target = event.target instanceof Element ? event.target : document.scrollingElement;
    if (target === null) return;
    if (gesture !== null && gesture.target !== target) finish();
    if (gesture === null) {
      if (reports >= MOST_REPORTS || performance.now() - lastReport < APART_MS) return;
      const inTranscript = target.closest("section[aria-label='Transcript']") !== null;
      let anchor = inTranscript ? middleRow(target) : null;
      const frames: ScrollFrame[] = [
        { top: target.scrollTop, height: target.scrollHeight, seen: null, wrote: 0, finger },
      ];
      written = 0;
      writtenBy.clear();
      const sizes: ReadonlyMap<string, RowSize>[] = [inTranscript ? rowSizes(target) : new Map()];
      gesture = {
        target,
        started: performance.now(),
        frames,
        sizes,
        watch: watchFrames(() => {
          let seen: number | null = null;
          if (anchor !== null) {
            const row = target.querySelector<HTMLElement>(`[data-key="${CSS.escape(anchor.key)}"]`);
            if (row !== null) seen = anchor.top - row.getBoundingClientRect().top;
          }
          const wroteBy = takeWriter();
          frames.push({
            top: target.scrollTop,
            height: target.scrollHeight,
            seen,
            wrote: written,
            ...(wroteBy === undefined ? {} : { wroteBy }),
            finger,
          });
          written = 0;
          sizes.push(inTranscript ? rowSizes(target) : new Map());
          if (inTranscript) anchor = middleRow(target);
        }),
        animationsAtStart: runningAnimations(),
        quiet: undefined,
      };
    }
    const current = gesture;
    clearTimeout(current.quiet);
    if (performance.now() - current.started > LONGEST_MS) {
      finish();
      return;
    }
    current.quiet = setTimeout(finish, QUIET_MS);
  };

  const onWheel = (event: WheelEvent): void => {
    const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? window.innerHeight : 1;
    note({
      at: performance.now(),
      kind: "wheel",
      px: Math.abs(event.deltaY || event.deltaX) * unit,
    });
  };
  const onKey = (event: KeyboardEvent): void => {
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable || target.closest("input, textarea") !== null)
    )
      return;
    if (SCROLL_KEYS.has(event.key)) note({ at: performance.now(), kind: "key", px: 0 });
  };
  // A press on an element outside its content box (its scrollbar) can drag or page it.
  const onPointer = (event: PointerEvent): void => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (event.offsetX > target.clientWidth || event.offsetY > target.clientHeight)
      note({ at: performance.now(), kind: "bar", px: 0 });
  };
  const onTouch = (event: TouchEvent): void => {
    finger = event.touches[0]?.clientY ?? null;
  };

  const listening = { capture: true, passive: true } as const;
  document.addEventListener("scroll", onScroll, listening);
  document.addEventListener("wheel", onWheel, listening);
  document.addEventListener("keydown", onKey, listening);
  document.addEventListener("pointerdown", onPointer, listening);
  for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"] as const)
    document.addEventListener(type, onTouch, listening);
  return () => {
    document.removeEventListener("scroll", onScroll, { capture: true });
    document.removeEventListener("wheel", onWheel, { capture: true });
    document.removeEventListener("keydown", onKey, { capture: true });
    document.removeEventListener("pointerdown", onPointer, { capture: true });
    for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"] as const)
      document.removeEventListener(type, onTouch, { capture: true });
    if (gesture !== null) {
      clearTimeout(gesture.quiet);
      gesture.watch.stop();
      gesture = null;
    }
  };
}
