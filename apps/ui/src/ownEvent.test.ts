import { describe, expect, it } from "vitest";
import { ownEvent } from "./ownEvent";

/** A piece of the page: itself and what stands in it. */
function piece(...inside: EventTarget[]): Pick<Node, "contains"> & EventTarget {
  const own = new EventTarget() as Pick<Node, "contains"> & EventTarget;
  own.contains = (other) => other === own || inside.includes(other as EventTarget);
  return own;
}

describe("a press heard by a row", () => {
  const name = piece();
  const row = piece(name);
  const menuItem = piece();

  it("is the row's when it was on it or on what stands in it", () => {
    expect(ownEvent({ currentTarget: row, target: row })).toBe(true);
    expect(ownEvent({ currentTarget: row, target: name })).toBe(true);
  });

  it("is not the row's when it was in the menu opened from it, which stands elsewhere in the page", () => {
    expect(ownEvent({ currentTarget: row, target: menuItem })).toBe(false);
  });
});
