/** What pi's model is asked once a chat went back to an earlier message: nothing of what came after that one. */
import { afterEach, expect } from "bun:test";
import { isSummary, type Reply } from "./model";
import { asksTheSame, endAll, entriesOf, place, test, until } from "./rig";

afterEach(endAll);

const call = (name: string, args: object): Reply => ({ calls: [{ name, args }] });
const settings = { compaction: { keepRecentTokens: 12 } };

/** The entry of what the person said in these words, last. */
const saidAs = async (file: string, words: string): Promise<string> =>
  (await entriesOf(file)).findLast(
    ({ message }) => message?.role === "user" && message.content[0]?.text === words,
  ).id;

test("a chat goes back to before a message, also to one from before a summary, and to after a reply; so does the next program", async () => {
  const at = await place(({ lines }) => {
    if (isSummary(lines)) return { text: "in short" };
    const last = lines.at(-1) ?? "";
    return { text: `re: ${last}`, tokens: last.includes("full") ? 95_000 : 10 };
  });
  const chat = await at.start({ settings });
  for (const text of ["one", "two", "this makes it full", "after"]) await chat.say(text);
  await chat.ask("set_model", { provider: "fake", modelId: "other" });
  await chat.ask("set_thinking_level", { level: "high" });
  const back = async (words: string) =>
    chat.ask("navigate_tree", { entryId: await saidAs(chat.file, words) });
  const set = async () => {
    const { model, thinkingLevel, messageCount } = await chat.ask("get_state", {});
    expect([model?.id, thinkingLevel]).toEqual(["other", "high"]);
    expect(at.model.asked.at(-1)?.body.model).toBe("other");
    return messageCount;
  };

  expect(await back("after")).toMatchObject({ cancelled: false, editorText: "after" });
  expect(await asksTheSame(at, chat, { settings }, "instead")).toEqual([
    "system",
    expect.stringContaining("in short"),
    "user this makes it full",
    "assistant re: user this makes it full",
    "user instead",
  ]);
  expect(await set()).toBe(8);

  // pi has not got what the summary stood for: it is read from the chat's file.
  await back("two");
  expect(await asksTheSame(at, chat, { settings }, "instead")).toEqual([
    "system",
    "user one",
    "assistant re: user one",
    "user instead",
  ]);
  expect(await set()).toBe(4);

  // To after a reply on the way it left first.
  const replies = (await entriesOf(chat.file)).filter(
    ({ message }) => message?.role === "assistant",
  );
  const went = await chat.ask("navigate_tree", { entryId: replies[1].id });
  expect(went.editorText).toBeUndefined();
  expect(await asksTheSame(at, chat, { settings }, "and more")).toEqual([
    "system",
    "user one",
    "assistant re: user one",
    "user two",
    "assistant re: user two",
    "user and more",
  ]);

  await back("one");
  expect(await set()).toBe(0);
  expect(await asksTheSame(at, chat, { settings }, "first")).toEqual(["system", "user first"]);
}, 30_000);

test("a chat that goes back has its to-do list as it was there, and its jobs go on", async () => {
  const at = await place(({ lines }) => {
    const last = lines.at(-1) ?? "";
    if (last === "user go") return call("todo", { action: "create", subject: "Water the tree" });
    if (last === "user begin")
      return call("todo", { action: "update", id: 1, status: "completed" });
    if (last === "user work")
      return call("bg_run", { name: "a nap", command: "sleep 30", isAgent: false });
    return { text: "done" };
  });
  const chat = await at.start({ plugins: ["todo", "background"] });
  for (const text of ["hello", "go", "begin"]) await chat.say(text);
  await chat.ask("prompt", { text: "work" });
  // It is not settled while the job goes on.
  await until(() => chat.events.filter(({ type }) => type === "agent_end").length === 4);
  const statuses = async () =>
    (await chat.ask("get_state", {})).todoPhases.flatMap(({ tasks }) =>
      tasks.map(({ status }) => status),
    );
  expect(await statuses()).toEqual(["completed"]);
  await chat.ask("navigate_tree", { entryId: await saidAs(chat.file, "begin") });
  expect(await statuses()).toEqual(["pending"]);
  const { jobs } = await chat.ask("get_jobs", {});
  expect(jobs?.running).toMatchObject([{ status: "running" }]);
  await chat.ask("navigate_tree", { entryId: await saidAs(chat.file, "go") });
  expect(await statuses()).toEqual([]);
}, 30_000);

test("what a chat is set to counts after a summary and the next start, though it was said before", async () => {
  const at = await place(({ lines }) => {
    if (isSummary(lines)) return { text: "in short" };
    return { text: "ok", tokens: lines.at(-1)?.includes("full") ? 95_000 : 10 };
  });
  const chat = await at.start({ settings });
  await chat.ask("set_model", { provider: "fake", modelId: "other" });
  await chat.ask("set_thinking_level", { level: "high" });
  for (const text of ["the first of all", "the second one", "this makes it full", "after"])
    await chat.say(text);
  expect((await entriesOf(chat.file)).some(({ type }) => type === "compaction")).toBeTrue();
  await chat.end();
  const next = await at.start({ settings }, chat.file);
  expect(await next.ask("get_state", {})).toMatchObject({
    model: { id: "other" },
    thinkingLevel: "high",
  });
});
