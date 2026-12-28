import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  type TouchedElement,
  touchedControl,
  touchedElement,
  touchedName,
  touchedPlace,
} from "../src/touched";

/** The innermost of elements drawn from `props`, outermost first. */
const inside = (...props: Record<string, unknown>[]): TouchedElement | null =>
  props.reduce<TouchedElement | null>(
    (around, memoizedProps) => ({ return: around, memoizedProps }),
    null,
  );

describe("what a finger went down on", () => {
  test("is what the view the touch hit was drawn from, as React Native keeps it", () => {
    const icon = inside({ accessibilityLabel: "Stop" }, {});
    expect(touchedElement({ target: { __internalInstanceHandle: icon } })).toBe(icon);
    expect(touchedElement({ target: null })).toBeNull();
    // A field of its own: with one that has it no more, no tap has a name, and nothing says so.
    const { pathname } = new URL(
      "../node_modules/react-native/src/private/webapis/dom/nodes/ReactNativeElement.js",
      import.meta.url,
    );
    expect(readFileSync(pathname, "utf8")).toContain("this.__internalInstanceHandle = ");
  });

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

  test("answers a tap when it or something around it does: a button's icon, not the bar beside it", () => {
    const press = () => {};
    expect(touchedControl(inside({ accessibilityLabel: "Bar" }, { onPress: press }, {}))).toBe(
      true,
    );
    expect(touchedControl(inside({}, { accessibilityRole: "button" }, { style: {} }))).toBe(true);
    expect(touchedControl(inside({ accessibilityLabel: "Bar" }, { style: {} }))).toBe(false);
    // Not known: a list that stays is less than one that leaves its reader's place.
    expect(touchedControl(null)).toBe(true);
  });

  test("a long name, a chat's title say, is cut", () => {
    expect(touchedName(inside({ accessibilityLabel: "a".repeat(90) }))).toBe(`${"a".repeat(39)}…`);
  });
});
