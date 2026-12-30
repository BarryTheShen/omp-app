import { expect, test } from "bun:test";
import { notWords, numbers, pick, plain } from "../../web/robot/choices";
import { inReach, pressable, thingsOf } from "../scripts/robot";

/** An element as Maestro's driver tells it. */
const element = (
  elementType: number,
  label: string,
  [X, Y, Width, Height]: readonly [number, number, number, number],
  children: unknown[] = [],
) => ({
  elementType,
  label,
  value: null,
  identifier: "",
  enabled: true,
  frame: { X, Y, Width, Height },
  children,
});
const screen = (...children: unknown[]) =>
  thingsOf({
    axElement: {
      ...element(0, "", [0, 0, 0, 0], [element(2, "omp app", [0, 0, 390, 844], children)]),
    },
  } as never);

const names = (things: readonly { name: string }[]) => things.map(({ name }) => name);

test("a finger reaches what has its middle on the screen and over the keyboard", () => {
  const things = screen(
    element(9, "Details", [340, 50, 40, 40]),
    element(9, "of the page beside it", [400, 50, 40, 40]),
    element(9, "Send", [340, 480, 40, 40]),
    element(9, "under the keyboard", [340, 700, 40, 40]),
    element(19, "", [0, 520, 390, 324], [element(20, "q", [4, 530, 30, 40])]),
  );
  expect(names(inReach(things)).filter((name) => name !== "omp app" && name !== "")).toEqual([
    "Details",
    "Send",
  ]);
});

test("a keyboard said to begin at the screen's top covers only what its keys do", () => {
  const keyboard = (...keys: unknown[]) =>
    screen(
      element(9, "Details", [340, 50, 40, 40]),
      element(9, "Send", [340, 360, 40, 40]),
      element(9, "under the keyboard", [340, 700, 40, 40]),
      element(19, "", [0, 0, 390, 844], keys),
    );
  const reached = (things: ReturnType<typeof screen>) =>
    names(inReach(things)).filter((name) => name !== "omp app" && name !== "");
  const keys = [element(20, "tab", [4, 460, 60, 40]), element(20, "q", [4, 530, 30, 40])];
  expect(reached(keyboard(...keys))).toEqual(["Details", "Send"]);
  expect(reached(keyboard())).toEqual(["Details"]);
});

test("with an alert up the robot reaches only what the alert holds", () => {
  const things = screen(
    element(9, "Send", [300, 760, 60, 40]),
    element(9, "Copy reply", [180, 440, 40, 20]),
    element(
      7,
      "Can't open that link",
      [60, 340, 270, 160],
      [
        element(48, "It is outside this chat's folder.", [80, 380, 230, 40]),
        element(9, "OK", [60, 455, 270, 44]),
      ],
    ),
  );
  expect(names(pressable(things))).toEqual(["OK"]);
});

test("the robot presses buttons with a name, and none that would end its run", () => {
  const things = screen(
    element(9, "New chat", [10, 50, 80, 40]),
    element(9, "", [100, 50, 40, 40]),
    element(48, "only words", [150, 50, 80, 40]),
    element(9, "Forget server", [10, 150, 80, 40]),
    element(9, "Remove This iPhone", [10, 200, 80, 40]),
    element(9, "Remove tag ios", [10, 250, 80, 40]),
  );
  expect(names(pressable(things))).toEqual(["New chat", "Remove tag ios"]);
});

test("the same seed makes the same choices, and what weighs nothing is never chosen", () => {
  const chosen = (seed: number) => {
    const random = numbers(seed);
    return Array.from({ length: 200 }, () =>
      pick(random, ["often", "seldom", "never"], (one) => ({ often: 9, seldom: 1 })[one] ?? 0),
    );
  };
  expect(chosen(7)).toEqual(chosen(7));
  expect(chosen(7)).not.toEqual(chosen(8));
  expect(new Set(chosen(7))).toEqual(new Set(["often", "seldom"]));
  expect(chosen(7).filter((one) => one === "often").length).toBeGreaterThan(150);
});

test("a name that counts or tells the time is one name; what was not there, written out, is found", () => {
  expect(plain("Long chat, 3 min ago")).toBe(plain("Long chat, 14 min ago"));
  const things = screen(
    element(48, "undefined tokens", [10, 50, 80, 40]),
    element(48, "left undefinedly", [10, 90, 80, 40]),
    element(9, "NaN %", [10, 130, 80, 40]),
  );
  expect(notWords(names(things))).toEqual(["undefined tokens", "NaN %"]);
});
