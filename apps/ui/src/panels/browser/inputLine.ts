import type { BrowserInput } from "@omp-app/contracts";

type Movement = Extract<BrowserInput, { kind: "wheel" }> | Extract<BrowserInput, { kind: "mouse" }>;

const isMovement = (input: BrowserInput): input is Movement =>
  input.kind === "wheel" || (input.kind === "mouse" && input.type === "mouseMoved");

/**
 * How many movements may wait for their answer: enough for a drag to look even at 200 ms a round trip (20 a second), few
 * enough that a silent line holds no more than these.
 */
const MOVEMENTS_UNDER_WAY = 4;

/** The furthest the server takes for one step (`BrowserInput`). */
const inBounds = (delta: number): number => Math.max(-100_000, Math.min(100_000, delta));

/** `next` in place of `before`, when both say one thing: where the pointer is, or how far the wheel went. */
function asOne(before: Movement, next: Movement): Movement | null {
  if (before.modifiers !== next.modifiers) return null;
  if (before.kind === "wheel" && next.kind === "wheel")
    return {
      ...next,
      deltaX: inBounds(before.deltaX + next.deltaX),
      deltaY: inBounds(before.deltaY + next.deltaY),
    };
  return before.kind === "mouse" && next.kind === "mouse" && before.button === next.button
    ? next
    : null;
}

/**
 * What the pointer and the keys do in the live page, on its way to the server. Each move of the mouse was a call of its
 * own, 60 and more a second: a slow line filled with them, and played them back one after the other. While
 * `MOVEMENTS_UNDER_WAY` wait for their answers only the newest place is kept, and the wheel's steps add up. Presses,
 * keys and text go at once, in order, after the movement that still waits.
 */
export class InputLine {
  readonly #send: (input: BrowserInput) => Promise<unknown>;
  #underWay = 0;
  #waiting: Movement[] = [];

  /** `send` answers once the server has the input, also when it failed. */
  constructor(send: (input: BrowserInput) => Promise<unknown>) {
    this.#send = send;
  }

  add(input: BrowserInput): void {
    if (!isMovement(input)) {
      for (const movement of this.#waiting.splice(0)) this.#go(movement);
      void this.#send(input);
      return;
    }
    const last = this.#waiting.at(-1);
    const one = last === undefined ? null : asOne(last, input);
    if (one === null) this.#waiting.push(input);
    else this.#waiting[this.#waiting.length - 1] = one;
    this.#next();
  }

  #next(): void {
    while (this.#underWay < MOVEMENTS_UNDER_WAY) {
      const movement = this.#waiting.shift();
      if (movement === undefined) return;
      this.#go(movement);
    }
  }

  #go(movement: Movement): void {
    this.#underWay += 1;
    void this.#send(movement).finally(() => {
      this.#underWay -= 1;
      this.#next();
    });
  }
}
