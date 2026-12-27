import type { AssistantMessage, SessionEntry } from "@omp-app/contracts/chat";
import { describe, expect, test } from "vitest";
import type { ActiveTool } from "../vendor/collab-web/lib/types";
import {
  buildRows,
  entryKey,
  FIRST,
  groupToolRuns,
  type RowSource,
  type TranscriptRow,
  workingInGroup,
} from "./rows";
import { TranscriptRows } from "./transcriptRows";

const T = 1_790_000_000_000;
let made = 0;

function message(value: Record<string, unknown>): SessionEntry {
  made += 1;
  return {
    type: "message",
    id: `e${made}`,
    parentId: null,
    timestamp: new Date(T).toISOString(),
    message: { timestamp: T + made, ...value },
  } as unknown as SessionEntry;
}
const text = (words: string) => ({ type: "text", text: words });
const thinking = (words: string) => ({ type: "thinking", thinking: words });
const call = (id: string) => ({ type: "toolCall", id, name: "bash", arguments: { cmd: id } });
const user = (words: string) => message({ role: "user", content: words });
const reply = (...content: unknown[]) =>
  message({ role: "assistant", content, stopReason: "stop" });
const result = (id: string) =>
  message({ role: "toolResult", toolCallId: id, toolName: "bash", content: [text("done")] });
const stream = (at: number, ...content: unknown[]) =>
  ({ role: "assistant", timestamp: at, content }) as unknown as AssistantMessage;

const idle: RowSource = {
  entries: [],
  stream: null,
  streamDone: false,
  activeTools: new Map(),
  working: false,
  shell: null,
  notices: [],
  hasOlder: false,
};

/** The rows as worked out from scratch, `keys` remembered as the list remembers them. */
const fromScratch = (source: RowSource, grouping: boolean, keys: Map<string, string>) =>
  grouping ? workingInGroup(groupToolRuns(buildRows(source), keys)) : buildRows(source);

/** Numbers from 0 to 1 that come the same in every run. */
function numbers(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2 ** 31;
    return state / 2 ** 31;
  };
}

