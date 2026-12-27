import type {
  ThreadId,
  WorkThreadId,
  WorkThreadList,
  WorkThreadShares,
  WorkThreadSummary,
} from "@omp-app/contracts";
import { describe, expect, test } from "vitest";
import { chatName, chatsToShare, isOf, NO_SHARES, sharedWith, withWords } from "./shares";
import { asksIn, type ListState, newIn, waitsIn } from "./threads";

const [app, research, mail] = ["app", "research", "mail"] as ThreadId[] as [
  ThreadId,
  ThreadId,
  ThreadId,
];
const thread = (
  id: string,
  owner: ThreadId | null,
  more: Partial<WorkThreadSummary> = {},
): WorkThreadSummary =>
  ({ id: id as WorkThreadId, owner, state: "open", unanswered: 0, ...more }) as WorkThreadSummary;
const shares = { both: { with: [research], steps: {} } } as unknown as WorkThreadShares;
const chats = [
  { threadId: app, title: "omp app" },
  { threadId: research, title: "Research" },
  { threadId: mail, title: "Mail" },
  { threadId: "nameless" as ThreadId, title: null },
];

describe("a thread two chats work in", () => {
  test("stands in the Workbench of each, and counts there: what is new and what waits on the person", () => {
    const threads = [
      thread("both", app, { heardAt: 5, seenAt: 1, unanswered: 1 } as Partial<WorkThreadSummary>),
      thread("alone", app, { heardAt: 5, seenAt: 1, unanswered: 1 } as Partial<WorkThreadSummary>),
      thread("nobody", null),
    ];
    const state = { list: { threads, mainChat: null }, missing: false, shares } as ListState;
    expect(threads.map((one) => isOf(one, research, shares))).toEqual([true, false, false]);
    expect([app, research, mail, null].map((chat) => newIn(chat, state))).toEqual([2, 1, 0, 0]);
    const waits = (toAnswer: (thread: WorkThreadSummary) => boolean) =>
      [app, research, mail, null].map((chat) => waitsIn(chat, state, toAnswer));
    expect(waits(({ unanswered }) => unanswered > 0)).toEqual([2, 1, 0, 0]);
    expect(waits(({ id, unanswered }) => unanswered > 0 && id !== "both")).toEqual([1, 0, 0, 0]);
  });

  test("has its questions counted in each, by what they need; a closed one's wait for nobody", () => {
    const threads = [
      thread("both", app, { unanswered: 2 }),
      thread("alone", app, { unanswered: 1 }),
      thread("done", app, { unanswered: 4, state: "closed" }),
    ];
    const state = { list: { threads, mainChat: null }, missing: false, shares } as ListState;
    const types = { both: { "e2/a": "tell", "e2/b": "do" } } as const;
    expect([app, research, mail].map((chat) => asksIn(chat, state, types))).toEqual([
      { decide: 1, tell: 1, do: 1 },
      { decide: 0, tell: 1, do: 1 },
      { decide: 0, tell: 0, do: 0 },
    ]);
    // Every chat's: a thread two of them work in counts once.
    expect(asksIn(null, state, types)).toEqual({ decide: 1, tell: 1, do: 1 });
  });

  test("names the other chats wherever it is listed, the one that owns it first", () => {
    const both = thread("both", app);
    expect(sharedWith(both, shares, app)).toEqual([research]);
    expect(sharedWith(both, shares, research)).toEqual([app]);
    expect(sharedWith(both, shares, null)).toEqual([app, research]);
    expect(sharedWith(thread("alone", app), shares, null)).toEqual([]);
    expect(sharedWith(both, NO_SHARES, app)).toEqual([]);
    const list = { chats } as unknown as WorkThreadList;
    expect(chatName(list, research)).toBe("Research");
    expect(chatName(list, "gone")).toBe("A chat");
    expect(chatName(null, research)).toBe("A chat");
    expect(withWords(["Research"])).toBe("with Research");
    expect(withWords(["omp app", "Research", "Mail"])).toBe("with omp app, Research and Mail");
  });

  test("is shared with a chat picked from the newest ones, then every other chat with threads, by name", () => {
    const newest = [
      { id: "new" as ThreadId, name: "Plan the trip" },
      { id: app, name: "omp app" },
    ];
    const list = { chats: [...chats].reverse() } as unknown as WorkThreadList;
    expect(chatsToShare(newest, list, [app]).map(({ name }) => name)).toEqual([
      "Plan the trip",
      "Mail",
      "Research",
    ]);
    expect(chatsToShare([], null, [])).toEqual([]);
  });
});
