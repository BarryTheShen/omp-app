/** How much of what came before a frame is packed against. Raw deflate looks no further back. */
export const FRAME_CONTEXT_BYTES = 32 * 1024;
/**
 * The first byte of a message that is packed against the ones before it (`FRAMES_CONTEXT_PARAM`); the packed frame
 * follows. No raw-deflated message begins with it: its block type is the one that is never used.
 */
export const FRAME_CONTEXT_MARK = 0x07;

/**
 * The last {@link FRAME_CONTEXT_BYTES} of the frames one link carried, as both its ends know them: the server packs each
 * frame against them, the client unpacks it with them, and both then add it. One for each link, from its first message.
 */
export class FrameContext {
  readonly #kept = new Uint8Array(2 * FRAME_CONTEXT_BYTES);
  #end = 0;

  /** What the next frame is packed against; undefined before the first. Good until the next `add`. */
  get before(): Uint8Array | undefined {
    if (this.#end === 0) return undefined;
    return this.#kept.subarray(Math.max(0, this.#end - FRAME_CONTEXT_BYTES), this.#end);
  }

  /** `frame` went over the link, unpacked. */
  add(frame: Uint8Array): void {
    const last = frame.subarray(Math.max(0, frame.length - FRAME_CONTEXT_BYTES));
    if (this.#end + last.length > this.#kept.length) {
      this.#kept.copyWithin(0, this.#end - FRAME_CONTEXT_BYTES, this.#end);
      this.#end = FRAME_CONTEXT_BYTES;
    }
    this.#kept.set(last, this.#end);
    this.#end += last.length;
  }
}
