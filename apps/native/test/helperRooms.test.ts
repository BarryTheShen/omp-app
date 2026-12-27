import { expect, test } from "bun:test";
import { helperRooms } from "../src/helperRooms";

test("a chat's helpers get the rows they want, but a block that begins above the view keeps its height until it is seen", () => {
  const before = new Map([
    ["above", 2],
    ["seen", 2],
    ["folded", 3],
  ]);
  const wanted = new Map([
    ["above", 4],
    ["seen", 4],
    ["new", 1],
  ]);
  const held = helperRooms(before, wanted, (chat) => chat === "above" || chat === "new");
  expect([...held]).toEqual([
    ["above", 2],
    ["seen", 4],
    ["new", 1],
  ]);
  expect(helperRooms(held, wanted, () => false).get("above")).toBe(4);
});
