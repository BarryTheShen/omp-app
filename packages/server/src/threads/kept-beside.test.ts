/** The small files beside the threads: what one entry holds is that entry's alone, also after a while on an older version. */
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ThreadId, type WorkThreadAuthor } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { ThreadEtas } from "./etas";
import { ThreadPlans } from "./plans";
import { PutAway } from "./put-away";
import { QuestionClocks } from "./question-clocks";
import { QuestionTypes } from "./question-types";
import { SharedThreads } from "./shared";
import { WorkThreadStore } from "./store";

const DATA = join(import.meta.dir, "../../../../.data");
const NOW = Date.UTC(2026, 11, 24, 3, 0);
const LATER = NOW + 5 * 60 * 60_000;
const [CHAT, OTHER, THIRD] = ["chat-owner", "chat-other", "chat-third"].map((id) =>
  ThreadId.parse(id),
) as [ThreadId, ThreadId, ThreadId];
const BY: WorkThreadAuthor = { kind: "chat", threadId: CHAT, title: "a chat" };
const now = () => NOW;

const closing: { close: () => void }[] = [];
const roots: string[] = [];
afterEach(async () => {
  for (const each of closing.splice(0)) each.close();
  await Promise.all(roots.splice(0).map((root) => removeTree(root)));
});

/** A thread that asks two questions in its entry `ask`, and what a start of the server makes of the files beside it. */
async function setUp() {
  await Bun.write(join(DATA, ".keep"), "");
  const root = await mkdtemp(join(DATA, "kept-beside-"));
  roots.push(root);
  const store = await WorkThreadStore.open(root, { now });
  const { id } = await store.open({ title: "Plan", kind: "task", text: "", owner: CHAT }, BY);
  const questions = ["one", "two"].map((question) => ({
    id: question,
    question: `${question}?`,
    options: [{ label: "Yes" }, { label: "No" }],
    multi: false,
  }));
  const { entry } = await store.post(id, { type: "question", questions }, BY);
  await store.settled();
  const start = async () => {
    const threads = await WorkThreadStore.open(root, { now });
    const etas = await ThreadEtas.open(threads, now);
    const shared = await SharedThreads.open(threads);
    const away = await PutAway.open(threads, now);
    const types = await QuestionTypes.open(threads);
    const clocks = await QuestionClocks.open(threads, undefined, now);
    const plans = await ThreadPlans.open(threads, now);
    closing.push(etas, shared, away, types, clocks, plans);
    return { threads, etas, shared, away, types, clocks, plans };
  };
  return { folder: store.folder, id, ask: entry.id, start };
}

test("an entry this version does not know leaves the others be, and is still in the file after a change", async () => {
  const { folder, id, ask, start } = await setUp();
  const one = { thread: id, ask, question: "one" };
  const two = { thread: id, ask, question: "two" };
  const clock = { at: LATER, pick: "Yes", undo: "Say no." };
  // As a newer version left them: entries of another form, fields of its own, a thread this one cannot read.
  const files = {
    "etas.json": { [id]: { at: LATER, sure: "yes" }, newer: { at: LATER }, form: { by: "noon" } },
    "shared.json": {
      askers: { with: [] },
      [id]: { with: [OTHER], role: "reads" },
      newer: { with: [OTHER] },
      form: { all: true },
    },
    "seen.json": { [id]: NOW, newer: NOW, form: { at: NOW } },
    "pins.json": { [id]: NOW, newer: NOW },
    "away.json": [
      { ...one, until: LATER, why: "asleep" },
      { ...two, until: "tomorrow" },
    ],
    "question-types.json": [
      { ...one, type: "tell", by: "rule" },
      { ...two, type: "sign" },
    ],
    "question-clocks.json": [
      { ...one, ...clock, asked: 2 },
      { ...two, ...clock, at: "noon" },
    ],
    "plans.json": [
      { ...one, by: "rule" },
      { thread: id, ask: 2 },
    ],
  };
  for (const [name, saved] of Object.entries(files))
    await writeFile(join(folder, name), JSON.stringify(saved));

  const { threads, etas, shared, away, types, clocks, plans } = await start();
  expect(etas.get(id)).toBe(LATER);
  expect(shared.with(id)).toEqual([OTHER]);
  expect(threads.read(id)?.summary).toMatchObject({ seenAt: NOW, pinnedAt: NOW });
  expect(away.until(id, ask, "one")).toBe(LATER);
  expect(types.waiting(id).map(({ type }) => type)).toEqual(["tell", "decide"]);
  expect(clocks.of(id, ask, "one")).toMatchObject(clock);
  expect(clocks.of(id, ask, "two")).toBeUndefined();
  expect(plans.isPlan(id, ask, "one")).toBe(true);

  // Each file is written again.
  const { id: next } = await threads.open(
    { title: "Next", kind: "task", text: "", owner: CHAT },
    BY,
  );
  await etas.set(next, LATER);
  await shared.share(next, THIRD);
  await threads.setPinned(next, true);
  await threads.seen(next, NOW);
  const three = { thread: next, ask: "e9", question: "three" };
  await away.set(next, "e9", "three", LATER);
  await types.set(next, "e9", "three", "do");
  await clocks.set([{ ...three, ...clock }]);
  await plans.said(next, "e9", "three");
  const kept = async (name: string) => JSON.parse(await readFile(join(folder, name), "utf8"));
  for (const name of ["etas.json", "shared.json", "seen.json", "pins.json"] as const) {
    const saved = await kept(name);
    expect(saved).toMatchObject(files[name]);
    expect(saved[next]).toBeDefined();
  }
  for (const name of ["away.json", "question-types.json", "question-clocks.json"] as const) {
    const saved = await kept(name);
    const left: readonly object[] = files[name];
    expect(saved).toHaveLength(3);
    expect(saved).toEqual(expect.arrayContaining(left.slice()));
  }
  // Beside those three: since when threads wait for a yes.
  const saved = await kept("plans.json");
  expect(saved).toHaveLength(4);
  expect(saved).toEqual(expect.arrayContaining([{ since: NOW }, three, ...files["plans.json"]]));
  expect((await readdir(folder)).filter((name) => name.includes("unreadable"))).toEqual([]);
});

test("a file cut short is put aside once, and the next change starts a new one", async () => {
  const { folder, id, ask, start } = await setUp();
  const names = ["away.json", "etas.json", "pins.json", "plans.json", "question-clocks.json"];
  names.push("question-types.json", "seen.json", "shared.json");
  for (const name of names) await writeFile(join(folder, name), '{"a": [');
  await start();
  const { away } = await start();
  await away.set(id, ask, "one", LATER);
  const aside = (await readdir(folder)).filter((name) => name.includes(".unreadable-"));
  expect(aside.map((name) => name.replace(/\.unreadable-\d+$/, "")).toSorted()).toEqual(names);
  for (const name of aside) expect(await readFile(join(folder, name), "utf8")).toBe('{"a": [');
});
