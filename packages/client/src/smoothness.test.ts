import { describe, expect, test } from "bun:test";
import type { DeviceEvent } from "@omp-app/contracts";
import { Smoothness } from "./smoothness";

function watch() {
  const told: DeviceEvent[] = [];
  const from: number[] = [];
  const smooth = new Smoothness((event, began) => {
    told.push(event);
    from.push(began);
  });
  return { smooth, told, from };
}

describe("a page's smoothness", () => {
  test("a tick 200 ms late is a spike from the tick before; 2 s, a freeze with the script that held it", () => {
    const { smooth, told, from } = watch();
    smooth.tick(10_300, 120);
    smooth.tick(10_640, 340);
    smooth.tick(50_000, 2_500, "event-listener · onScroll · index.js");
    expect(told).toEqual([
      { type: "hitch", ms: 340 },
      { type: "freeze", ms: 2_500, where: "event-listener · onScroll · index.js" },
    ]);
    expect(from).toEqual([10_300, 47_500]);
  });

  test("a scroll's frames: the longest gap and how many came over 33 ms; told when the scroll has ended", () => {
    const { smooth, told } = watch();
    smooth.scroll(1_000);
    for (const at of [1_016, 1_032, 1_090, 1_106, 1_200]) smooth.frame(at);
    smooth.scroll(1_200);
    smooth.tick(1_500, 100);
    expect(told).toEqual([]);
    smooth.tick(1_900, 100);
    expect(told).toEqual([{ type: "scroll", ms: 200, frames: 5, worstMs: 94, slowFrames: 2 }]);
    expect(smooth.wantsFrames).toBe(false);
  });

  test("typing: from each key to the frame that showed it, told once the person pauses", () => {
    const { smooth, told } = watch();
    smooth.key(100);
    smooth.frame(116);
    smooth.key(300);
    smooth.frame(520);
    smooth.key(700);
    expect(smooth.wantsFrames).toBe(true);
    smooth.frame(710);
    smooth.tick(1_000, 100);
    expect(told).toEqual([]);
    smooth.tick(2_300, 100);
    expect(told).toEqual([{ type: "typing", keys: 3, worstMs: 220, meanMs: 82 }]);
  });

  test("three clicks within a second in one spot are a rage click; spread out or slow, they are not", () => {
    const { smooth, told } = watch();
    smooth.click(0, 100, 100, "Send");
    smooth.click(300, 104, 102, "Send");
    smooth.click(600, 200, 100, "Send");
    smooth.click(2_000, 100, 100, "Send");
    smooth.click(2_600, 100, 100, "Send");
    smooth.click(3_700, 100, 100, "Send");
    expect(told).toEqual([]);
    smooth.click(3_900, 101, 101, "Send");
    smooth.click(4_000, 102, 99, "Send");
    expect(told.map((event) => [event.type, event.name])).toEqual([["rage-click", "Send"]]);
  });

  test("fingers that go down to scroll, one after another in one spot, are no rage click", () => {
    const { smooth, told } = watch();
    for (const at of [0, 250, 500, 750]) {
      smooth.click(at, 100, 100, "chat");
      smooth.dragged();
    }
    expect(told).toEqual([]);
  });

  test("a swipe that nothing took is told once it is tried again; a single one, or one the other way, is not", () => {
    const { smooth, told } = watch();
    smooth.lostSwipe(0, "right", "Chat");
    smooth.lostSwipe(2_000, "right", "Chat");
    smooth.lostSwipe(2_400, "left", "Chat");
    expect(told).toEqual([]);
    smooth.lostSwipe(2_900, "left", "Chat");
    smooth.lostSwipe(3_300, "left", "Chat");
    expect(told).toEqual([{ type: "dead-click", name: "Chat" }]);
  });
});
