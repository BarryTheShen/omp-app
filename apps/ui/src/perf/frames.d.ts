/** How the page drew frames over a span: from the time of each frame as `requestAnimationFrame` ran it. */
export interface FrameStats {
    readonly frames: number;
    /** The median and the 95th percentile of the time between frames, and the longest. */
    readonly p50: number;
    readonly p95: number;
    readonly max: number;
    /** Frames longer than LONG_FRAME_MS, and the time spent in them beyond one 60 Hz frame. */
    readonly longFrames: number;
    readonly blockedMs: number;
    /** Each long frame's length, in the order they came. */
    readonly longGaps: readonly number[];
    /**
     * The mean time between frames, stalls left out (up to STEADY_FRAME_MS), to 0.01 ms. A screen's own pace shows: 6.94 at
     * 144 Hz, 16.67 at 60 Hz; WebKitGTK's fallback timer sleeps 16 ms a frame, about 16.1 to 16.3 with its work.
     */
    readonly steadyMean: number;
}
/** The statistics of frames drawn at `times` (milliseconds, in order). */
export declare function frameStats(times: readonly number[]): FrameStats;
/** How far a scrolled element moved between frames, from its `scrollTop` at each frame. */
export interface ScrollMoves {
    readonly movedPx: number;
    /** The largest move between two frames: a large one is the content jumping instead of gliding. */
    readonly maxJumpPx: number;
    /** Frames in which it did not move, between its first and last move. */
    readonly stillFrames: number;
}
export declare function scrollMoves(tops: readonly number[]): ScrollMoves;
/**
 * Which of the transcript's writers moved the position: TanStack Virtual's correction for a row measured at a new height
 * (`adjust`), a move to a place (`move`: following the chat's end, going to a row), or the spare room set at rest
 * (`spare`).
 */
export type ScrollWriter = "adjust" | "move" | "spare";
/**
 * One frame of a scroll as the page drew it: the element's position and scroll height, how far the content under the
 * middle of the view moved on screen since the frame before (up positive, as the position; null when unknown), what the
 * app itself wrote to the position since the frame before (down positive), and where the finger was on screen (its
 * `clientY`; null with no finger down).
 */
export interface ScrollFrame {
    readonly top: number;
    readonly height: number;
    readonly seen: number | null;
    readonly wrote: number;
    /** The writer that wrote the most in the frame, when the app wrote. */
    readonly wroteBy?: ScrollWriter;
    readonly finger: number | null;
}
/**
 * A frame in which the position changed: by how much (down positive), how far the content on screen moved, and how much
 * the scrolled content grew in that frame. A position change the screen did not show (`seenPx` near 0, the content
 * grown by about as much) is a correction for content added or measured above; one it showed is the view jumping. The
 * app's own writes in that frame and the finger's move on screen (down positive, which pulls the view up the chat; null
 * unless a finger was down in both frames) tell a jump the app wrote from one the browser made, such as a bounce.
 */
export interface ScrollJump {
    readonly frame: number;
    readonly movedPx: number;
    readonly seenPx: number | null;
    readonly grewPx: number;
    readonly wrotePx: number;
    readonly wroteBy?: ScrollWriter;
    readonly fingerPx: number | null;
}
/** The `count` frames whose position changed most, largest first. */
export declare function biggestJumps(frames: readonly ScrollFrame[], count: number): readonly ScrollJump[];
/** A transcript row's height in one frame, and what it is: its kind and its place in the list. */
export interface RowSize {
    readonly height: number;
    readonly kind: string;
    readonly index: number;
}
/** The row drawn in both frames whose height changed most between them (grew positive); null when none changed. */
export declare function biggestRowChange(before: ReadonlyMap<string, RowSize>, after: ReadonlyMap<string, RowSize>): {
    readonly kind: string;
    readonly index: number;
    readonly changePx: number;
} | null;
/**
 * The row behind a jump: a row's own height changes in the jump's frame, or one frame before it (the list's total
 * height, and so the position, follows on its next render). Of the two, the change closest to the content's growth in
 * the jump's frame, with how many frames before the jump it came (`lag`); null when no drawn row changed in either.
 */
export declare function rowBehindJump(sizes: readonly ReadonlyMap<string, RowSize>[], jump: ScrollJump): {
    readonly kind: string;
    readonly index: number;
    readonly changePx: number;
    readonly lag: 0 | 1;
} | null;
/** A row drawn in one frame and not the other, with how many rows are drawn after it in the frame it is in. */
export interface RowInOut extends RowSize {
    readonly fromLast: number;
}
/**
 * Of the rows drawn in only one of a jump's frame and the frame before it, the last in the list that came and the last
 * that went (null: none). Rows also come and go at the top of the drawn window as the view moves; the last ones are the
 * ones at the chat's end, where a row shown for a frame (a swapped or briefly drawn row) makes the view jump.
 */
export declare function rowsCameAndWent(sizes: readonly ReadonlyMap<string, RowSize>[], frame: number): {
    readonly came: RowInOut | null;
    readonly went: RowInOut | null;
};
/** Records the time of every frame, and runs `onFrame` in each, until `stop`. */
export declare function watchFrames(onFrame?: () => void): {
    readonly stop: () => FrameStats;
};
/** What a frame report says about the page that sent it: the desktop window or a browser, and the engine. */
export declare function clientTags(): readonly string[];
/** A report's numbers about the frames and the window they were drawn in. */
export declare function frameMarks(stats: FrameStats): Record<string, number>;
/** Animations and transitions running in the page now (0 where the engine can't list them). */
export declare function runningAnimations(): number;
