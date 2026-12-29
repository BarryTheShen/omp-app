/** A pi chat's helpers as the app shows a chat's helpers: who works, what each does, its transcript, and what it came to. */
import { afterEach, expect } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ChatEvent } from "@omp-app/contracts/chat-host";
import { SubagentScanCache } from "../../src/modules/A1/sessions/subagent-cache";
import { collectSubagentTranscripts } from "../../src/modules/A1/sessions/subagents";
import type { Asked, Reply } from "./model";
import { endAll, entriesOf, place, test, until } from "./rig";

afterEach(endAll);

const GIVEN = { plugins: ["helpers"] } as const;
const call = (name: string, args: object): Reply => ({ calls: [{ name, args }] });
const last = ({ lines }: Asked): string => lines.at(-1) ?? "";

/** The chat has one helper look around, who waits for a file by its task's name. */
const looking = (asked: Asked): Reply => {
  if (last(asked) === "user go") return call("subagent", { agent: "helper", task: "look around" });
  const where = /^user Task: look (\w+)$/.exec(last(asked))?.[1];
  if (where === undefined) return { text: "all is well", tokens: 200 };
  const wait = `touch ${where}-began; until [ -e ${where} ]; do sleep 0.05; done; echo seen`;
  return { ...call("bash", { command: wait }), tokens: 100 };
};

const told = (events: readonly ChatEvent[]) => ({
  /** Who worked after each start and end, and who had ended. */
  helpers: events.flatMap((event) =>
    event.type === "helpers"
      ? [[...event.working, ...event.ended.map(({ id, status }) => `${id} ${status}`)].join(", ")]
      : [],
  ),
  ends: events.flatMap((event) =>
    event.type === "subagent_lifecycle" ? [`${event.payload.id} ${event.payload.status}`] : [],
  ),
  progress: events.flatMap((event) =>
    event.type === "subagent_progress" ? [event.payload.progress] : [],
  ),
});

/** The transcripts as the server lists them. */
const listed = async (file: string) =>
  (
    await collectSubagentTranscripts(
      file,
      async () => "free",
      new SubagentScanCache({
        onError: (error) => {
          throw error;
        },
      }),
    )
  ).subagents.map(({ agentId, agent, status }) => ({ agentId, agent, status }));

test("a helper is listed while it works; its transcript lies beside the chat's and says that it finished", async () => {
  const at = await place(looking);
  const chat = await at.start(GIVEN);
  expect(await chat.ask("set_subagent_subscription", { level: "progress" })).toEqual({
    level: "progress",
  });
  await chat.ask("prompt", { text: "go" });
  await until(() => existsSync(join(at.folder, "around-began")));
  const sessionFile = join(chat.file.replace(/\.jsonl$/, ""), "Helper-1.jsonl");
  const { subagents } = await chat.ask("get_subagents", {});
  const parentToolCallId = expect.any(String);
  expect(subagents).toMatchObject([
    {
      id: "Helper-1",
      agent: "helper",
      status: "running",
      description: "look around",
      sessionFile,
      parentToolCallId,
      progress: {
        currentTool: "bash",
        toolCount: 0,
        contextTokens: 101,
        contextWindow: 100_000,
        resolvedModel: "fake/m",
      },
    },
  ]);
  await Bun.write(join(at.folder, "around"), "");
  await chat.settled();
  expect(await chat.ask("get_subagents", {})).toEqual({ subagents: [] });
  const { helpers, ends, progress } = told(chat.events);
  expect(helpers).toEqual(["Helper-1", "Helper-1 completed"]);
  expect(ends).toEqual(["Helper-1 started", "Helper-1 completed"]);
  expect(progress.at(-1)).toMatchObject({ toolCount: 1, recentTools: [{}], contextTokens: 201 });
  expect(progress.at(-1)?.cost).toBeGreaterThan(0);

  expect(await listed(chat.file)).toEqual([
    { agentId: "Helper-1", agent: "helper", status: "completed" },
  ]);
  const said = (await entriesOf(sessionFile)).filter(({ type }) => type === "message");
  expect(said.map(({ message }) => message.role)).toEqual([
    "user",
    "assistant",
    "toolResult",
    "assistant",
  ]);
  expect(said[2].message).toMatchObject({
    toolName: "bash",
    content: [{ text: "seen\n" }],
    details: { wallTimeMs: expect.any(Number) },
  });

  // Its server is another now: it is told who ended. And the chat's next run counts on.
  chat.events.length = 0;
  await chat.ask("replay_live", {});
  expect(told(chat.events).helpers).toEqual(["Helper-1 completed"]);
  await chat.end();
  const next = await at.start(GIVEN, chat.file);
  await next.say("go");
  expect((await listed(chat.file)).map(({ agentId }) => agentId)).toEqual(["Helper-1", "Helper-2"]);
});