describe("a transcript's rows as the chat goes on", () => {
  test("are those worked out from scratch, through whatever a chat goes through", () => {
    for (let seed = 1; seed <= 60; seed += 1) {
      const next = numbers(seed);
      const pick = <T>(...some: readonly T[]): T => some[Math.floor(next() * some.length)] as T;
      const rows = new TranscriptRows();
      const keys = new Map<string, string>();
      let source: RowSource = { ...idle, hasOlder: true };
      let grouping = true;
      const entry = (): readonly SessionEntry[] => {
        const id = `c${seed}-${made}`;
        return pick<() => readonly SessionEntry[]>(
          () => [reply(call(id)), result(id)],
          () => [reply(call(id)), result(id)],
          () => [reply(thinking("hm"), call(id), call(`${id}b`)), result(id), result(`${id}b`)],
          () => [reply(text("Checking the queue:"), call(id)), result(id)],
          () => [reply(call(id), text("Half way."), call(`${id}b`))],
          () => [reply(text(" "), call(id)), result(id)],
          () => [reply(text("All done."))],
          () => [user("go on")],
          () => [message({ role: "assistant", content: [], stopReason: "error" })],
          () => [
            message({
              role: "assistant",
              content: [call(id), text("no")],
              stopReason: "aborted",
            }),
          ],
          () => [message({ role: "bashExecution", command: "ls", output: "a" })],
          () => [message({ role: "custom", customType: "async-result", display: true })],
          () => [{ ...user(""), type: "model_change", model: "other" } as unknown as SessionEntry],
        )();
      };
      for (let step = 0; step < 90; step += 1) {
        const { entries } = source;
        source = pick<() => RowSource>(
          () => ({ ...source, entries: [...entries, ...entry()] }),
          () => ({ ...source, entries: [...entries, ...entry()], stream: null }),
          // Many at once, as a window read after a long time away brings them.
          () => ({
            ...source,
            entries: [...entries, ...Array.from({ length: 12 }, entry).flat()],
          }),
          () => ({ ...source, entries: [...entry(), ...entry(), ...entries] }),
          () => ({ ...source, hasOlder: next() < 0.7 }),
          // The newest ones read back from the file, as other objects; or taken back (a send that failed, an Edit).
          () => ({
            ...source,
            entries: [
              ...entries.slice(0, -3),
              ...entries.slice(-3).map((each) => ({ ...each }) as SessionEntry),
            ],
          }),
          () => ({ ...source, entries: entries.slice(0, -Math.ceil(next() * 40)) }),
          () => ({
            ...source,
            working: true,
            streamDone: next() < 0.3,
            stream: stream(
              T + step,
              ...pick(
                [text("Now I")],
                [thinking("so")],
                [call(`s${step}`)],
                [text("Looking:"), call(`s${step}`), thinking("and")],
                [],
              ),
            ),
          }),
          () => ({ ...source, stream: null, working: next() < 0.6 }),
          () => ({
            ...source,
            working: true,
            activeTools: new Map(
              Array.from({ length: Math.floor(next() * 3) }, (_, at) => [
                `t${step}-${at}`,
                { toolCallId: `t${step}-${at}`, toolName: "read", args: {} } as ActiveTool,
              ]),
            ),
          }),
          () => ({
            ...source,
            shell: pick(null, {
              method: "bash",
              input: "ls",
              excludeFromContext: false,
              startedAt: T,
            }),
          }),
          // A command's output, after what the chat held then; one of them dismissed, whenever it came.
          () => {
            const last = source.entries.at(-1);
            const after = pick(null, FIRST, last === undefined ? null : entryKey(last));
            const notice = { id: step, level: "output", text: "Session", after } as const;
            return { ...source, notices: [...source.notices, notice] };
          },
          () => {
            const gone = Math.floor(next() * source.notices.length);
            return { ...source, notices: source.notices.filter((_, at) => at !== gone) };
          },
        )();
        if (next() < 0.03) grouping = !grouping;
        const drawn = rows.update(source, grouping);
        expect(drawn, `seed ${seed}, step ${step}`).toEqual(fromScratch(source, grouping, keys));
        const shared = drawn.filter((row, at) => drawn.findIndex((r) => r.key === row.key) < at);
        expect(shared, `keys twice, seed ${seed}, step ${step}`).toEqual([]);
      }
    }
  });

  /** A long chat of tool runs with a text after each, as an agent's work reads. */
  const long = (runs: number): SessionEntry[] =>
    Array.from({ length: runs }, (_, run) => [
      reply(call(`l${run}a`)),
      result(`l${run}a`),
      reply(call(`l${run}b`)),
      result(`l${run}b`),
      reply(text(`Step ${run} is done.`)),
    ]).flat();
  const same = (was: readonly TranscriptRow[], now: readonly TranscriptRow[]): number =>
    now.filter((row, index) => row === was[index]).length;

  test("a word added to the reply changes its row alone; every other stays the object it was", () => {
    const entries = long(30);
    const rows = new TranscriptRows();
    // The reply's finished parts stay as they are while its last one grows.
    const calls = [call("x1"), call("x2")];
    const writing = (words: string) =>
      rows.update(
        { ...idle, entries, working: true, stream: stream(T, ...calls, text(words)) },
        true,
      );
    const first = writing("Wor");
    const second = writing("Words");
    expect(second).toHaveLength(first.length);
    expect(same(first, second)).toBe(first.length - 1);
    expect(second.at(-1)).toMatchObject({ kind: "stream", message: { content: [text("Words")] } });
  });

  test("a tool's result and the next call change only the run they belong to", () => {
    const entries = [...long(30), reply(call("n1")), result("n1"), reply(call("n2"))];
    const rows = new TranscriptRows();
    const first = rows.update({ ...idle, entries, working: true }, true);
    const second = rows.update(
      { ...idle, entries: [...entries, result("n2"), reply(call("n3"))], working: true },
      true,
    );
    expect(second).toHaveLength(first.length);
    expect(same(first, second)).toBe(first.length - 1);
  });

  test("older messages read in above leave the rows below them the objects they were", () => {
    const entries = long(40);
    const rows = new TranscriptRows();
    const first = rows.update({ ...idle, entries: entries.slice(50), hasOlder: true }, true);
    const second = rows.update({ ...idle, entries, hasOlder: true }, true);
    expect(second.slice(-first.length).every((row, index) => row === first[index])).toBe(true);
  });

  test("a change that draws nothing gives back the list it gave before", () => {
    const entries = long(5);
    const rows = new TranscriptRows();
    const first = rows.update({ ...idle, entries, working: true }, true);
    expect(rows.update({ ...idle, entries, working: true }, true)).toBe(first);
    // A result for a call above: its card reads it from the results, not from the row.
    expect(
      rows.update({ ...idle, entries: [...entries, result("l4b")], working: true }, true),
    ).toBe(first);
  });
});
