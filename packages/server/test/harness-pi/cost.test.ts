/**
 * What a chat costs beside what is said in it: how long the provider keeps what it has read of it, with how much in it the
 * chat is summed up, and a persistent agent that is summed up in a quiet hour.
 */
import { afterEach, expect } from "bun:test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { isSummary, type Reply } from "./model";
import { asksTheSame, endAll, entriesOf, type Given, HOME, place, test, until } from "./rig";

afterEach(async () => {
  await endAll();
  for (const folder of [".pi", ".omp"])
    await rm(join(HOME, folder), { recursive: true, force: true });
});

test("a provider is to keep a chat for an hour on a plan, not for a key; and the chat's name not at all", async () => {
  /** What its first request says of keeping it, and the one for its name. */
  const kept = async (signIn: object) => {
    await Bun.write(join(HOME, ".pi/agent/auth.json"), JSON.stringify({ anthropic: signIn }));
    const at = await place(() => ({ status: 400, text: "no" }));
    const chat = await at.start({ also: ["anthropic"] });
    const { models } = await chat.ask("get_model_menu", {});
    await chat.ask("set_model", models[0] as (typeof models)[number]);
    await chat.say("hello");
    await chat.end();
    return JSON.stringify(at.model.asked[0]?.body).match(/"cache_control":\{[^}]*\}/g);
  };
  const later = Date.now() + 3_600_000;
  const plan = await kept({
    type: "oauth",
    access: "sk-ant-oat01-x",
    refresh: "r",
    expires: later,
  });
  expect(new Set(plan)).toEqual(new Set(['"cache_control":{"type":"ephemeral","ttl":"1h"}']));
  const key = await kept({ type: "api_key", key: "k" });
  expect(new Set(key)).toEqual(new Set(['"cache_control":{"type":"ephemeral"}']));
});

const settings = { compaction: { keepRecentTokens: 1 } };

test("a chat is summed up with as much in it as the person set for its model, or not by itself at all", async () => {
  /** How often it was summed up as it went on, after an answer to a request of so many tokens. */
  const summedUp = async (set: string, tokens: number): Promise<number> => {
    await Bun.write(join(HOME, ".omp/agent/config.yml"), set);
    const at = await place(({ lines }) =>
      isSummary(lines) ? { text: "in short" } : { text: "ok", tokens },
    );
    const chat = await at.start({ settings, window: 200_000 });
    await chat.say("the first");
    await chat.say("the second");
    const { autoCompactionEnabled } = await chat.ask("get_state", {});
    expect(autoCompactionEnabled).toBe(!set.includes("enabled: false"));
    await chat.end();
    return at.model.asked.filter(({ lines }) => isSummary(lines)).length;
  };
  // As omp does it where nothing is set: with 85 % of the window full.
  expect(await summedUp("", 169_000)).toBe(0);
  expect(await summedUp("", 171_000)).toBeGreaterThan(0);
  const own = 'compaction:\n  modelThresholds:\n    "fake/*": 90%\n    fake/m: f5000\n';
  expect(await summedUp(own, 4_000)).toBe(0);
  expect(await summedUp(own, 6_000)).toBeGreaterThan(0);
  expect(await summedUp("compaction:\n  enabled: false\n", 199_000)).toBe(0);
}, 60_000);

const QUIET = { above: 1, quietMs: 300 };
const LAST = "last-messages";

test("a persistent agent is summed up in a quiet hour, once, with its last messages left word for word", async () => {
  const at = await place(({ lines }) => ({
    text: isSummary(lines) ? "in short" : "ok",
    tokens: 50,
  }));
  const given: Given = { settings };
  const chat = await at.start(given);
  await chat.say("mend the sync");
  await chat.say("and the list");
  await chat.ask("summarise_when_quiet", { above: 1_000, quietMs: 100 });
  await Bun.sleep(400);
  expect(at.model.asked.length).toBe(2);

  const from = chat.events.length;
  await chat.ask("summarise_when_quiet", QUIET);
  await until(() => chat.events.some(({ type }) => type === "auto_compaction_end"));
  await Bun.sleep(1_000);
  const told = chat.events.slice(from);
  expect(told.map(({ type }) => type)).toEqual(["auto_compaction_start", "auto_compaction_end"]);
  expect(told[0]).toMatchObject({ reason: "idle" });
  expect(told[1]).toMatchObject({ aborted: false, result: { summary: expect.any(String) } });
  expect(at.model.asked.slice(2).every(({ lines }) => isSummary(lines))).toBeTrue();
  const [summary, last, ...more] = (await entriesOf(chat.file)).slice(-2);
  expect(more).toEqual([]);
  expect(summary).toMatchObject({ type: "compaction" });
  expect(last).toMatchObject({ type: "custom_message", customType: LAST, display: false });
  expect(last.content).toContain("The user, ");
  expect(last.content).toContain("  mend the sync");
  expect(last.content).toContain("  and the list");

  // The next message goes to the model with both, from the chat's file as well.
  await chat.ask("summarise_when_quiet", { above: null });
  const lines = await asksTheSame(at, chat, given, "go on");
  expect(lines.some((line) => line.includes("in short"))).toBeTrue();
  expect(lines.some((line) => line.includes("  mend the sync"))).toBeTrue();
  expect(lines.at(-1)).toBe("user go on");
});

test("a summary the person asked for ends with Stop, and is not said to have failed", async () => {
  const slow: Reply = { text: "in short", after: 5_000 };
  const at = await place(({ lines }) => (isSummary(lines) ? slow : { text: "ok", tokens: 50 }));
  const chat = await at.start({ settings });
  await chat.say("one");
  await chat.say("two");
  await chat.ask("prompt", { text: "/compact" });
  await until(() => chat.events.some(({ type }) => type === "auto_compaction_start"));
  const from = performance.now();
  await chat.ask("abort", {});
  await until(() => chat.events.some(({ type }) => type === "auto_compaction_end"));
  expect(performance.now() - from).toBeLessThan(2_000);
  await chat.say("three");
  expect(at.model.asked.at(-1)?.lines.at(-1)).toBe("user three");
  expect(chat.events.filter(({ type }) => type === "notice")).toEqual([]);
});

test("a message that comes meanwhile ends the summary and is answered; a chat that is paused is let be", async () => {
  const slow: Reply = { text: "in short", after: 5_000 };
  const at = await place(({ lines }) => (isSummary(lines) ? slow : { text: "ok", tokens: 50 }));
  const chat = await at.start({ settings });
  await chat.say("one");
  await chat.say("two");
  await chat.ask("pause", {});
  await chat.ask("summarise_when_quiet", QUIET);
  await Bun.sleep(1_000);
  expect(at.model.asked.length).toBe(2);
  await chat.ask("resume", {});
  await until(() => chat.events.some(({ type }) => type === "auto_compaction_start"));
  const from = performance.now();
  await chat.say("three");
  expect(performance.now() - from).toBeLessThan(2_000);
  expect(at.model.asked.at(-1)?.lines).toEqual([
    "system",
    "user one",
    "assistant ok",
    "user two",
    "assistant ok",
    "user three",
  ]);
  expect(chat.events.find(({ type }) => type === "auto_compaction_end")).toMatchObject({
    aborted: true,
  });
  const entries = await entriesOf(chat.file);
  expect(entries.some(({ type, customType }) => type === "compaction" || customType === LAST)).toBe(
    false,
  );
});
