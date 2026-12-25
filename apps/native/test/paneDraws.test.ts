import { describe, expect, test } from "bun:test";
import { PaneDraws } from "../src/paneDraws";

const draw = (draws: PaneDraws, key: string, times: number) => {
  for (let each = 0; each < times; each++) draws.drew(key);
};

describe("how often the chats side by side are drawn", () => {
  test("a reply counts its own chat's draws and those of the quiet chat beside it, from its beginning", () => {
    const draws = new PaneDraws();
    draw(draws, "a", 4);
    draw(draws, "b", 7);
    draws.began("a");
    draw(draws, "a", 30);
    draw(draws, "b", 1);
    expect(draws.ended("a")).toEqual({ own: 30, beside: 1, quiet: 1 });
  });

  test("a chat that answers at the same time is not a quiet one", () => {
    const draws = new PaneDraws();
    for (const key of ["a", "b", "c"]) draw(draws, key, 1);
    draws.began("a");
    draws.began("b");
    draw(draws, "a", 5);
    draw(draws, "b", 9);
    draw(draws, "c", 2);
    expect(draws.ended("a")).toEqual({ own: 5, beside: 2, quiet: 1 });
    expect(draws.ended("b")).toEqual({ own: 9, beside: 2, quiet: 1 });
  });

  test("a chat alone, one closed, and one opened during the reply say nothing", () => {
    const draws = new PaneDraws();
    draw(draws, "a", 1);
    draws.began("a");
    draw(draws, "late", 3);
    expect(draws.ended("a")).toBeNull();
    draw(draws, "b", 1);
    draws.began("a");
    draws.left("b");
    draws.left("late");
    expect(draws.ended("a")).toBeNull();
    expect(draws.ended("a")).toBeNull();
  });
});
