import type { ThreadId, WorkThreadId } from "@omp-app/contracts";
import { expect, test } from "vitest";
import { ShownViews } from "./shownViews";

const storage = () => {
  const kept = new Map<string, string>();
  return {
    kept,
    get: () =>
      ({
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => void kept.set(key, value),
      }) as Storage,
  };
};
const chat = (name: string) => name as ThreadId;
const thread = (id: string) => ({ kind: "thread", id: id as WorkThreadId }) as const;

test("a page loaded again shows each chat's thread that was open, and the list where that was left", () => {
  const { get } = storage();
  const page = new ShownViews(get);
  page.set(chat("one"), thread("mxaaa1"));
  page.set(chat("two"), thread("mxbbb2"));
  page.set(chat("three"), { kind: "new" });
  page.set(chat("two"), { kind: "list" });
  page.set(chat("four"), thread("sendingmx1"));
  expect(page.of(chat("three"))).toEqual({ kind: "new" });

  const again = new ShownViews(get);
  expect(["one", "two", "three", "four"].map((name) => again.of(chat(name)))).toEqual([
    thread("mxaaa1"),
    { kind: "list" },
    { kind: "list" },
    { kind: "list" },
  ]);
  expect(again.of(null)).toEqual({ kind: "list" });
});

test("those of the chats that showed one last are kept; what is no such list, or no storage at all, is the lists", () => {
  const { get, kept } = storage();
  const page = new ShownViews(get);
  for (let at = 0; at < 25; at++) page.set(chat(`c${at}`), thread(`mxthread${at}`));
  page.set(chat("c5"), thread("mxnewone"));
  const again = new ShownViews(get);
  expect(again.of(chat("c4"))).toEqual({ kind: "list" });
  expect(again.of(chat("c5"))).toEqual(thread("mxnewone"));
  expect(again.of(chat("c24"))).toEqual(thread("mxthread24"));

  for (const [key] of kept) kept.set(key, '{"no":"list"}');
  expect(new ShownViews(get).of(chat("c5"))).toEqual({ kind: "list" });
  const off = new ShownViews(() => {
    throw new Error("The operation is insecure.");
  });
  off.set(chat("one"), thread("mxaaa1"));
  expect(off.of(chat("one"))).toEqual(thread("mxaaa1"));
});
