import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ThreadId, type WorkThreadId } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { accessQuestions } from "./access-question";
import { QuestionTypes } from "./question-types";
import { SharedThreads } from "./shared";
import { WorkThreadStore } from "./store";

const CHAT = ThreadId.parse("chat-app");
let root: string | null = null;
afterEach(async () => {
  if (root !== null) await removeTree(root);
  root = null;
});

async function setUp() {
  root = await mkdtemp(join(tmpdir(), "omp-app-access-question-"));
  const store = await WorkThreadStore.open(root);
  const shared = await SharedThreads.open(store);
  const types = await QuestionTypes.open(store);
  const { id } = await store.open(
    { title: "The build", kind: "task", text: "", owner: CHAT, images: [] },
    { kind: "app" },
  );
  const questions = accessQuestions(store, shared, types);
  const ask = (thread: string = id, chat: string = CHAT) =>
    questions.ask({ thread, chat, text: "Allow this chat to use laptop.", context: "Why: a test" });
  return { store, types, questions, id, ask };
}
const answerOf = (store: WorkThreadStore, id: WorkThreadId, ask: string) =>
  store.askOf(id, ask)?.answers.get("access");

describe("the question of an access request in a Workbench thread", () => {
  test("the app asks it as something to do, and settles it when the computer answers", async () => {
    const { store, types, questions, id, ask } = await setUp();
    const first = await ask();
    expect(types.waiting(id)).toMatchObject([{ ask: first, type: "do" }]);
    expect(store.read(id)?.entries.at(-1)?.by).toEqual({ kind: "app" });
    await questions.settle({ thread: id, ask: first }, { answer: "Allowed on laptop." });
    await questions.settle({ thread: id, ask: first }, { answer: "Again." });
    expect(answerOf(store, id, first)).toMatchObject({ typed: "Allowed on laptop." });
    expect(types.waiting(id)).toEqual([]);
    const second = await ask();
    await questions.settle({ thread: id, ask: second }, { withdrawn: "a newer one." });
    expect(answerOf(store, id, second)).toMatchObject({
      skipped: true,
      note: "Withdrawn by the chat: a newer one.",
    });
    expect(store.askOf(id, second)?.sent.has("access")).toBe(true);
  });

  test("only in a thread of the chat's own, and what the person wrote there stays", async () => {
    const { store, questions, id, ask } = await setUp();
    await expect(ask(id, "chat-other")).rejects.toThrow("has no thread");
    await expect(ask("mx-none")).rejects.toThrow("has no thread");
    const asked = await ask();
    const answer = { picked: [], typed: "Later today", skipped: false };
    await store.post(
      id,
      { type: "answer", ask: asked, questionId: "access", answer },
      { kind: "person" },
    );
    await questions.settle({ thread: id, ask: asked }, { skipped: "Denied for laptop." });
    expect(answerOf(store, id, asked)).toMatchObject({ typed: "Later today" });
  });
});
