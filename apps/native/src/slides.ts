/** How a watched part moved from one frame to the next, in points. */
export interface FrameMove {
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
}

/** A sideways move is judged by the frames after it: this many still ones make it a jump. */
const STILL_FRAMES = 12;

/** What `watchMove` knows of the frames before: a sideways move not judged yet, and how long ago the last slide moved. */
export interface MoveWatch {
  readonly held: FrameMove | null;
  /** Frames left until the held move is a jump, or until a slide counts as over. */
  readonly left: number;
  readonly sliding: boolean;
}
export const STILL: MoveWatch = { held: null, left: 0, sliding: false };

/**
 * Tells a part that jumps from its whole screen sliding sideways under it (the chats drawer or the side panel opening, a
 * thread's page over the chat): in a slide only its x changes, in several frames; a jump is one move and then rest.
 * The frames are not all of a slide's: the watcher looks 120 times a second and iOS moves a page 60 times, so a still
 * frame between two moves does not end it (27 of the model chip's reports in five minutes were one page's slides,
 * 2026-12-22). A move that also changes the part's height, width or y is a jump at once. `most`: a move up to this much
 * is none.
 */
export function watchMove(
  watch: MoveWatch,
  move: FrameMove,
  most: number,
): { readonly watch: MoveWatch; readonly jump: FrameMove | null } {
  "worklet";
  const { dx, dy, dw, dh } = move;
  if (dy !== 0 || dw !== 0 || dh !== 0) {
    const large = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dw), Math.abs(dh)) > most;
    return { watch, jump: large ? move : null };
  }
  if (dx !== 0) {
    const goesOn = watch.sliding || watch.held !== null || Math.abs(dx) <= most;
    return {
      watch: { held: goesOn ? null : move, left: STILL_FRAMES, sliding: goesOn },
      jump: null,
    };
  }
  if (watch.left === 0) return { watch, jump: null };
  const left = watch.left - 1;
  if (left > 0) return { watch: { held: watch.held, left, sliding: watch.sliding }, jump: null };
  return { watch: { held: null, left: 0, sliding: false }, jump: watch.held };
}
