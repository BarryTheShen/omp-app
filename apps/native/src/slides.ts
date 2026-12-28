/**
 * How tall a panel in the keyboard's place under a message box is, `open` (0 to 1) of the way: the room the keyboard
 * leaves of its full height, less the home indicator's, which the box keeps below itself, so the box stays where it is as
 * one gives way to the other. In a view that ends above the window's bottom edge, by `below`, only what is over the
 * view counts.
 */
export function panelRoom(
  keyboard: { readonly full: number; readonly now: number },
  home: number,
  below: number,
  open: number,
): number {
  "worklet";
  const full = Math.max(keyboard.full - below, 0);
  const under = Math.max(keyboard.now - below, 0) + Math.max(home - below - keyboard.now, 0);
  return Math.min(Math.max(full - under, 0), Math.max(full - Math.max(home - below, 0), 0) * open);
}

/** A box this far from its place for a frame is seen there, also when it comes back at once. */
const FLASH_PT = 60;
/** A box's layout comes this many frames after the keyboard's, at most. */
const LATE_FRAMES = 3;
/** A move is judged by the frames after it: this many still ones make it a jump. */
const STILL_FRAMES = 12;

/** What `watchBox` knows of the frames before. */
export interface BoxWatch {
  /** Where the box stands: its bottom edge plus the room taken under it, the same at every height of the keyboard. */
  readonly rest: number | null;
  /** The room under it in the last frames. */
  readonly under: readonly number[];
  /** The frames it has been elsewhere with nothing moving under it. */
  readonly still: number;
  /** The farthest it was from there since it left, beyond what coming late explains. */
  readonly worst: number;
  /** Frames left until it is known where the box stands: it came in while the keyboard moved. */
  readonly coming: number;
  /** The keyboard's height in the last frame. */
  readonly keyboard: number;
}
export const UNSEEN: BoxWatch = {
  rest: null,
  under: [],
  still: 0,
  worst: 0,
  coming: 0,
  keyboard: 0,
};

/** A message box in one frame: its bottom edge, the room taken `under` it, and the keyboard, `moving` as iOS tells it. */
export interface BoxFrame {
  readonly bottom: number;
  readonly under: number;
  readonly keyboard: number;
  readonly moving: boolean;
}

/**
 * Tells a message box that jumps from one that follows the keyboard. A box behind the keyboard by a frame or three is off
 * by as much as the keyboard moved in them, and then right again: no jump, however fast the keyboard goes. One that stays
 * off once the keyboard rests has moved by itself, and one off by more than `FLASH_PT` beyond that was seen elsewhere. A
 * slow glide of its own is none. One that comes in while the keyboard moves is behind it from its first frame on: where it
 * stands is read once that rests (36 pt were told of the Workbench's box beside a closing keyboard, where the film has it
 * at its place, 2026-12-28). `most`: a move up to this much is none.
 */
export function watchBox(
  watch: BoxWatch,
  { bottom, under, keyboard, moving }: BoxFrame,
  most: number,
): { readonly watch: BoxWatch; readonly jump: number | null } {
  "worklet";
  const place = bottom + under;
  const lately = [...watch.under.slice(-LATE_FRAMES), under];
  const known = { under: lately, still: 0, worst: 0, coming: 0, keyboard };
  if (watch.rest === null || watch.coming > 0) {
    const goes = watch.rest === null ? moving : keyboard !== watch.keyboard;
    const coming = goes ? LATE_FRAMES + 1 : Math.max(watch.coming - 1, 0);
    return { watch: { ...known, rest: place, coming }, jump: null };
  }
  const moved = Math.max(...lately) - Math.min(...lately);
  const off = place - watch.rest;
  if (Math.abs(off) <= most) {
    return {
      watch: { ...known, rest: moved > 0 ? watch.rest : place },
      jump: Math.abs(watch.worst) > FLASH_PT ? watch.worst : null,
    };
  }
  const worst = Math.abs(off) > Math.max(Math.abs(watch.worst), moved + most) ? off : watch.worst;
  const still = moved > 0 ? 0 : watch.still + 1;
  if (still < STILL_FRAMES)
    return { watch: { ...known, rest: watch.rest, still, worst }, jump: null };
  return { watch: { ...known, rest: place }, jump: worst };
}

/** How a watched part moved from one frame to the next, in points. */
export interface FrameMove {
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
}

/** The largest part of a move, and which way it went: 76 pt of the chat list alone (2026-12-28) did not say what moved. */
export function mostOf({ dx, dy, dw, dh }: FrameMove): {
  readonly way: string;
  readonly px: number;
} {
  const [x, y, width, height] = [Math.abs(dx), Math.abs(dy), Math.abs(dw), Math.abs(dh)];
  const px = Math.max(x, y, width, height);
  if (px === width) return { way: "its width", px };
  if (px === height) return { way: "its height", px };
  if (px === x) return { way: "to the side", px };
  return { way: dy > 0 ? "down" : "up", px };
}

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
