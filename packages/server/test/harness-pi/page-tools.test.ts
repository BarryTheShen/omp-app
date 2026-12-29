/** The tools of a page around the chat: its model's while the page is there, done by the page, and stopped with the run. */
import { afterEach, expect } from "bun:test";
import type { HostRequest } from "@omp-app/contracts/chat-host";
import type { Asked } from "./model";
import { endAll, place, test, until } from "./rig";

afterEach(endAll);

const tool = (name: string) => ({
  name,
  description: "Reads the page the person looks at.",
  parameters: { type: "object", properties: { part: { type: "string" } } },
});
const words = (text: string) => ({ content: [{ type: "text", text }] });
/** A model that calls the tool it is told to, `<name> <argument>`, and then says it is done. */
const calls = ({ lines }: Asked) => {
  const [, name, part] = /^user call (\S+) ?(.*)$/.exec(lines.at(-1) ?? "") ?? [];
  return name === undefined ? { text: "done" } : { calls: [{ name, args: { part } }] };
};
const PLACEHOLDER = "$$KEY_2XUBD7NWOZ1U:L$$";

test("a page's tool is the model's while the page gives it, and the page does what is called", async () => {
  const asked: HostRequest[] = [];
  const at = await place(calls);
  const chat = await at.start({
    secrets: [{ placeholder: PLACEHOLDER, value: "hunter2-of-the-page", name: "KEY" }],
    answers: (request) => {
      if (request.method !== "tool.call") return undefined;
      asked.push(request);
      return request.params.arguments.part === "none"
        ? { ...words("That page is not in front."), isError: true }
        : words("the page, and hunter2-of-the-page");
    },
  });
  const known = (): boolean =>
    at.model.asked.at(-1)?.body.tools?.some((one) => one.function.name === "read_page") === true;
  await chat.say("hello");
  expect(known()).toBeFalse();
  const given = { tools: [tool("read_page")] };
  expect(await chat.ask("set_host_tools", given)).toEqual({ toolNames: ["read_page"] });
  await chat.say("call read_page top");
  expect(asked).toMatchObject([{ params: { toolName: "read_page", arguments: { part: "top" } } }]);
  expect(at.model.asked.at(-1)?.lines.at(-1)).toBe(`tool the page, and ${PLACEHOLDER}`);
  await chat.say("call read_page none");
  expect(at.model.asked.at(-1)?.lines.at(-1)).toBe("tool That page is not in front.");

  // No page may stand for a tool of the chat's own, nor does the try take those it has.
  const bash = { tools: [tool("bash")] };
  await expect(chat.ask("set_host_tools", bash)).rejects.toThrow('a tool "bash" already');
  await chat.say("go on");
  expect(known()).toBeTrue();

  await chat.ask("set_host_tools", { tools: [] });
  await chat.say("the page is closed");
  expect(known()).toBeFalse();
  expect(await chat.ask("set_host_tools", given)).toEqual({ toolNames: ["read_page"] });
  await chat.say("and open again");
  expect(known()).toBeTrue();
});

test("a stop ends a call that nobody has answered, a page's and one of the app's own", async () => {
  const waiting: HostRequest[] = [];
  const at = await place(calls);
  const chat = await at.start({
    answers: (request) => {
      if (request.method !== "tool.call" && request.method !== "app.threads") return undefined;
      waiting.push(request);
      return new Promise(() => undefined);
    },
  });
  await chat.ask("set_host_tools", { tools: [tool("read_page")] });
  for (const name of ["read_page", "thread_read"]) {
    const before = waiting.length;
    await chat.ask("prompt", { text: `call ${name}` });
    await until(() => waiting.length > before);
    await chat.ask("abort", {});
    await chat.settled();
  }
  // The page is told to stop too.
  const [call] = waiting;
  expect(chat.events).toContainEqual({ type: "tool_cancel", requestId: call?.id ?? "" });
  await chat.say("hello again");
  expect(at.model.asked.at(-1)?.lines.at(-1)).toBe("user hello again");
});
