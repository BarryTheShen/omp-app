import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LABELS, regionAt } from "../qml/panedrop.mjs";

describe("a chat dropped on a window", () => {
  test("lands in the middle rectangle, else on the nearest edge", () => {
    expect(regionAt(400, 200, 200, 100)).toBe("center");
    expect(regionAt(400, 200, 10, 100)).toBe("left");
    expect(regionAt(400, 200, 390, 100)).toBe("right");
    expect(regionAt(400, 200, 200, 10)).toBe("up");
    expect(regionAt(400, 200, 200, 190)).toBe("down");
    // Just outside the middle rectangle, nearer the top than the left.
    expect(regionAt(400, 200, 120, 40)).toBe("up");
    expect(regionAt(400, 200, 400, 100)).toBeNull();
  });

  test("says what the web's guides say", () => {
    const source = readFileSync(
      join(import.meta.dir, "../../ui/src/workspace/DropGuides.tsx"),
      "utf8",
    );
    const words = source.match(/const PANE_WORDS[^=]*= \{([^}]*)\}/)?.[1] ?? "";
    const web = Object.fromEntries(
      [...words.matchAll(/(\w+): "([^"]+)"/g)].map((match) => [match[1], match[2]]),
    );
    expect([LABELS.center, LABELS.left, LABELS.right, LABELS.up, LABELS.down]).toEqual([
      web.center,
      web.left,
      web.right,
      web.top,
      web.bottom,
    ]);
  });
});
