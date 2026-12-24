import { expect, test } from "bun:test";
import { FRAME_CONTEXT_BYTES, FrameContext } from "../src";

test("the context is the last 32 KB of the frames so far, whatever their sizes", () => {
  const context = new FrameContext();
  expect(context.before).toBeUndefined();
  let all = Buffer.alloc(0);
  let byte = 0;
  for (const size of [
    1, 200, 0, 30_000, 5_000, 32_768, 40_000, 90_000, 7, 20_000, 20_000, 20_000,
  ]) {
    const frame = Uint8Array.from({ length: size }, () => (byte = (byte * 31 + 7) % 251));
    context.add(frame);
    all = Buffer.concat([all, frame]);
    const last = all.subarray(Math.max(0, all.length - FRAME_CONTEXT_BYTES));
    expect(Buffer.compare(Buffer.from(context.before ?? []), last)).toBe(0);
  }
});
