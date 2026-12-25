import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import {
  questionTypeKey,
  ThreadId,
  type WorkThreadAuthor,
  type WorkThreadQuestionType,
} from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { guessedType, QuestionTypes } from "./question-types";
import { WorkThreadStore } from "./store";

const DATA = join(import.meta.dir, "../../../../.data");
const roots: string[] = [];
const open: QuestionTypes[] = [];
afterEach(async () => {
  for (const types of open.splice(0)) types.close();
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

const CHAT = ThreadId.parse("chat-owner");
const BY: WorkThreadAuthor = { kind: "chat", threadId: CHAT, title: "a chat" };
const PERSON: WorkThreadAuthor = { kind: "person" };
const YES = { picked: ["Yes"], skipped: false };

/** A thread that asks `one` and `two`, and the types as a start of the server reads them. */
async function setUp() {
  await Bun.write(join(DATA, ".keep"), "");
  const root = await mkdtemp(join(DATA, "question-types-"));
  roots.push(root);
  const store = await WorkThreadStore.open(root);
  const { id } = await store.open({ title: "Keep it?", kind: "task", text: "", owner: CHAT }, BY);
  const { entry } = await store.post(
    id,
    {
      type: "question",
      questions: ["one", "two"].map((name) => ({
        id: name,
        question: `Keep ${name}?`,
        options: [{ label: "Yes" }, { label: "No" }],
        multi: false,
      })),
    },
    BY,
  );
  const start = async (): Promise<QuestionTypes> => {
    const types = await QuestionTypes.open(store);
    open.push(types);
    return types;
  };
  const says = (types: QuestionTypes): Record<string, WorkThreadQuestionType> => {
    const own = types.all()[id] ?? {};
    return Object.fromEntries(
      ["one", "two"].flatMap((name) => {
        const type = own[questionTypeKey(entry.id, name)];
        return type === undefined ? [] : [[name, type]];
      }),
    );
  };
  return { store, id, ask: entry.id, start, says };
}

describe("what a question needs of the person", () => {
  test("its chat says it, a start of the server keeps it, and one asked without a type gets what its words suggest", async () => {
    const { id, ask, start, says } = await setUp();
    const types = await start();
    await types.said(id, ask, new Map([["one", "do"]]));
    expect(says(types)).toEqual({ one: "do", two: "decide" });
    expect(says(await start())).toEqual({ one: "do", two: "decide" });
  });

  test("the person's word stays when the chat's call comes again, and after a restart", async () => {
    const { id, ask, start, says } = await setUp();
    const types = await start();
    await types.said(id, ask, new Map([["one", "do"]]));
    await types.set(id, ask, "one", "tell");
    await types.said(id, ask, new Map([["one", "do"]]));
    expect(says(types)).toEqual({ one: "tell", two: "decide" });
    expect(says(await start())).toEqual({ one: "tell", two: "decide" });
  });

  test("an answer, a closed thread and an open one again are told at once, and only what waits has a type", async () => {
    const { store, id, ask, start, says } = await setUp();
    const types = await start();
    await types.said(
      id,
      ask,
      new Map([
        ["one", "do"],
        ["two", "do"],
      ]),
    );
    const heard: Record<string, WorkThreadQuestionType>[] = [];
    types.subscribe(() => heard.push(says(types)));
    await store.post(id, { type: "answer", ask, questionId: "one", answer: YES }, PERSON);
    await store.post(id, { type: "state", state: "closed" }, BY);
    await store.post(id, { type: "state", state: "open" }, BY);
    expect(heard).toEqual([{ two: "do" }, {}, { two: "do" }]);
  });
});

test.each([
  ["Which of the two do you want?", ["This", "That"], "decide"],
  ["May I set this for good, and will you run one command?", ["Yes", "No"], "decide"],
  ["Shall I change both passwords?", ["Yes", "No"], "decide"],
  ["Which account is it?", [], "tell"],
  ["Please run this one command on your laptop. What does it say at the end?", ["Done"], "do"],
  ["Can you switch it to the other certificate today?", ["Yes", "No"], "do"],
  ["When can you plug the cable in?", [], "do"],
  ["Could you ask her why it was left out?", ["Yes", "No"], "do"],
  ["What does the window say after you paste this block?", ["It logged in"], "do"],
  ["Does the app work on your real iPad?", ["It works", "Something is off"], "do"],
] as const)("asked without a type: %s", (question, options, type) => {
  expect(guessedType({ question, options: options.map((label) => ({ label })) })).toBe(type);
});
