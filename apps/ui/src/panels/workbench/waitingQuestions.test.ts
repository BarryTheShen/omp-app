import type { AppClient } from "@omp-app/client";
import type {
  OpenQuestionsChat,
  ThreadId,
  WaitingQuestion,
  WorkThreadEntry,
  WorkThreadShares,
  WorkThreadSummary,
} from "@omp-app/contracts";
import { expect, test } from "vitest";
import { itemsOf } from "./round";
import { waitingIn, waitingOf, withWaitingChange } from "./waitingQuestions";

const NOW = 1_000;
const asked = (thread: string, id: string, more: Partial<WaitingQuestion> = {}): WaitingQuestion =>
  ({
    thread,
    title: thread,
    chat: "chat-a",
    chatTitle: "A chat",
    ask: "e2",
    askedAt: 1,
    question: { id, question: `${id}?`, options: [], multi: false },
    ...more,
  }) as WaitingQuestion;
const change = (
  thread: string,
  unanswered: number,
  entry?: object,
  summary: Partial<WorkThreadSummary> = {},
) =>
  ({
    id: thread,
    summary: { id: thread, title: thread, state: "open", owner: "chat-a", unanswered, ...summary },
    ...(entry === undefined ? {} : { entry: { id: "e9", at: 5, ...entry } as WorkThreadEntry }),
  }) as Parameters<typeof withWaitingChange>[1];
const held = [asked("one", "a"), asked("one", "b"), asked("two", "c")];
const ids = (questions: readonly WaitingQuestion[]) => questions.map(({ question }) => question.id);

test("an answer takes its question out, and what an ask sent takes all of its", () => {
  const answered = withWaitingChange(
    held,
    change("one", 1, { type: "answer", ask: "e2", questionId: "a" }),
    NOW,
  );
  expect([ids(answered.questions), answered.sure]).toEqual([["b", "c"], true]);
  const all = withWaitingChange(
    held,
    change("one", 0, { type: "sent", ask: "e2", questionIds: ["a", "b"] }),
    NOW,
  );
  expect([ids(all.questions), all.sure]).toEqual([["c"], true]);
});

test("a new question is first, with its chat's name and what the chat wrote with it", () => {
  const entry = { type: "question", questions: [asked("two", "new").question] };
  const { questions, sure } = withWaitingChange(held, change("two", 2, entry), NOW, "Two ways.");
  expect(ids(questions)).toEqual(["c", "new", "a", "b"]);
  expect(questions[1]).toMatchObject({ ask: "e9", chatTitle: "A chat", words: "Two ways." });
  expect(sure).toBe(true);
});

test("a chat not known here is read again, as is a count that is not the server's", () => {
  const entry = { type: "question", questions: [asked("three", "new").question] };
  const other = { owner: "chat-b" as WorkThreadSummary["owner"] };
  expect(withWaitingChange(held, change("three", 1, entry, other), NOW)).toMatchObject({
    sure: false,
  });
  // One put away on another device: no entry says so, only the count.
  expect(withWaitingChange(held, change("one", 1), NOW)).toEqual({ questions: held, sure: false });
  const away = [asked("one", "a", { until: NOW + 1 }), ...held.slice(1)];
  expect(withWaitingChange(away, change("one", 1), NOW)).toEqual({ questions: away, sure: true });
});

test("one put away waits again once its time came, which the server says without an entry", () => {
  const away = [asked("one", "a", { until: NOW }), ...held.slice(1)];
  expect(withWaitingChange(away, change("one", 2), NOW)).toEqual({ questions: held, sure: true });
  // This device's clock is behind the server's: the count says so.
  expect(withWaitingChange(away, change("one", 2), NOW - 1).sure).toBe(false);
});

test("a closed thread takes its own along; a new title is shown", () => {
  const closed = withWaitingChange(held, change("one", 2, undefined, { state: "closed" }), NOW);
  expect([ids(closed.questions), closed.sure]).toEqual([["c"], true]);
  const renamed = withWaitingChange(held, change("two", 1, undefined, { title: "New name" }), NOW);
  expect(renamed.questions.map(({ title }) => title)).toEqual(["one", "one", "New name"]);
});

