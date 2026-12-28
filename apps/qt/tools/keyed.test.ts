import { describe, expect, test } from "bun:test";
import { inPlace, named, part, steps } from "../qml/keyed.mjs";

type Row = { key: string; json: string };
const rows = (keys: string): Row[] => named(keys.split(""), (key: string) => key);

/** Does the steps as a ListModel does. */
function done(held: Row[], next: Row[]): Row[] {
  const list = held.map((row) => ({ ...row }));
  for (const step of steps(held, next)) {
    if (step.kind === "remove") list.splice(step.at, 1);
    else if (step.kind === "insert") list.splice(step.at, 0, { ...step.row });
    else if (step.kind === "move") list.splice(step.to, 0, ...list.splice(step.from, 1));
    else (list[step.at] as Row).json = step.json;
  }
  return list;
}

describe("a list's rows by their keys", () => {
  test("become the next list's, whatever came, went and moved", () => {
    const some = [
      "",
      "a",
      "abc",
      "cba",
      "bdca",
      "xaybzc",
      "abcdefgh",
      "hgfedcba",
      "bcdefgha",
      "habcdefg",
    ];
    for (const from of some)
      for (const to of some) expect(done(rows(from), rows(to))).toEqual(rows(to));
  });

  test("new ones come a few at a time, never at the cost of one that is there", () => {
    const keys = (from: string, to: string, most: number): string =>
      part(rows(from), rows(to), most)
        .map((row: Row) => row.key)
        .join("");
    expect(keys("", "abcdef", 2)).toBe("ab");
    expect(keys("ab", "abcdef", 2)).toBe("abcd");
    expect(keys("d", "abcdef", 1)).toBe("abcd");
    expect(keys("xf", "abcdef", 1)).toBe("abcdef");
  });

  test("a chat that goes to the top is one move, and one that sinks is too", () => {
    expect(steps(rows("abcdefgh"), rows("gabcdefh"))).toEqual([{ kind: "move", from: 6, to: 0 }]);
    expect(steps(rows("abcdefgh"), rows("bcdefgah"))).toEqual([{ kind: "move", from: 0, to: 6 }]);
  });

  test("what a row says changes in its place", () => {
    const say = (title: string) =>
      named(
        [
          { id: 1, title },
          { id: 2, title: "same" },
        ],
        (item: { id: number }) => item.id,
      );
    expect(steps(say("one"), say("two"))).toEqual([
      { kind: "set", at: 0, json: JSON.stringify({ id: 1, title: "two" }) },
    ]);
    expect(steps(say("one"), say("one"))).toEqual([]);
  });

  test("two of one name stay apart", () => {
    expect(rows("aba").map((row) => row.key)).toEqual(["a", "b", "a 2"]);
  });
});

describe("a chat's rows before the first that stays", () => {
  const row = (letters = 200): [string, string] => ["key", "x".repeat(letters)];

  test("go in at once for those that go: omp's copy of a new chat's first message, also a long one", () => {
    expect(inPlace([row()], 1)).toBe(1);
    expect(inPlace([row(50_000)], 1)).toBe(1);
    expect(inPlace([row(), row()], 2)).toBe(2);
    expect(inPlace([row(), row(), row()], 1)).toBe(1);
  });

  test("wait for turns of their own when they are older ones, or many or long ones at once", () => {
    expect(inPlace([row()], 0)).toBe(0);
    expect(inPlace([row(3000), row(3000)], 2)).toBe(0);
    expect(inPlace(Array.from({ length: 40 }, () => row()), 40)).toBe(0);
  });
});
