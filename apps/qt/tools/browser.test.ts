import { describe, expect, test } from "bun:test";
import { browserName, coordinatesOf, inputLine, keyInput, modifiersOf } from "../qml/browser.mjs";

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

describe("the live page's input on its way", () => {
  const move = (x: number) => ({ kind: "mouse", type: "mouseMoved", x, y: 0, button: "none", modifiers: 0 });
  const wheel = (deltaY: number) => ({ kind: "wheel", x: 1, y: 1, deltaX: 0, deltaY, modifiers: 0 });
  /** A line whose answers come when the test says so. */
  function line() {
    const sent: Record<string, unknown>[] = [];
    const answers: (() => void)[] = [];
    const inputs = inputLine((input: Record<string, unknown>, done: () => void) => {
      sent.push(input);
      answers.push(done);
    });
    return { sent, inputs, answer: () => answers.shift()?.() };
  }

  test("on a silent line a hundred moves are a few, and the pointer ends where it is", () => {
    const { sent, inputs, answer } = line();
    for (let x = 1; x <= 100; x += 1) inputs.add(move(x));
    expect(sent).toHaveLength(4);
    answer();
    expect(sent.at(-1)).toEqual(move(100));
  });

  test("the wheel's steps add up while they wait", () => {
    const { sent, inputs, answer } = line();
    for (let step = 0; step < 10; step += 1) inputs.add(wheel(100));
    answer();
    expect(sent.reduce((sum, input) => sum + (input.deltaY as number), 0)).toBe(1_000);
  });

  test("a press goes at once, after the move that waited", () => {
    const { sent, inputs } = line();
    for (let x = 1; x <= 9; x += 1) inputs.add(move(x));
    const press = { ...move(9), type: "mousePressed" };
    inputs.add(press);
    expect(sent.slice(-2)).toEqual([move(9), press]);
  });
});
