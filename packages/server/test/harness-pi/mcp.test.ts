/** The tools of the person's MCP servers in a chat: found, called, changed, stopped, and the same after a new start. */
import { afterEach, expect } from "bun:test";
import { readFile } from "node:fs/promises";
import { MadeServers, server, tool } from "./made-servers";
import type { Asked, Reply } from "./model";
import { asksTheSame, endAll, place, test, until } from "./rig";

afterEach(endAll);

const call = (name: string, args: object): Reply => ({ calls: [{ name, args }] });
const last = ({ lines }: Asked): string => lines.at(-1) ?? "";
const declared = ({ body }: Asked): string[] =>
  (body.tools ?? []).map(({ function: { name } }) => name);
const told = ({ body }: Asked): string => JSON.stringify(body.messages);
/** Long enough for whatever would come. */
const QUIET_MS = 700;

/** Looks for a tool that waters, and calls it with the word it is given. */
const waters = (asked: Asked): Reply => {
  const said = last(asked);
  if (said.startsWith("user water")) return call("tool_search", { query: "water the plants" });
  if (said.startsWith("tool Loaded")) return call("mcp__garden_water", { word: "beans" });
  return { text: "done" };
};
const garden = (more: Partial<ReturnType<typeof server>> = {}) => ({
  servers: [{ ...server("garden", "ready", "Looks after a garden."), ...more }, server("post")],
  tools: [tool("garden", "water", "Waters the plants"), tool("post", "send", "Sends a letter")],
});

test("the model is told of the servers, finds a tool, and what it gives: a picture, and the whole of a long text in a file", async () => {
  const at = await place(waters);
  const long = `start ${"0123456789".repeat(5_000)} end`;
  const mcp = new MadeServers(garden(), () => ({
    content: [
      { type: "text", text: long },
      { type: "image", data: PIXEL, mimeType: "image/png" },
    ],
  }));
  const chat = await at.start({ mcp });
  await chat.say("water");
  const [first, , third] = at.model.asked as [Asked, Asked, Asked];
  expect(told(first)).toContain("- garden: Looks after a garden.\\n- post\\n");
  expect(declared(first)).toContain("tool_search");
  expect(declared(first).filter((name) => name.startsWith("mcp__"))).toEqual([]);
  expect(mcp.calls).toMatchObject([{ tool: "mcp__garden_water", arguments: { word: "beans" } }]);
  expect(told(third)).toContain("image_url");
  const end = chat.events.findLast(({ type }) => type === "tool_execution_end");
  expect(end).toMatchObject({ toolName: "mcp__garden_water" });
  const path = /Full output: (\S+)/.exec(told(third))?.[1] ?? "";
  expect(path.startsWith(chat.file.replace(".jsonl", "/"))).toBeTrue();
  expect(await readFile(path, "utf8")).toBe(long);
  expect(told(third).length).toBeLessThan(long.length);
});

test("a chat that goes on asks the same, with its servers still starting, and changes with them only between runs", async () => {
  const gate = Promise.withResolvers<void>();
  const at = await place(async (asked) => {
    if (last(asked) === "user wait") {
      await gate.promise;
      return call("tool_search", { query: "tree" });
    }
    return waters(asked);
  });
  const mcp = new MadeServers(garden());
  const chat = await at.start({ mcp });
  await chat.say("water");
  // The process that runs them was started anew too, and has reached none so far.
  const starting = new MadeServers({
    servers: [server("garden", "starting"), server("post", "starting")],
    tools: [],
  });
  await asksTheSame(at, chat, { mcp: starting }, "water it again");

  await chat.ask("prompt", { text: "wait" });
  await until(() => last(at.model.asked.at(-1) as Asked) === "user wait");
  const { asked } = mcp;
  mcp.set({ servers: [server("wood")], tools: [tool("wood", "fell", "Fells a tree")] });
  await until(() => mcp.asked > asked);
  gate.resolve();
  await chat.settled();
  expect(last(at.model.asked.at(-1) as Asked)).toContain("No matching tools found.");
  expect(declared(at.model.asked.at(-1) as Asked)).toContain("mcp__garden_water");

  await chat.say("and now");
  const now = at.model.asked.at(-1) as Asked;
  expect(declared(now)).not.toContain("mcp__garden_water");
  expect(told(now)).toContain("- wood");
});

test("a call waits while the chat is paused, and Stop ends it at its server", async () => {
  const at = await place((asked) => ({ ...waters(asked), text: "one two three four", each: 60 }));
  const mcp = new MadeServers(garden(), () => new Promise(() => undefined));
  const chat = await at.start({ mcp });
  await chat.ask("prompt", { text: "water" });
  await until(() => at.model.asked.length === 2);
  await until(() => chat.events.filter(({ type }) => type === "message_update").length > 3);
  await chat.ask("pause", {});
  await Bun.sleep(QUIET_MS);
  expect(mcp.calls).toEqual([]);
  await chat.ask("resume", {});
  await until(() => mcp.calls.length === 1);
  await chat.ask("abort", {});
  await chat.settled();
  expect(mcp.stopped).toEqual([mcp.calls[0]?.id as string]);
  // The person stopped it: nothing failed.
  expect(chat.events.filter(({ type }) => type === "notice")).toEqual([]);
});

test("a server that wants a sign-in is said once, also after the next start", async () => {
  const at = await place(() => ({ text: "done" }));
  const mcp = new MadeServers(garden({ state: "signed_out" }));
  const notices = (chat: Awaited<ReturnType<typeof at.start>>) =>
    chat.events.flatMap((event) => (event.type === "notice" ? [event.message] : []));
  const chat = await at.start({ mcp });
  await chat.say("one");
  await chat.say("two");
  expect(notices(chat)).toEqual([expect.stringContaining("garden wants you to sign in")]);
  await chat.end();
  const next = await at.start({ mcp }, chat.file);
  await next.say("three");
  expect(notices(next)).toEqual([]);
});

/** One pixel. */
const PIXEL =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
