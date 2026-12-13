import { describe, expect, test } from "bun:test";
import { answerLeaseLine } from "./leases";

describe("answerLeaseLine", () => {
  test("asks omp about the ids of one line and answers what it found", () => {
    const asked: (readonly string[])[] = [];
    const answer = answerLeaseLine('["a","b","c"]', (ids) => {
      asked.push(ids);
      return { held: ["a"], unknown: ["c"] };
    });
    expect(answer).toEqual({ held: ["a"], unknown: ["c"] });
    expect(asked).toEqual([["a", "b", "c"]]);
  });

  test("a lookup that throws answers every id as unknown, never as free", () => {
    const answer = answerLeaseLine('["a","b"]', () => {
      throw new Error("Session lease probe timed out");
    });
    expect(answer).toEqual({ held: [], unknown: ["a", "b"] });
  });

  test("a line that is not a list of ids asks omp nothing", () => {
    for (const line of ["not json", '{"ids":["a"]}', "[1,2]"]) {
      expect(
        answerLeaseLine(line, () => {
          throw new Error("asked");
        }),
      ).toEqual({ held: [], unknown: [] });
    }
  });
});
