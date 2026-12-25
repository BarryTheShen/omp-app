import type { BrowserInput } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { InputLine } from "./inputLine";

const move = (x: number): BrowserInput => ({
  kind: "mouse",
  type: "mouseMoved",
  x,
  y: 0,
  button: "none",
  clickCount: 0,
  modifiers: 0,
});
const press = (x: number): BrowserInput => ({ ...move(x), type: "mousePressed" }) as BrowserInput;
const wheel = (deltaY: number): BrowserInput => ({
  kind: "wheel",
  x: 1,
  y: 1,
  deltaX: 0,
  deltaY,
  modifiers: 0,
});

/** A line whose answers come when the test says so. */
function line() {
  const sent: BrowserInput[] = [];
  const answers: (() => void)[] = [];
  const inputs = new InputLine((input) => {
    sent.push(input);
    return new Promise<void>((resolve) => answers.push(resolve));
  });
  const answer = async (): Promise<void> => {
    answers.shift()?.();
    await new Promise((resolve) => setTimeout(resolve));
  };
  return { sent, inputs, answer };
}

test("on a silent line a hundred moves are a few calls, and the pointer ends where it is", async () => {
  const { sent, inputs, answer } = line();
  for (let x = 1; x <= 100; x += 1) inputs.add(move(x));
  expect(sent).toHaveLength(4);
  await answer();
  expect(sent).toHaveLength(5);
  expect(sent.at(-1)).toEqual(move(100));
});

test("the wheel's steps add up while they wait", async () => {
  const { sent, inputs, answer } = line();
  for (let step = 0; step < 10; step += 1) inputs.add(wheel(100));
  await answer();
  const gone = sent.reduce((sum, input) => sum + (input.kind === "wheel" ? input.deltaY : 0), 0);
  expect(sent).toHaveLength(5);
  expect(gone).toBe(1_000);
});

test("a press goes at once, after the move that waited", () => {
  const { sent, inputs } = line();
  for (let x = 1; x <= 9; x += 1) inputs.add(move(x));
  inputs.add(press(9));
  expect(sent.slice(-2)).toEqual([move(9), press(9)]);
});
