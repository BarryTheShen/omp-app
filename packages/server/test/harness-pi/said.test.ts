/** What a person says while a tool runs: it reaches the model at the next request, and stays there. */
import { afterEach, expect } from "bun:test";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Reply } from "./model";
import { asksTheSame, endAll, entriesOf, picture, place, test, until } from "./rig";

afterEach(endAll);

const bash = (command: string): Reply => ({ calls: [{ name: "bash", args: { command } }] });

test("said during a tool, with a picture: in the next request, the one after, the next run's and after a restart", async () => {
  let tools = 0;
  const at = await place(({ lines }) => {
    if (lines.at(-1) === "user go") return bash("sleep 0.4; echo first");
    if (tools++ === 0) return bash("echo second");
    return { text: "done" };
  });
  const chat = await at.start();
  await chat.ask("prompt", { text: "go" });
  await chat.inTool();
  const streamingBehavior = "steer" as const;
  await chat.ask("prompt", { text: "look here", images: [picture(20, 10)], streamingBehavior });
  // As a plugin's command would be typed, too.
  await chat.ask("prompt", { text: "/and this", streamingBehavior });
  await chat.settled();
  const told = [
    "system",
    "user go",
    "assistant → bash",
    "tool first\n",
    "user look here [picture]",
    "user /and this",
  ];
  expect(at.model.asked.map(({ lines }) => lines)).toEqual([
    ["system", "user go"],
    told,
    [...told, "assistant → bash", "tool second\n"],
  ]);
  const next = await asksTheSame(at, chat, {}, "and then");
  expect(next.slice(0, told.length)).toEqual(told);
  expect(next.at(-1)).toBe("user and then");
  const said = (await entriesOf(chat.file)).flatMap(({ message }) =>
    message?.role === "user" ? [message.content[0].text] : [],
  );
  expect(said).toEqual(["go", "look here", "/and this", "and then"]);
});

test("a picture too large for a model is made smaller, once: the chat goes on with it as it was made", async () => {
  const at = await place(() => ({ text: "seen" }));
  const chat = await at.start();
  await chat.say("a large one", [picture(4_000, 3_000)]);
  await asksTheSame(at, chat, {}, "again");
  const first = JSON.stringify(at.model.asked.at(-1)?.body.messages[1]);
  expect(first).toContain("original 4000x3000");
  await chat.end();
  const folder = join(chat.file.slice(0, -".jsonl".length), "pictures");
  const [kept] = await readdir(folder);
  const made = { data: "bWFkZQ==", mimeType: "image/png", note: "made before" };
  await Bun.write(join(folder, kept as string), JSON.stringify(made));
  const next = await at.start({}, chat.file);
  await next.say("once more");
  expect(JSON.stringify(at.model.asked.at(-1)?.body.messages[1])).toContain("made before");
}, 20_000);

test("said as the last reply is written: the run goes on with it, and answers it once", async () => {
  const at = await place(({ lines }) => ({ text: `re: ${lines.at(-1)} and more words`, each: 40 }));
  const chat = await at.start();
  await chat.ask("prompt", { text: "one" });
  await until(() => chat.events.some(({ type }) => type === "message_update"));
  await chat.ask("prompt", { text: "two", streamingBehavior: "steer" });
  await chat.ask("prompt", { text: "three", streamingBehavior: "followUp" });
  await chat.settled();
  expect(at.model.asked.map(({ lines }) => lines.at(-1))).toEqual([
    "user one",
    "user two",
    "user three",
  ]);
  const results = chat.events.flatMap((event) =>
    event.type === "prompt_result" ? [event.status] : [],
  );
  expect(results).toEqual(["completed", "completed", "completed"]);
  await asksTheSame(at, chat, {}, "four");
});

test("a stop ends the reply, and the chat goes on from there", async () => {
  const at = await place(({ lines }) =>
    lines.at(-1) === "user go" ? { text: "a b c d e f g h", each: 80 } : { text: "ok" },
  );
  const chat = await at.start();
  await chat.ask("prompt", { text: "go" });
  await until(() => chat.events.some(({ type }) => type === "message_update"));
  await chat.ask("abort", {});
  const last = (await entriesOf(chat.file)).at(-1).message;
  expect(last).toMatchObject({ role: "assistant", stopReason: "aborted", errorMessage: "Stopped" });
  await asksTheSame(at, chat, {}, "on");
});

test("stopped before pi was given it, a message is told with the next one", async () => {
  const at = await place(() => ({ text: "ok" }));
  // The chat's first run waits for the person's MCP servers.
  const answers = ({ method }: { readonly method: string }) =>
    method === "app.mcp_tools" ? new Promise(() => undefined) : undefined;
  const chat = await at.start({ answers });
  for (const text of ["paint the door", "in green"]) {
    await chat.ask("prompt", { text });
    await until(async () => (await chat.ask("get_state", {})).messageCount % 2 === 1);
    await chat.ask("abort", {});
    await chat.settled();
  }
  expect(at.model.asked).toEqual([]);
  await chat.say("and the wall");
  expect(at.model.asked.at(-1)?.lines).toEqual([
    "system",
    "user paint the door",
    "user in green",
    "user and the wall",
  ]);
}, 20_000);

test("a notice the app leaves: at rest it stands there and begins nothing, during a run its next step reads it", async () => {
  const at = await place(({ lines }) =>
    lines.at(-1) === "user go" ? bash("sleep 0.4; echo first") : { text: "done", each: 40 },
  );
  const chat = await at.start();
  const leave = (id: string): Promise<unknown> =>
    chat.ask("leave_notice", { id, source: "news", text: `The ${id} one.` });
  const noticed = (id: string): string =>
    `user <app-notice source="news">\nThe ${id} one.\n</app-notice>`;
  const stands = async (): Promise<string[]> =>
    (await entriesOf(chat.file)).flatMap(({ customType, details }) =>
      customType === "app-notice" ? [details.id] : [],
    );

  await chat.say("hello");
  // Asked again, as by a server that takes the chat over, it stands there once.
  await Promise.all([leave("first"), leave("first")]);
  expect(await stands()).toEqual(["first"]);
  expect(at.model.asked).toHaveLength(1);

  await chat.ask("prompt", { text: "go" });
  await chat.inTool();
  await leave("second");
  await until(() => at.model.asked.length === 3);
  await leave("third");
  await chat.settled();
  expect(await stands()).toEqual(["first", "second", "third"]);
  const told = [
    "system",
    "user hello",
    "assistant done",
    noticed("first"),
    "user go",
    "assistant → bash",
    "tool first\n",
    noticed("second"),
    "assistant done",
    noticed("third"),
  ];
  expect(at.model.asked.at(-1)?.lines).toEqual(told);

  // One that a Stop keeps from its step is there for what comes next.
  await chat.ask("prompt", { text: "go" });
  await chat.inTool();
  const fourth = leave("fourth");
  await chat.ask("abort", {});
  await fourth;
  const next = await asksTheSame(at, chat, {}, "and then");
  expect(next.filter((line) => line.includes("The fourth one."))).toHaveLength(1);
  expect(next.at(-1)).toBe("user and then");
}, 30_000);