test("two at once: each ends for itself; one stopped from the app, and the chat hears of it", async () => {
  const at = await place((asked) =>
    last(asked) === "user go"
      ? call("subagent", {
          tasks: ["left", "right"].map((where) => ({ agent: "helper", task: `look ${where}` })),
        })
      : looking(asked),
  );
  const chat = await at.start(GIVEN);
  await chat.ask("prompt", { text: "go" });
  await until(() =>
    ["left", "right"].every((where) => existsSync(join(at.folder, `${where}-began`))),
  );
  const { subagents } = await chat.ask("get_subagents", {});
  expect(subagents.map(({ description }) => description).sort()).toEqual([
    "look left",
    "look right",
  ]);
  const idOf = (what: string) =>
    subagents.find(({ description }) => description === what)?.id as string;
  await Bun.write(join(at.folder, "left"), "");
  await until(async () => (await chat.ask("get_subagents", {})).subagents.length === 1);
  expect(await chat.ask("cancel_subagent", { subagentId: idOf("look left") })).toEqual({
    cancelled: false,
  });
  expect(await chat.ask("cancel_subagent", { subagentId: idOf("look right") })).toEqual({
    cancelled: true,
  });
  await chat.settled();
  expect(told(chat.events).helpers.slice(-2)).toEqual([
    `${idOf("look right")}, ${idOf("look left")} completed`,
    `${idOf("look right")} aborted`,
  ]);
  expect((await listed(chat.file)).map(({ agentId, status }) => [agentId, status])).toEqual(
    [
      [idOf("look left"), "completed"],
      [idOf("look right"), "aborted"],
    ].sort(),
  );
  // The chat went on with what came of both.
  expect(last(at.model.asked.at(-1) as Asked)).toStartWith("tool ");
  expect((await entriesOf(chat.file)).at(-1).message.content).toMatchObject([
    { text: "all is well" },
  ]);
});

test("a message to a helper is in its next step; the chat's Stop ends it", async () => {
  const at = await place(looking);
  const chat = await at.start(GIVEN);
  await chat.ask("prompt", { text: "go" });
  await until(() => existsSync(join(at.folder, "around-began")));
  await chat.ask("steer_subagent", { subagentId: "Helper-1", message: "/and look up" });
  await Bun.write(join(at.folder, "around"), "");
  await chat.settled();
  expect(at.model.asked[2]?.lines.slice(-2)).toEqual(["tool seen\n", "user /and look up"]);
  await expect(
    chat.ask("steer_subagent", { subagentId: "Helper-1", message: "more" }),
  ).rejects.toThrow("Helper-1 does not work any more.");

  await Bun.$`rm ${join(at.folder, "around")} ${join(at.folder, "around-began")}`;
  await chat.ask("prompt", { text: "go" });
  await until(() => existsSync(join(at.folder, "around-began")));
  await chat.ask("abort", {});
  await chat.settled();
  expect(told(chat.events).helpers.at(-1)).toBe("Helper-2 aborted");
  expect((await listed(chat.file)).at(-1)).toMatchObject({ status: "aborted" });
});

test("a helper's command gets a saved secret's value, which is told nowhere; no other tool of its does", async () => {
  const value = "made-up-value-0001";
  const placeholder = "$$ONE_ABCDEFGH1234$$";
  const steps: Reply[] = [
    call("subagent", { agent: "helper", task: "use it" }),
    call("bash", { command: `cat it.txt; printf %s '${placeholder}' | wc -c` }),
    call("write", { path: "other.txt", content: placeholder }),
    { text: `It is ${placeholder}.` },
    { text: "done" },
  ];
  const at = await place((_, nth) => steps[nth - 1] as Reply);
  await Bun.write(join(at.folder, "it.txt"), `it is ${value}\n`);
  const chat = await at.start({ ...GIVEN, secrets: [{ placeholder, value, name: "ONE" }] });
  await chat.ask("set_subagent_subscription", { level: "progress" });
  await chat.say("go");
  const [, , after, refused] = at.model.asked.map(last);
  expect(after).toBe(`tool it is ${placeholder}\n${value.length}\n`);
  expect(refused).toStartWith("tool Saved secrets are filled in only for commands (bash)");
  expect(existsSync(join(at.folder, "other.txt"))).toBe(false);
  const transcript = await Bun.file(
    join(chat.file.replace(/\.jsonl$/, ""), "Helper-1.jsonl"),
  ).text();
  expect(transcript).toContain(`It is ${placeholder}.`);
  for (const each of [transcript, await Bun.file(chat.file).text(), JSON.stringify(chat.events)])
    expect(each).not.toContain(value);
  expect(JSON.stringify(at.model.asked.map(({ body }) => body))).not.toContain(value);
});
