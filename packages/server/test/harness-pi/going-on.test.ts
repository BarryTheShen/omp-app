/** What pi's model is asked as a chat goes on from the app's own file, goes back, and tries again. */
import { afterEach, expect } from "bun:test";
import { isSummary, type Reply } from "./model";
import { asksTheSame, endAll, entriesOf, place, test, until } from "./rig";

afterEach(endAll);

/** Answers `keep x`, `kept` and `read x` with those tools, a summary with a number, all else with the words it was sent. */
let summaries = 0;
const plain = ({ lines }: { readonly lines: readonly string[] }): Reply => {
  if (isSummary(lines)) return { text: `summary ${++summaries}` };
  const last = lines.at(-1) ?? "";
  const [, word] = /^user keep (.+)$/.exec(last) ?? [];
  if (word !== undefined) return { calls: [{ name: "keep", args: { word } }] };
  if (last === "user kept") return { calls: [{ name: "kept", args: {} }] };
  if (last === "user look") return { calls: [{ name: "read", args: { path: "notes.txt" } }] };
  return { text: `re: ${last}`, tokens: last.includes("full") ? 95_000 : 10 };
};

test("a chat goes on after a restart with exactly what was said, to the letter", async () => {
  const at = await place(plain);
  const chat = await at.start();
  await chat.say("look");
  await chat.ask("set_model", { provider: "fake", modelId: "other" });
  await chat.say("and now");
  expect(await asksTheSame(at, chat, {}, "still there?")).toEqual([
    "system",
    "user look",
    "assistant → read",
    "tool the notes\n",
    "assistant re: tool the notes\n",
    "user and now",
    "assistant re: user and now",
    "user still there?",
  ]);
  expect(at.model.asked.at(-1)?.body.model).toBe("other");
});

test("after a summary only what counts since is sent, and a plugin still has its last entry from before it", async () => {
  summaries = 0;
  const at = await place(plain);
  const settings = { compaction: { keepRecentTokens: 12 } };
  const chat = await at.start({ settings });
  await chat.say("keep early");
  await chat.say("keep late");
  await chat.say("this makes it full");
  await chat.say("after it");
  const kept = ["system", expect.stringContaining("summary 1")];
  expect(at.model.asked.at(-1)?.lines).toEqual([
    ...kept,
    "user this makes it full",
    "assistant re: user this makes it full",
    "user after it",
  ]);
  const last = await asksTheSame(at, chat, { settings }, "kept");
  expect(last.slice(-2)).toEqual(["assistant → kept", "tool late"]);
  expect(last.length).toBe(at.model.asked.at(-1)?.lines.length as number);
  expect(JSON.stringify(last)).not.toContain("keep early");

  // And after a second one, with the first in it.
  await chat.say("this makes it full again");
  const summary = at.model.asked.findLast(({ lines }) => isSummary(lines));
  expect(summary?.lines.at(-1)).toContain("summary 1");
  const since = await asksTheSame(at, chat, { settings }, "kept");
  expect(since[1]).toContain("summary 2");
  expect(since.at(-1)).toBe("tool late");
  const kinds = (await entriesOf(chat.file)).map(({ type }) => type);
  expect(kinds.filter((type) => type === "compaction").length).toBe(2);
});

test("a summary asked for by hand holds the messages back until it is done", async () => {
  summaries = 0;
  const at = await place(async (asked) => {
    if (isSummary(asked.lines)) await Bun.sleep(300);
    return plain(asked);
  });
  const settings = { compaction: { keepRecentTokens: 4 } };
  const chat = await at.start({ settings });
  await chat.say("one");
  await chat.say("two");
  const done = chat.ask("compact", {});
  await Bun.sleep(100);
  expect(await chat.ask("get_state", {})).toMatchObject({ isCompacting: true });
  await chat.ask("prompt", { text: "three" });
  await done;
  await chat.settled();
  expect(at.model.asked.at(-1)?.lines).toEqual([
    "system",
    expect.stringContaining("summary 1"),
    "user two",
    "assistant re: user two",
    "user three",
  ]);
  await asksTheSame(at, chat, { settings }, "four");

  await chat.say("/compact the numbers");
  const typed = at.model.asked.at(-1);
  expect(isSummary(typed?.lines ?? [])).toBeTrue();
  expect(JSON.stringify(typed?.body.messages)).toContain("the numbers");
});

