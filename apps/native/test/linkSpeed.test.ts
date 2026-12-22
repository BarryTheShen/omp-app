import { describe, expect, test } from "bun:test";
import { LinkSpeed } from "../src/linkSpeed";

const KB = 1024;

describe("LinkSpeed", () => {
  test("a link with no reads yet is not slow, and the fast size is picked", () => {
    const speed = new LinkSpeed();
    expect(speed.kbPerSecond).toBeUndefined();
    expect(speed.slow).toBe(false);
    expect(speed.pick(128, 32)).toBe(128);
  });

  test("small reads say nothing of the speed: their time is the round trip", () => {
    const speed = new LinkSpeed();
    speed.note(2 * KB, 4_000);
    expect(speed.kbPerSecond).toBeUndefined();
    expect(speed.slow).toBe(false);
  });

  test("the median of the recent reads decides: one fast read on a slow link does not make it fast", () => {
    const speed = new LinkSpeed();
    // 254 KB in 73 s, as the owner's phone read an older window (2026-12-22).
    speed.note(254 * KB, 73_000);
    speed.note(128 * KB, 20_000);
    speed.note(128 * KB, 100);
    expect(speed.slow).toBe(true);
    expect(speed.pick(128, 32)).toBe(32);
    // The link got fast: the newest reads push the slow ones out.
    for (let read = 0; read < 5; read += 1) speed.note(128 * KB, 200);
    expect(speed.slow).toBe(false);
  });
});
