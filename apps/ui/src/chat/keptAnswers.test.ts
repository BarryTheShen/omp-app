import { describe, expect, test } from "vitest";
import { HalfAnswers, writtenText } from "./keptAnswers";

function tab() {
  const kept = new Map<string, string>();
  return {
    kept,
    page: () =>
      new HalfAnswers(() => ({
        getItem: (key) => kept.get(key) ?? null,
        setItem: (key, value) => void kept.set(key, value),
      })),
  };
}
const question = { chat: "t1", id: "1", asked: "Which database?" };
const answer = (text: string) => ({ picked: ["Postgres"], note: text });
const keep = (page: HalfAnswers, text: string): void =>
  page.keep(question, answer(text), { ...answer(text), note: writtenText(text) });

describe("an answer half given", () => {
  test("a card drawn anew in the page has all of it; after a reload what was chosen and longer texts", () => {
    const { page, kept } = tab();
    const before = page();
    keep(before, "sk-secret");
    expect(before.read("t1", "1", "Which database?")).toEqual(answer("sk-secret"));
    expect(page().read("t1", "1", "Which database?")).toEqual({ picked: ["Postgres"] });
    expect([...kept.values()].join()).not.toContain("sk-secret");
    keep(before, "First\nthen");
    expect(page().read("t1", "1", "Which database?")).toEqual(answer("First\nthen"));
  });

  test("another question under the same number, as omp counts from 1 again, does not get it", () => {
    const { page } = tab();
    keep(page(), "");
    expect(page().read("t1", "1", "Delete the table?")).toBeUndefined();
    expect(page().read("t2", "1", "Which database?")).toBeUndefined();
  });

  test("answered, it is forgotten", () => {
    const { page } = tab();
    const here = page();
    keep(here, "");
    here.forget("t1", "1");
    expect(here.read("t1", "1", "Which database?")).toBeUndefined();
    expect(page().read("t1", "1", "Which database?")).toBeUndefined();
  });
});
