import { describe, expect, test } from "bun:test";
import { browserName, coordinatesOf, keyInput, modifiersOf } from "../qml/browser.mjs";

describe("browser panel helpers", () => {
  test("names relay browsers by browser and major version", () => {
    expect(browserName(null)).toBe("your browser");
    expect(browserName("Edg/151.0.3405.0")).toBe("Edge 151");
    expect(browserName("Chrome/132.4.0")).toBe("Chrome 132");
    expect(browserName("Firefox/128")).toBe("Firefox/128");
  });

  test("maps keyboard modifiers to CDP bits", () => {
    expect(modifiersOf({ altKey: true, ctrlKey: false, metaKey: true, shiftKey: true })).toBe(13);
  });

  test("maps displayed coordinates into the page's pixels", () => {
    expect(
      coordinatesOf(
        110,
        70,
        { x: 10, y: 20, width: 200, height: 100 },
        { width: 1000, height: 500 },
      ),
    ).toEqual({ x: 500, y: 250 });
    expect(coordinatesOf(1, 1, null, { width: 100, height: 100 })).toEqual({ x: 0, y: 0 });
  });

  test("sends key text only on key down and keeps page-owned key input shapes", () => {
    const key = {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      isComposing: false,
    };
    expect(keyInput(key, "keyDown")).toEqual({
      kind: "key",
      type: "keyDown",
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      modifiers: 0,
      text: "\r",
    });
    expect(keyInput(key, "keyUp")).toEqual({
      kind: "key",
      type: "keyUp",
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      modifiers: 0,
    });
    expect(keyInput({ ...key, key: "a", code: "KeyA", keyCode: 65 }, "keyDown").text).toBe("a");
  });

  test("leaves modifiers, composing input, and paste to the local app", () => {
    const base = {
      key: "v",
      code: "KeyV",
      keyCode: 86,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      isComposing: false,
    };
    expect(keyInput({ ...base, key: "Shift" }, "keyDown")).toBeNull();
    expect(keyInput({ ...base, isComposing: true }, "keyDown")).toBeNull();
    expect(keyInput({ ...base, ctrlKey: true }, "keyDown")).toBeNull();
    expect(keyInput({ ...base, key: "Insert", shiftKey: true }, "keyDown")).toBeNull();
  });
});