test("one chat's questions: its own threads', those shared with it, and what stops it; no other chat's", () => {
  const chats = ["chat-a", "chat-b"].map((threadId) => ({
    threadId,
    folder: null,
    title: threadId,
    requests: [{ id: "7", method: "ui.confirm", params: { title: "Go?", message: "" } }],
  })) as unknown as OpenQuestionsChat[];
  const of = (chat: string) => ({ chat: chat as ThreadId });
  const every = itemsOf(
    chats,
    [asked("one", "a"), asked("two", "b", of("chat-b")), asked("both", "c", of("chat-b"))],
    ({ question }) => (question.id === "a" ? "do" : "decide"),
    NOW,
  );
  const shares = { both: { with: ["chat-a"], steps: {} } } as unknown as WorkThreadShares;
  const keys = (chat: string) => {
    const { answer, toDo } = waitingIn(chat as ThreadId, every, shares);
    return [answer, toDo].map((items) => items.map(({ key }) => key));
  };
  expect(keys("chat-a")).toEqual([["omp:chat-a:7", "both:e2:c"], ["one:e2:a"]]);
  expect(keys("chat-b")).toEqual([["omp:chat-b:7", "two:e2:b", "both:e2:c"], []]);
});

test("followed again, what was kept of the list shows in a list, and is not asked in a round until it is read", async () => {
  const reads: ((questions: readonly WaitingQuestion[]) => void)[] = [];
  const client = {
    hasCapability: () => true,
    subscribe: () => new Promise(() => undefined),
    onOutage: () => () => undefined,
    port: () => ({
      waiting: () => new Promise((resolve) => reads.push((questions) => resolve({ questions }))),
    }),
  } as unknown as AppClient;
  const list = waitingOf(client);
  const answer = async (read: number, ...questions: WaitingQuestion[]) => {
    reads[read]?.(questions);
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const ids = (questions: readonly WaitingQuestion[] | null) =>
    questions?.map(({ question }) => question.id) ?? null;
  const [a, b] = [asked("one", "a"), asked("one", "b")];

  const leave = list.subscribe(() => undefined);
  expect(ids(list.getCurrent())).toBeNull();
  await answer(0, a, b);
  expect(ids(list.getCurrent())).toEqual(["a", "b"]);
  leave();

  // Left as it is read, and back before that answer: what was given meanwhile may be missing in it.
  const once = list.subscribe(() => undefined);
  once();
  list.subscribe(() => undefined);
  expect([ids(list.getSnapshot()), ids(list.getCurrent())]).toEqual([["a", "b"], null]);
  await answer(1, a, b);
  expect(ids(list.getCurrent())).toBeNull();
  await answer(2, b);
  expect([ids(list.getSnapshot()), ids(list.getCurrent())]).toEqual([["b"], ["b"]]);
});

test("a question answered while the list is read is not asked again by a list made before", async () => {
  let answers: (of: unknown) => void = () => undefined;
  let changed: (news: unknown) => void = () => undefined;
  const client = {
    hasCapability: () => true,
    subscribe: () =>
      Promise.resolve({
        onEvent: (listener: typeof changed) => {
          changed = listener;
          return () => undefined;
        },
        unsubscribe: () => Promise.resolve(),
      }),
    onOutage: () => () => undefined,
    port: () => ({ waiting: () => new Promise((resolve) => (answers = resolve)) }),
  } as unknown as AppClient;
  const list = waitingOf(client);
  list.subscribe(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, 0));
  changed(change("one", 1, { type: "answer", ask: "e2", questionId: "a" }));
  answers({ questions: [asked("one", "a"), asked("one", "b")] });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(list.getSnapshot()?.map(({ question }) => question.id)).toEqual(["b"]);
});
