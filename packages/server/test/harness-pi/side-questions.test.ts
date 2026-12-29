/** A side question is answered from what a pi chat holds, beside it, and nothing of it gets into the chat. */
import { afterEach, expect } from "bun:test";
import { join } from "node:path";
import { SPENT } from "../../src/chat-program/chat-file";
import { endAll, entriesOf, listing, place, test, until } from "./rig";

afterEach(endAll);

type Chat = Awaited<ReturnType<Awaited<ReturnType<typeof place>>["start"]>>;

/** Asks one and waits for its answer: the topic then. */
async function asks(chat: Chat, question: string, recordId?: string) {
  const { record } = await chat.ask("btw", { question, ...(recordId && { recordId }) });
  const now = async () => (await chat.ask("get_btw_history", {})).records[0];
  await until(async () =>
    [await now()].every((each) => (each?.followUps?.at(-1) ?? each)?.status !== "running"),
  );
  const topic = await now();
  expect(topic?.id).toBe(record.id);
  return topic as NonNullable<typeof topic>;
}

const aside = expect.stringMatching(/^user <side-question>/);

test("while the chat works its model answers from the chat's own request, with the question at its end; the chat hears nothing of it", async () => {
  const at = await place(({ lines }) => {
    const last = lines.at(-1) ?? "";
    if (last.includes("how far?")) return { text: "half way there" };
    if (last.includes("and then?")) return { text: "then it ends" };
    return last === "user go"
      ? { calls: [{ name: "bash", args: { command: "until [ -e go ]; do sleep 0.05; done" } }] }
      : { text: "done" };
  });
  const chat = await at.start();
  await chat.ask("prompt", { text: "go" });
  await chat.inTool();
  const own = at.model.asked[0];

  const first = await asks(chat, " how far? ");
  expect(first).toMatchObject({
    question: "how far?",
    answer: "half way there",
    status: "complete",
  });
  const pieces = chat.events.flatMap((event) => (event.type === "btw_delta" ? [event.delta] : []));
  expect(pieces).toEqual(["half ", "way ", "there"]);
  const beside = at.model.asked[1];
  expect(beside?.body.messages.slice(0, 2)).toEqual([...(own?.body.messages ?? [])]);
  expect([beside?.body.tools, beside?.body.prompt_cache_key]).toEqual([
    own?.body.tools,
    own?.body.prompt_cache_key,
  ]);
  expect(beside?.lines.slice(2)).toEqual([
    "assistant → bash",
    expect.stringMatching(/^tool /),
    aside,
  ]);

  const { followUps } = await asks(chat, "and then?", first.id);
  expect(followUps).toMatchObject([{ answer: "then it ends", status: "complete" }]);
  expect(at.model.asked[2]?.lines.slice(-3)).toEqual([aside, "assistant half way there", aside]);

  await Bun.write(join(at.folder, "go"), "");
  await chat.settled();
  expect(at.model.asked[3]?.lines).toEqual([
    "system",
    "user go",
    "assistant → bash",
    expect.stringMatching(/^tool /),
  ]);
  const kept = await entriesOf(chat.file);
  expect(JSON.stringify(kept)).not.toContain("how far?");
  // What the two used is the chat's.
  expect(kept.filter(({ customType }) => customType === SPENT)).toHaveLength(2);

  await chat.end();
  const next = await at.start({}, chat.file);
  const { records } = await next.ask("get_btw_history", {});
  expect(records).toEqual([{ ...first, followUps }]);
});

test("a paused chat answers one; what its model calls there is not carried out, and it is asked again for words", async () => {
  const at = await place(({ lines, body }) => {
    if (!lines.at(-1)?.includes("<side-question>")) return { text: "hello" };
    return body.tool_choice === "none"
      ? { text: "it is not" }
      : { calls: [{ name: "write", args: { path: "made.txt", content: "x" } }] };
  });
  const chat = await at.start();
  // Of a chat in which nothing was said, and that leaves nothing.
  expect(await asks(chat, "is it there?")).toMatchObject({ answer: "it is not" });
  expect(at.model.asked[0]?.lines).toEqual(["system", aside]);
  expect(await listing(at.chats)).toEqual([]);

  await chat.say("hi");
  await chat.ask("pause", {});
  expect(await asks(chat, "is it there now?")).toMatchObject({ answer: "it is not" });
  expect(await Bun.file(join(at.folder, "made.txt")).exists()).toBe(false);
  expect((await chat.ask("get_state", {})).messageCount).toBe(2);
});
