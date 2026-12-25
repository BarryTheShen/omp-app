import { describe, expect, test } from "bun:test";
import { type TouchedElement, touchedName, touchedPlace } from "../src/touched";

/** The innermost of elements drawn from `props`, outermost first. */
const inside = (...props: Record<string, unknown>[]): TouchedElement | null =>
  props.reduce<TouchedElement | null>(
    (around, memoizedProps) => ({ return: around, memoizedProps }),
    null,
  );

describe("what a finger went down on", () => {
  test("is the nearest thing with a name: a button around its icon, not the list around the button", () => {
    const icon = inside(
      { accessibilityLabel: "Chat list" },
      { accessibilityLabel: "Stop" },
      {},
      { style: {} },
    );
    expect(touchedName(icon)).toBe("Stop");
  });

  test("has none where nothing around it is named", () => {
    expect(touchedName(inside({}, { accessibilityLabel: "" }))).toBeNull();
    expect(touchedName(null)).toBeNull();
  });

  test("is told by its place on the screen where it has no name", () => {
    expect(touchedPlace(195, 760, { width: 390, height: 844 })).toBe("at 50%, 90%");
  });

  test("a long name, a chat's title say, is cut", () => {
    expect(touchedName(inside({ accessibilityLabel: "a".repeat(90) }))).toBe(`${"a".repeat(39)}…`);
  });
});
