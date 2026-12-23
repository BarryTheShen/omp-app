import { describe, expect, test } from "vitest";
import { ReadingPlaces } from "./readingPlaces";

function tabStorage() {
  const kept = new Map<string, string>();
  return {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
}

describe("where the reader was in each chat", () => {
  test("the page loaded again has it, without the rows' sizes; a chat left at its end has none", () => {
    const tab = tabStorage();
    const before = new ReadingPlaces(() => tab);
    before.keep("a", { key: "m:user:1", into: 12, sizes: [] });
    before.keep("b", { key: "m:user:2", into: 0 });
    before.keep("b", null);
    const after = new ReadingPlaces(() => tab);
    expect(after.get("a")).toEqual({ key: "m:user:1", into: 12 });
    expect(after.get("b")).toBeUndefined();
  });

  test("the chats left last are kept: 40 of them, 8 with their rows' sizes", () => {
    const places = new ReadingPlaces(tabStorage);
    for (let n = 1; n <= 45; n += 1) places.keep(`c${n}`, { key: n, into: 0, sizes: [] });
    places.keep("c10", { key: 10, into: 5, sizes: [] });
    const numbers = Array.from({ length: 45 }, (_, n) => n + 1);
    expect(numbers.filter((n) => places.get(`c${n}`) === undefined)).toEqual([1, 2, 3, 4, 5]);
    expect(numbers.filter((n) => places.get(`c${n}`)?.sizes !== undefined)).toEqual([
      10, 39, 40, 41, 42, 43, 44, 45,
    ]);
    expect(places.get("c10")?.into).toBe(5);
  });

  test("a tab without storage keeps them while the page lasts", () => {
    const places = new ReadingPlaces(() => {
      throw new Error("The operation is insecure.");
    });
    places.keep("a", { key: "m:user:1", into: 0 });
    expect(places.get("a")?.key).toBe("m:user:1");
  });
});
