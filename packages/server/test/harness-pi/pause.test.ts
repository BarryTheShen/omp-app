/** A paused chat, wherever the pause finds it, and a chat at rest: nothing is sent, and no tool begins. */
import { afterEach, expect } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { isSummary, type Reply } from "./model";
import { asksTheSame, endAll, HOME, place, test, until } from "./rig";

afterEach(endAll);

const bash = (command: string, more: Partial<Reply> = {}): Reply => ({
  calls: [{ name: "bash", args: { command } }],
  ...more,
});
/** Long enough for whatever would come. */
const QUIET_MS = 700;

test("paused as a reply is written: its tool does not begin before the chat goes on", async () => {
  const at = await place(({ lines }) =>
    lines.at(-1) === "user go"
      ? bash("touch made", { text: "one two three four five", each: 60 })
      : { text: "done" },
  );
  const chat = await at.start();
  await chat.ask("prompt", { text: "go" });
  await until(() => chat.events.some(({ type }) => type === "message_update"));
  await chat.ask("pause", {});
  await until(() => chat.events.filter(({ type }) => type === "message_end").length === 2);
  await Bun.sleep(QUIET_MS);
  expect(existsSync(join(at.folder, "made"))).toBeFalse();
  expect(at.model.asked.length).toBe(1);
  await chat.ask("resume", {});
  await chat.settled();
  expect(existsSync(join(at.folder, "made"))).toBeTrue();
  expect(at.model.asked.length).toBe(2);
});

test("paused during a tool with the context over its limit: no summary, no request; stopped there, nothing after", async () => {
  const at = await place(({ lines }) => {
    if (isSummary(lines)) return { text: "in short" };
    return lines.at(-1)?.startsWith("user go")
      ? bash("sleep 0.4", { tokens: 95_000 })
      : { text: "done" };
  });
  const settings = { compaction: { keepRecentTokens: 1 } };
  const chat = await at.start({ settings });
  await chat.say("hello");
  const paused = async () => {
    await chat.ask("prompt", { text: "go" });
    await chat.inTool();
    await chat.ask("pause", {});
    const { length } = at.model.asked;
    await Bun.sleep(400 + QUIET_MS);
    expect(at.model.asked.length).toBe(length);
    return length;
  };
  const before = await paused();
  await chat.ask("resume", {});
  await chat.settled();
  const after = at.model.asked.slice(before).map(({ lines }) => isSummary(lines));
  expect(after.at(0)).toBeTrue();
  expect(after.at(-1)).toBeFalse();
  expect(at.model.asked.at(-1)?.lines.join("\n")).toContain("in short");

  const length = await paused();
  await chat.ask("abort", {});
  await chat.ask("resume", {});
  await Bun.sleep(QUIET_MS);
  expect(at.model.asked.length).toBe(length);
  expect(await chat.ask("get_state", {})).toMatchObject({ isSettled: true });
  await asksTheSame(at, chat, { settings }, "and on");
}, 15_000);

test("paused between a summary's two requests, and while one that failed waits for its next try", async () => {
  let refuse = 0;
  const at = await place(async ({ lines }) => {
    if (!isSummary(lines)) return { text: `re: ${lines.at(-1)}` };
    if (refuse-- > 0) return { status: 503, text: "overloaded" };
    return { text: "in short", after: 300 };
  });
  const settings = { compaction: { keepRecentTokens: 1 }, retry: { baseDelayMs: 400 } };
  const chat = await at.start({ settings });
  await chat.say("one");
  await chat.say("two");
  const hold = async (summaries: number) => {
    const from = at.model.asked.length;
    const done = chat.ask("compact", {});
    await until(() => at.model.asked.length === from + 1);
    await chat.ask("pause", {});
    await Bun.sleep(400 + QUIET_MS);
    expect(at.model.asked.length).toBe(from + 1);
    expect(await chat.ask("get_state", {})).toMatchObject({ isCompacting: true });
    await chat.ask("resume", {});
    await done;
    expect(at.model.asked.length).toBe(from + summaries);
  };
  // What was before the turn, and the turn itself.
  await hold(2);
  await chat.say("three");
  await chat.say("four");
  refuse = 1;
  await hold(3);
  await chat.say("five");
  expect(at.model.asked.at(-1)?.lines.at(-1)).toBe("user five");
});

test("a pause that outlasts the sign-in's token: the next request has a new one", async () => {
  /** pi renews a token five minutes before its end. */
  const EARLY_MS = 5 * 60_000;
  let given = 1;
  const provider = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () =>
      Response.json({ access: `token-${++given}`, refresh: "r", expires: Date.now() + 3_600_000 }),
  });
  const at = await place(({ lines, token }) => {
    if (token !== `token-${given}`) return { status: 401, text: "token expired" };
    return lines.at(-1) === "user go" ? bash("sleep 0.3") : { text: "done" };
  });
  const file = join(HOME, ".pi/agent/auth.json");
  await mkdir(join(HOME, ".pi/agent"), { recursive: true });
  const expires = Date.now() + EARLY_MS + 3_000;
  await Bun.write(
    file,
    JSON.stringify({ fake: { type: "oauth", access: "token-1", refresh: "r", expires } }),
  );
  const chat = await at.start({ signIn: `http://127.0.0.1:${provider.port}` });
  await chat.ask("prompt", { text: "go" });
  await chat.inTool();
  await chat.ask("pause", {});
  await Bun.sleep(3_200);
  expect(at.model.asked.map(({ token }) => token)).toEqual(["token-1"]);
  expect(given).toBe(1);
  await chat.ask("resume", {});
  await chat.settled();
  expect(at.model.asked.map(({ token }) => token)).toEqual(["token-1", "token-2"]);
  expect(JSON.parse(await readFile(file, "utf8")).fake.access).toBe("token-2");
  await provider.stop(true);
  await rm(file);
}, 15_000);

test("at rest and paused, nothing is sent for 35 minutes; pi told nothing sends the last request again", async () => {
  const at = await place(({ lines }) =>
    lines.at(-1) === "user go"
      ? bash("true", { tokens: 60_000 })
      : { text: "done", tokens: 60_000 },
  );
  const minutes = 35;
  const faster = 600;
  const wait = () => Bun.sleep((minutes * 60_000) / faster);
  const chat = await at.start({ faster });
  await chat.say("hello");
  await wait();
  expect(at.model.asked.length).toBe(1);
  await chat.ask("prompt", { text: "go" });
  await chat.ask("pause", {});
  await Bun.sleep(300);
  const { length } = at.model.asked;
  await wait();
  expect(at.model.asked.length).toBe(length);

  // That it would be seen.
  const warm = await at.start({ faster, settings: { cacheWarming: "idle" } });
  await warm.say("hello");
  await wait();
  expect(at.model.asked.length - length - 1).toBeGreaterThanOrEqual(5);
}, 30_000);

test("a summary that waits in a paused chat ends with a stop", async () => {
  const at = await place(({ lines }) => ({ text: `re: ${lines.at(-1)}` }));
  const chat = await at.start({ settings: { compaction: { keepRecentTokens: 4 } } });
  await chat.say("one");
  await chat.say("two");
  await chat.ask("pause", {});
  const done = chat.ask("compact", {}).catch((error: Error) => error.message);
  await Bun.sleep(200);
  await chat.ask("abort", {});
  expect(await done).toContain("cancelled");
  await chat.ask("resume", {});
  await chat.say("three");
  expect(at.model.asked.some(({ lines }) => isSummary(lines))).toBeFalse();
});
