/** How a watched part moved from one frame to the next, in points. */
export interface FrameMove {
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
}

/** A move is judged by the frames after it: this many still ones make it a jump. */
const STILL_FRAMES = 12;

/** What `watchMove` knows of the frames before: a move not judged yet, and how long ago the last slide moved. */
export interface MoveWatch {
  readonly held: FrameMove | null;
  /** Frames left until the held move is a jump, or until a slide counts as over. */
  readonly left: number;
  readonly sliding: boolean;
  /** Which way the held move or the slide goes: the signs of its x and y. */
  readonly wayX: number;
  readonly wayY: number;
}
export const STILL: MoveWatch = { held: null, left: 0, sliding: false, wayX: 0, wayY: 0 };

/**
 * Tells a part that jumps from one that slides: with its whole screen (the chats drawer or the side panel opening, a
 * thread's page over the chat), or with the message box as the keyboard comes and goes. A slide moves the same way in
 * several frames and keeps its size; a jump is one move and then rest, or back. The frames are not all of a slide's: the
 * watcher looks 120 times a second and iOS moves a page 60 times, so a still frame between two moves does not end it
 * (27 of the model chip's reports in five minutes were one page's slides, 2026-12-22; 20 in 80 ms were the keyboard's,
 * 2026-12-23). A move that also changes the part's height or width is a jump at once. `most`: a move up to this much is
 * none.
 */
export function watchMove(
  watch: MoveWatch,
  move: FrameMove,
  most: number,
): { readonly watch: MoveWatch; readonly jump: FrameMove | null } {
  "worklet";
  const { dx, dy, dw, dh } = move;
  if (dw !== 0 || dh !== 0) {
    const large = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dw), Math.abs(dh)) > most;
    return { watch, jump: large ? move : null };
  }
  if (dx !== 0 || dy !== 0) {
    const wayX = Math.sign(dx);
    const wayY = Math.sign(dy);
    const goesOn =
      (watch.sliding || watch.held !== null) && watch.wayX === wayX && watch.wayY === wayY;
    const sliding = goesOn || Math.max(Math.abs(dx), Math.abs(dy)) <= most;
    return {
      watch: { held: sliding ? null : move, left: STILL_FRAMES, sliding, wayX, wayY },
      jump: goesOn ? null : watch.held,
    };
  }
  if (watch.left === 0) return { watch, jump: null };
  const left = watch.left - 1;
  if (left > 0) return { watch: { ...watch, left }, jump: null };
  return { watch: STILL, jump: watch.held };
}