test("a reply that failed is left out as the chat asks again, by itself, by hand and after a restart", async () => {
  let refuse = 1;
  const at = await place((asked) => {
    if (refuse-- > 0) return { status: 503, text: "overloaded" };
    return plain(asked);
  });
  const settings = { retry: { baseDelayMs: 1 } };
  const chat = await at.start({ settings });
  // By itself.
  await chat.say("one");
  expect(at.model.asked.map(({ lines }) => lines)).toEqual([
    ["system", "user one"],
    ["system", "user one"],
  ]);
  // By hand: refused for good first.
  refuse = 1;
  at.model.says((asked) => (refuse-- > 0 ? { status: 400, text: "bad request" } : plain(asked)));
  await chat.say("two");
  const state = await entriesOf(chat.file);
  expect(state.at(-1).message).toMatchObject({ role: "assistant", stopReason: "error" });
  await chat.say("/retry");
  const whole = ["system", "user one", "assistant re: user one", "user two"];
  expect(at.model.asked.at(-1)?.lines).toEqual(whole);
  expect(at.model.asked.at(-2)?.lines).toEqual(whole);
  expect(await asksTheSame(at, chat, { settings }, "three")).toEqual([
    ...whole,
    "assistant re: user two",
    "user three",
  ]);
  // After a restart, with the failed one at the end.
  refuse = 1;
  at.model.says((asked) => (refuse-- > 0 ? { status: 400, text: "bad request" } : plain(asked)));
  await chat.say("four");
  await chat.end();
  const next = await at.start({ settings }, chat.file);
  await next.say("/retry");
  expect(at.model.asked.at(-1)?.lines).toEqual(at.model.asked.at(-2)?.lines as never);
  expect(at.model.asked.at(-1)?.lines.at(-1)).toBe("user four");
  expect((await entriesOf(chat.file)).at(-1).message.content[0].text).toBe("re: user four");
});

test("a plugin's message begins a run of its own", async () => {
  const at = await place(({ lines }) =>
    lines.at(-1) === "user go" ? { calls: [{ name: "wake", args: { ms: 300 } }] } : { text: "ok" },
  );
  const chat = await at.start();
  await chat.say("go");
  const { length } = at.model.asked;
  while (at.model.asked.length === length) await Bun.sleep(20);
  await chat.settled();
  expect(at.model.asked.at(-1)?.lines.slice(-2)).toEqual(["assistant ok", "user the job is done"]);
  expect(chat.events.filter(({ type }) => type === "agent_start").length).toBe(2);
  await asksTheSame(at, chat, {}, "and then?");
});

test("two jobs that ended before a message was typed stand before it after a restart too", async () => {
  const wake = { name: "wake", args: { ms: 50 } };
  const at = await place(({ lines }) =>
    lines.at(-1) === "user go"
      ? { calls: [wake, wake, { name: "bash", args: { command: "sleep 0.5" } }] }
      : { text: "ok" },
  );
  const chat = await at.start();
  await chat.ask("prompt", { text: "go" });
  await chat.inTool();
  await Bun.sleep(200);
  await chat.ask("prompt", { text: "well", streamingBehavior: "steer" });
  await chat.settled();
  const lines = await asksTheSame(at, chat, {}, "and then?");
  expect(lines.slice(-5)).toEqual([
    "user the job is done",
    "user the job is done",
    "user well",
    "assistant ok",
    "user and then?",
  ]);
});

test("a chat that begins anew has nothing of the one before, and a file of its own", async () => {
  const at = await place(plain);
  const chat = await at.start();
  await chat.say("keep one");
  await chat.ask("new_session", {});
  await chat.say("kept");
  expect(at.model.asked.at(-1)?.lines).toEqual([
    "system",
    "user kept",
    "assistant → kept",
    "tool nothing",
  ]);
  const { sessionFile } = await chat.ask("get_state", {});
  expect(sessionFile).not.toBe(chat.file);
  const said = (await entriesOf(sessionFile as string)).filter(({ type }) => type === "message");
  expect(said.length).toBe(4);
});

test("a chat that goes on another day is asked beside it for the name it keeps, by its own model", async () => {
  const at = await place(({ lines }) =>
    lines.at(-1)?.includes("<title-request>") === true
      ? { text: "<title>The notes</title>" }
      : { text: "ok", tokens: 100, cached: 60 },
  );
  const chat = await at.start();
  await chat.say("look at line 3");
  await chat.end();
  // As it stands there when it got its name on the day before.
  const [title = "", head = "", ...rest] = (await Bun.file(chat.file).text()).split("\n");
  const named = JSON.stringify({ ...JSON.parse(title), title: "Line 3", source: "auto", pad: "" });
  const pad = " ".repeat(title.length - named.length);
  const before = new Date(Date.now() - 24 * 60 * 60 * 1_000).toISOString();
  await Bun.write(
    chat.file,
    [
      named.replace('"pad":""', `"pad":"${pad}"`),
      JSON.stringify({ ...JSON.parse(head), timestamp: before }),
      ...rest,
    ].join("\n"),
  );
  const next = await at.start({}, chat.file);
  await next.say("and line 4");
  await until(async () => (await next.ask("get_state", {})).sessionName === "The notes");
  const asked = at.model.asked.at(-1)?.lines ?? [];
  expect(asked.slice(0, -1)).toEqual([
    "system",
    "user look at line 3",
    "assistant ok",
    "user and line 4",
    "assistant ok",
  ]);
  const requests = at.model.asked.length;
  await next.say("and line 5");
  expect(at.model.asked).toHaveLength(requests + 1);
  expect((await entriesOf(chat.file))[0]).toMatchObject({ title: "The notes", source: "user" });
});
