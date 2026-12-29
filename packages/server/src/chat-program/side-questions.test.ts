import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChatEvent, ChatHostMethodMap } from "@omp-app/contracts/chat-host";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { ChatFile } from "./chat-file";
import { type SideQuestion, SideQuestions } from "./side-questions";

let home = "";
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "omp-side-questions-"));
});
afterEach(() => removeTree(home));

/** A chat's file, in which something was said unless it is empty. */
function chatFile({ empty = false } = {}): ChatFile {
  const file = ChatFile.begin(join(home, "chats"), join(home, "work"), (error) => {
    throw error;
  });
  if (!empty)
    file.append({ type: "message", message: { role: "user", content: "hi", timestamp: 1 } });
  return file;
}

/** The side questions of a chat, whose model answers when the test has it answer. */
function sideOf(first: ChatFile) {
  let file = first;
  const events: ChatEvent[] = [];
  const asked: (SideQuestion & { answer: (text: string) => void; fail: (why: string) => void })[] =
    [];
  const side = new SideQuestions(
    {
      file: () => file,
      frame: { emit: (event) => void events.push(event), during: (work) => work },
      hidden: (told) => JSON.parse(JSON.stringify(told).replaceAll("hunter2", "***")),
    },
    (question) => {
      const { promise, resolve, reject } = Promise.withResolvers<string>();
      asked.push({ ...question, answer: resolve, fail: (why) => reject(new Error(why)) });
      return promise;
    },
  );
  const call = { id: "1", sequence: 1 };
  const next = (): Promise<unknown> => new Promise((done) => setTimeout(done, 0));
  return {
    events,
    asked,
    next,
    cancel: side.cancel.bind(side),
    anew: (other: ChatFile) => {
      side.cancel();
      file = other;
    },
    ask: async (params: ChatHostMethodMap["btw"]["params"]) => {
      const answer = await side.methods.btw?.(params, call);
      await next();
      return answer?.record.id ?? "";
    },
    all: async () => (await side.methods.get_btw_history?.({}, call))?.records ?? [],
  };
}

test("one at a time; one taken back keeps what came of its answer, and nothing after", async () => {
  const side = sideOf(chatFile());
  const first = await side.ask({ question: "one" });
  await expect(side.ask({ question: "two" })).rejects.toThrow("still being answered");
  side.asked[0]?.onText("so ");
  expect(side.cancel("another")).toBe(false);
  expect(side.cancel(first)).toBe(true);
  expect(side.asked[0]?.signal.aborted).toBe(true);
  side.asked[0]?.onText("far");
  side.asked[0]?.answer("so far and more");
  await side.next();
  expect(await side.all()).toMatchObject([{ question: "one", answer: "so ", status: "cancelled" }]);
  expect(side.events.map(({ type }) => type)).toEqual(["btw_record", "btw_delta", "btw_record"]);

  // What goes on from it has none of it: it was not answered.
  await side.ask({ question: "again", recordId: first });
  expect(side.asked[1]?.before).toEqual([]);
  side.asked[1]?.fail("Slow down. retry-after-ms=900");
  await side.next();
  expect((await side.all())[0]?.followUps).toMatchObject([
    { status: "error", error: "Slow down." },
  ]);
});

test("they are the chat's: there again for its next program, without secrets, and not in the chat that takes its place", async () => {
  const file = chatFile();
  const side = sideOf(file);
  const id = await side.ask({ question: "is it hunter2?" });
  side.asked[0]?.answer("it is hunter2");
  await side.next();
  await side.ask({ question: "and this one?" });
  side.asked[1]?.onText("half");

  // The program ended in the middle of the answer.
  const later = sideOf(ChatFile.open(file.path, () => undefined));
  const kept = await later.all();
  expect(kept.map(({ question, answer, status }) => [question, answer, status])).toContainEqual([
    "is it ***?",
    "it is ***",
    "complete",
  ]);
  expect(kept.find((topic) => topic.id !== id)?.status).toBe("interrupted");

  const other = chatFile({ empty: true });
  later.anew(other);
  expect(await later.all()).toEqual([]);
  await later.ask({ question: "of nothing" });
  expect([(await later.all()).length, existsSync(other.helpers)]).toEqual([1, false]);
});
