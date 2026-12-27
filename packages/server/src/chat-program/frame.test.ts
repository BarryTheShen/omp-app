import { describe, expect, test } from "bun:test";
import { held, servedProgram as program, WHO } from "../test-fixtures/served-program";
import { HostMethodError } from "./method-error";

describe("a chat's program", () => {
  test("says what it answers, and each server that attaches hears it again; the rest is unknown to it", async () => {
    const chat = program(() => ({ get_state: async () => ({}) as never, abort: async () => ({}) }));
    expect(chat.written).toEqual([
      {
        kind: "hello",
        protocol: 1,
        methods: ["abort", "get_state"],
        pid: process.pid,
        ...WHO,
      },
    ]);
    await chat.ask("1", "get_plan_mode");
    await chat.ask("2", "no_such_method");
    await chat.ask("3", "get_state");
    expect(chat.written.slice(1)).toEqual([
      {
        kind: "response",
        id: "1",
        ok: false,
        error: { code: "unknown_method", message: "Unknown method: get_plan_mode" },
      },
      {
        kind: "response",
        id: "2",
        ok: false,
        error: { code: "unknown_method", message: "Unknown method: no_such_method" },
      },
      { kind: "response", id: "3", ok: true, result: {} },
    ]);
    chat.attach();
    expect(chat.written.at(-1)).toEqual(chat.written[0]);
  });

  test("answers one request at a time, in the order they came, but for those outside the order", async () => {
    const long = held();
    const chat = program(
      () => ({
        compact: async () => {
          await long.wait;
          return {} as never;
        },
        get_state: async () => ({}) as never,
        get_jobs: async () => ({ jobs: [] }) as never,
      }),
      ["get_jobs"],
    );
    await chat.ask("1", "compact");
    await chat.ask("2", "get_state");
    await chat.ask("3", "get_jobs", { recentLimit: 5 });
    expect(chat.answers()).toEqual(["3"]);
    long.finish();
    await Bun.sleep(1);
    expect(chat.answers()).toEqual(["3", "1", "2"]);
  });

  test("a refusal carries its code, any other failure its words, and wrong parameters are refused", async () => {
    const chat = program(() => ({
      fork: async () => {
        throw new HostMethodError("session_busy", "It works.");
      },
      set_session_name: async () => {
        throw new Error("Session name cannot be empty");
      },
    }));
    await chat.ask("1", "fork", {});
    await chat.ask("2", "set_session_name", { name: "" });
    await chat.ask("3", "set_session_name", { name: 7 });
    const errors = chat.written.slice(1).map(({ error }) => error as { code: string });
    expect(errors.map(({ code }) => code)).toEqual(["session_busy", "failed", "invalid_params"]);
  });

  test("takes messages in their order; an abort, or another session, leaves behind what had not begun", async () => {
    const first = held();
    const taken: string[] = [];
    const chat = program((frame) => ({
      prompt: async ({ text }, { sequence }) => ({
        resultFollows: await frame.inOrder(async () => {
          if (!frame.isCurrent(sequence)) return false;
          taken.push(text);
          if (text === "one") await first.wait;
          return true;
        }),
      }),
      abort: async () => ({}),
      new_session: async (_params, { sequence }) => {
        frame.sessionChanged(sequence);
        return { cancelled: false };
      },
    }));
    await chat.ask("1", "prompt", { text: "one" });
    await chat.ask("2", "prompt", { text: "two" });
    await chat.ask("3", "abort");
    await chat.ask("4", "prompt", { text: "three" });
    // The abort is answered while the first message is still being taken.
    expect(chat.answers()).toEqual(["3"]);
    first.finish();
    await Bun.sleep(1);
    expect(taken).toEqual(["one", "three"]);
    expect(chat.answers()).toEqual(["3", "1", "2", "4"]);
    await chat.ask("5", "new_session");
    await chat.ask("6", "prompt", { text: "four" });
    expect(taken).toEqual(["one", "three", "four"]);
  });

  test("a message sent again with its id is taken once, and gets the first one's answer", async () => {
    let taken = 0;
    const chat = program(() => ({
      prompt: async () => {
        taken += 1;
        return { resultFollows: true };
      },
    }));
    await chat.ask("1", "prompt", { text: "hi", sendId: "a" });
    await chat.ask("2", "prompt", { text: "hi", sendId: "a" });
    expect(taken).toBe(1);
    expect(chat.written.slice(1)).toEqual(
      ["1", "2"].map((id) => ({ kind: "response", id, ok: true, result: { resultFollows: true } })),
    );
  });

  test("numbers its events, and leaves out one that JSON cannot hold", async () => {
    const chat = program(() => ({}));
    const circle: Record<string, unknown> = { type: "notice" };
    circle.self = circle;
    chat.frame.emit({ type: "turn_start" });
    chat.frame.emit(circle as never);
    chat.frame.emit({ type: "turn_start" });
    expect(chat.written.slice(1).map(({ seq }) => seq)).toEqual([1, 2]);
    expect(chat.log).toHaveLength(1);
  });

  test("once the server's lines end, what it asked fails, it closes, and what still runs is waited for", async () => {
    const order: string[] = [];
    const slow = held();
    const serial = held();
    const chat = program(
      () => ({
        bash: async () => {
          await slow.wait;
          order.push("command");
          return {} as never;
        },
        compact: async () => {
          await serial.wait;
          order.push("compacted");
          return {} as never;
        },
      }),
      ["bash"],
      async (answered) => {
        order.push("closing");
        serial.finish();
        await answered;
        order.push("closed");
        slow.finish();
      },
    );
    const asked = chat.frame.requests.send("ui.confirm", { title: "?", message: "" });
    await chat.ask("1", "bash", { command: "sleep 1" });
    await chat.ask("2", "compact");
    chat.end();
    await expect(asked.answer).rejects.toThrow("The app closed the chat");
    await chat.served;
    expect(order).toEqual(["closing", "compacted", "closed", "command"]);
    expect(chat.answers()).toEqual(["2", "1"]);
  });

  test("a chat that stops from within answers nothing more; one that is handed back finishes its turn first", async () => {
    const stopped = program(() => ({ get_state: async () => ({}) as never }));
    stopped.frame.stop();
    await stopped.ask("1", "get_state");
    await stopped.served;
    expect(stopped.answers()).toEqual([]);
    expect(stopped.frame.isCurrent(1)).toBe(false);

    let works = true;
    const chat = program((frame) => ({ hand_back: async () => frame.handBack(() => !works) }));
    await chat.ask("1", "hand_back");
    expect(chat.written.at(-1)).toEqual({
      kind: "response",
      id: "1",
      ok: true,
      result: { handedBack: true },
    });
    works = false;
    await chat.served;
  });
});

test("a method that answers before it is through is answered once, and what fails after is for the log", async () => {
  const at = program(() => ({
    prompt: async ({ text }, { answer }) => {
      answer({ resultFollows: true });
      if (text === "breaks") throw new Error("late");
      return { resultFollows: false };
    },
  }));
  await at.ask("1", "prompt", { text: "goes on" });
  await at.ask("2", "prompt", { text: "breaks" });
  expect(at.written.filter(({ kind }) => kind === "response")).toEqual(
    ["1", "2"].map((id) => ({ kind: "response", id, ok: true, result: { resultFollows: true } })),
  );
  expect(at.log).toEqual(["chat host: failed after its answer: Error: late"]);
});
