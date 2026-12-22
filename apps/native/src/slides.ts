/** How a watched part moved from one frame to the next, in points. */
export interface FrameMove {
  readonly dx: number;
  readonly dy: number;
  readonly dw: number;
  readonly dh: number;
}

/**
 * Whether a move is one frame of the whole screen sliding sideways (the chats drawer or the side panel opening), not
 * the part jumping: only its x changes, and it changed the frame before too. A jump is over in one frame. The drawer's
 * slides filled the model chip's reports (about 16 pt a frame, its size unchanged).
 */
export function isSlide(move: FrameMove, dxBefore: number): boolean {
  "worklet";
  return move.dx !== 0 && dxBefore !== 0 && move.dy === 0 && move.dw === 0 && move.dh === 0;
}
