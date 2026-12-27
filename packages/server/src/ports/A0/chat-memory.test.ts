import { describe, expect, test } from "bun:test";
import type { ThreadId } from "@omp-app/contracts";
import type { ProgramMemory } from "../../process/program-memory";
import {
  ChatMemory,
  GROWN_MB,
  LOGGED_EVERY,
  LOOK_EVERY_MS,
  NOT_AGAIN_MS,
  NOT_YET_AGAIN_MS,
  RESTED_MS,
} from "./chat-memory";

const CHAT = "01a2a1c4-375f-71d0-891c-d35bebd73b28" as ThreadId;
const START = 1_790_000_000_000;

/** One open chat, its program as `memory` says, looked at as the test moves the clock. */
function setup(memory: () => ProgramMemory | undefined) {
  let now = START;
  let look: (() => void) | undefined;
  const chat = { threadId: CHAT, pid: 7 as number | undefined, startedAt: START, heardAt: START };
  const restarted: number[] = [];
  const logged: [string, unknown][] = [];
  const keeper = new ChatMemory({
    now: () => now,
    timer: {
      setTimeout: (handler, delayMs) => {
        expect(delayMs).toBe(LOOK_EVERY_MS);
        look = handler;
        return handler;
      },
      clearTimeout: (handle) => {
        if (handle === look) look = undefined;
      },
    },
    chats: () => [chat],
    memoryOf: (pid) => {
      expect(pid).toBe(7);
      return memory();
    },
    restart: () => {
      restarted.push(now);
      chat.startedAt = now;
    },
    logger: {
      path: "",
      info: (event, fields) => logged.push([event, fields]),
      warn: () => undefined,
      error: () => undefined,
      addSecret: () => undefined,
      flush: () => Promise.resolve(),
    },
  });
  /** Looks once a minute until `ms` have passed. */
  const pass = (ms: number): void => {
    for (const end = now + ms; now < end && look !== undefined; ) {
      now += LOOK_EVERY_MS;
      look();
    }
  };
  /** The chat was heard of just now. */
  const works = (): void => {
    chat.heardAt = now;
  };
  return { keeper, chat, pass, works, restarted, logged, now: () => now };
}

const holds = (own: number): ProgramMemory => ({ own, highest: own, limit: 8_192 });

describe("a chat's program that has grown", () => {
  test("is started again once its chat has rested for an hour, and then left for hours", () => {
    const { pass, works, restarted, now } = setup(() => holds(GROWN_MB));
    // At work all day.
    for (let hour = 0; hour < 10; hour += 1) {
      pass(RESTED_MS - LOOK_EVERY_MS);
      works();
    }
    expect(restarted).toEqual([]);
    const rests = now();
    pass(2 * RESTED_MS);
    expect(restarted).toEqual([rests + RESTED_MS]);
    // It needs that much: every few hours is enough.
    pass(NOT_AGAIN_MS - 2 * RESTED_MS);
    expect(restarted).toHaveLength(1);
    pass(2 * RESTED_MS);
    expect(restarted).toHaveLength(2);
  });

  test("is left alone while it holds less", () => {
    const { pass, restarted } = setup(() => holds(GROWN_MB - 1));
    pass(48 * RESTED_MS);
    expect(restarted).toEqual([]);
  });

  test("near its limit is started again without that rest, but not over and over", () => {
    const { pass, works, restarted } = setup(() => holds(5_800));
    pass(NOT_YET_AGAIN_MS - LOOK_EVERY_MS);
    works();
    expect(restarted).toEqual([]);
    pass(LOOK_EVERY_MS);
    works();
    expect(restarted).toHaveLength(1);
    pass(NOT_YET_AGAIN_MS - LOOK_EVERY_MS);
    expect(restarted).toHaveLength(1);
  });

  test("goes by its size alone where nothing limits it", () => {
    const { pass, works, restarted } = setup(() => ({
      own: 20_000,
      highest: 20_000,
      limit: undefined,
    }));
    pass(NOT_AGAIN_MS);
    expect(restarted).toHaveLength(1);
    works();
    pass(NOT_AGAIN_MS / 2);
    expect(restarted).toHaveLength(1);
  });

  test("ended, or on another system, is passed over; closed, nothing is looked at", () => {
    const { keeper, chat, pass, restarted, logged } = setup(() => undefined);
    pass(24 * RESTED_MS);
    chat.pid = undefined;
    pass(RESTED_MS);
    keeper.close();
    pass(RESTED_MS);
    expect(restarted).toEqual([]);
    expect(logged).toEqual([]);
  });

  test("what each program holds is in the log every ten minutes, and why one was started again", () => {
    const { pass, logged } = setup(() => ({ own: 1_600, highest: 2_400, limit: 8_192 }));
    pass(2 * LOGGED_EVERY * LOOK_EVERY_MS);
    expect(logged).toEqual([
      ["chat_memory", { chats: ["01a2a1c4-375f 1600 2400"] }],
      ["chat_memory", { chats: ["01a2a1c4-375f 1600 2400"] }],
    ]);
    pass(NOT_AGAIN_MS);
    expect(logged.find(([event]) => event === "chat_memory.restart")?.[1]).toEqual({
      threadId: CHAT,
      own_mb: 1_600,
      limit_mb: 8_192,
      runs_min: NOT_AGAIN_MS / 60_000,
      rests_min: NOT_AGAIN_MS / 60_000,
    });
  });
});
