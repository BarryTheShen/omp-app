import type { WorkThreadSummary } from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { emptyQuery, hasFilter, matchesQuery, parseQuery, toggleFilter } from "./search";

const thread = (
  fields: Omit<Partial<WorkThreadSummary>, "id"> & { id: string },
): WorkThreadSummary =>
  ({
    title: "A thread",
    kind: "task",
    state: "open",
    owner: "chat-a",
    createdAt: 1,
    createdBy: { kind: "person" },
    updatedAt: 1,
    progress: null,
    unanswered: 0,
    links: [],
    last: null,
    entries: 1,
    ...fields,
  }) as WorkThreadSummary;

describe("Workbench's search box", () => {
  test("takes typed filters out of the words, kinds and tags lowercased", () => {
    expect(parseQuery("  kind:Bug scroll tag:iOS is:waiting jumps tag:phone ")).toEqual({
      words: "scroll jumps",
      kinds: ["bug"],
      tags: ["ios", "phone"],
      waiting: true,
    });
    // An unknown filter is a word, as typed.
    expect(parseQuery("is:open label:x").words).toBe("is:open label:x");
    expect(emptyQuery(parseQuery("   "))).toBe(true);
  });

  test("shows a thread of any asked kind that has every asked tag and, with is:waiting, a question for you", () => {
    const bug = thread({ id: "a1b2c3", kind: "bug", tags: ["ios", "phone"], unanswered: 1 });
    const task = thread({ id: "d4e5f6", kind: "task", tags: ["ios"] });
    const both = parseQuery("kind:bug kind:task tag:ios");
    expect([bug, task].filter((one) => matchesQuery(one, both, null))).toEqual([bug, task]);
    const tagged = parseQuery("tag:ios tag:phone");
    expect([bug, task].filter((one) => matchesQuery(one, tagged, null))).toEqual([bug]);
    const waiting = parseQuery("is:waiting");
    expect([bug, task].filter((one) => matchesQuery(one, waiting, null))).toEqual([bug]);
  });

  test("matches words by the server's finds once they come, by title, tags and the latest words before", () => {
    const scroll = thread({
      id: "a1b2c3",
      title: "Scroll jumps",
      last: { type: "update", text: "fixed on iPhone", at: 1 },
    });
    const other = thread({ id: "d4e5f6", title: "Release" });
    const words = parseQuery("iphone scroll");
    expect(matchesQuery(scroll, words, null)).toBe(true);
    expect(matchesQuery(other, words, null)).toBe(false);
    // The server read every entry: what it found counts, whatever the row shows.
    expect(matchesQuery(other, words, new Set(["d4e5f6"]))).toBe(true);
    expect(matchesQuery(scroll, words, new Set(["d4e5f6"]))).toBe(false);
  });

  test("the Filter menu adds a filter word, and takes it out again", () => {
    const once = toggleFilter("scroll", "tag:ios");
    expect(once).toBe("scroll tag:ios ");
    expect(hasFilter(once, "TAG:ios")).toBe(true);
    expect(toggleFilter(once, "tag:ios")).toBe("scroll");
    expect(toggleFilter("", "is:waiting")).toBe("is:waiting ");
  });
});
