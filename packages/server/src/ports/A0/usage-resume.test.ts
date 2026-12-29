import { describe, expect, test } from "bun:test";

import { join } from "node:path";
import type { ThreadId } from "@omp-app/contracts";
import type { ChatEvent } from "@omp-app/contracts/chat-host";
import type { Logger } from "../../logging/logger";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import type { ProcessTimer } from "../../process/omp-process";
import type { KeptMarks } from "./chat-marks";
import {
  type DueRetry,
  RESUME_AFTER_START_MS,
  RESUME_GRACE_MS,
  RESUME_MOST_IN_ROW,
  RESUME_RECHECK_MS,
  type ResumeOutcome,
  UsageResume,
  usageResumeFile,
} from "./usage-resume";

const CHAT = "01a18633-f642-75c0-b0bd-ad38cbbf851a" as ThreadId;
const HOURS = 3_600_000;

/** A clock and timers the test moves by hand. */
class FakeTimer implements ProcessTimer {
  now = 1_790_000_000_000;
  #next = 1;
  readonly timers = new Map<number, { at: number; handler: () => void }>();
  setTimeout(handler: () => void, delayMs: number): unknown {
    const id = this.#next++;
    this.timers.set(id, { at: this.now + delayMs, handler });
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  /** Moves the clock on by `ms`, running each timer that comes due, in order, and what it awaits. */
  async advance(ms: number): Promise<void> {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.timers]
        .filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (due === undefined) break;
      this.timers.delete(due[0]);
      this.now = due[1].at;
      due[1].handler();
      // Not `setTimeout(0)`, which Windows and macOS hold for a millisecond or more on every timer.
      await new Promise((resolve) => setImmediate(resolve));
    }
    this.now = end;
  }
}

const FOLDER = "/work/app";

/**
 * `outcome`: what each retry finds, in turn; the last one again after the list ends. `during`: what happens while the first
 * one is being looked at.
 */
function setup(
  outcome: ResumeOutcome | readonly (ResumeOutcome | "fails")[] = "sent",
  kept: KeptMarks<DueRetry> = { chats: new Map(), paused: new Set() },
  during?: (resume: UsageResume) => void,
) {
  const timer = new FakeTimer();
  const resumed: ThreadId[] = [];
  /** With each retry, whether the reader had paused the chat. */
  const paused: boolean[] = [];
  const saved: KeptMarks<DueRetry>[] = [];
  const logged: string[] = [];
  const outcomes = typeof outcome === "string" ? [outcome] : outcome;
  const log = (event: string) => {
    logged.push(event);
  };
  const resume = new UsageResume({
    now: () => timer.now,
    timer,
    load: async () => kept,
    save: async (marks) => {
      saved.push(marks);
    },
    folderOf: () => FOLDER,
    resume: async (threadId, isPaused) => {
      resumed.push(threadId);
      paused.push(isPaused);
      if (resumed.length === 1) during?.(resume);
      const outcome = outcomes[Math.min(resumed.length, outcomes.length) - 1] ?? "sent";
      if (outcome === "fails") throw new Error("The chat host ended.");
      return outcome;
    },
    logger: { info: log, warn: log } as unknown as Logger,
  });
  return { timer, resume, resumed, paused, saved, logged };
}

/** What is kept of the one chat, due at `at`, with nothing known of its folder. */
const dueAt = (at: number): KeptMarks<DueRetry> => ({
  chats: new Map([[CHAT, { at, folder: null }]]),
  paused: new Set(),
});

const waitStart = (delayMs: number): ChatEvent =>
  ({
    type: "auto_retry_start",
    attempt: 1,
    maxAttempts: 3,
    delayMs,
    errorMessage: "429 rate_limit_error",
  }) as unknown as ChatEvent;
const run = { type: "agent_start" } as unknown as ChatEvent;
const reply = (stopReason: "stop" | "error", errorMessage?: string): ChatEvent =>
  ({
    type: "message_end",
    messageId: "m",
    message: {
      role: "assistant",
      content: [],
      stopReason,
      ...(errorMessage ? { errorMessage } : {}),
    },
  }) as unknown as ChatEvent;

describe("the app's own retry after a usage limit (#2781)", () => {
  test("after omp's long wait, the chat is retried once, a minute past the wait, when omp did not continue it", async () => {
    const { timer, resume, resumed } = setup();
    resume.onEvent(CHAT, waitStart(2.6 * HOURS));
    expect(resume.isWaiting(CHAT)).toBe(true);
    await timer.advance(2.6 * HOURS + RESUME_GRACE_MS - 1);
    expect(resumed).toEqual([]);
    await timer.advance(1);
    expect(resumed).toEqual([CHAT]);
    expect(resume.isWaiting(CHAT)).toBe(false);
    await timer.advance(10 * HOURS);
    expect(resumed).toEqual([CHAT]);
  });

  test("a new run keeps the app's retry, as it can be refused too; the chat answering drops it", async () => {
    const { timer, resume, resumed } = setup();
    resume.onEvent(CHAT, waitStart(2 * HOURS));
    await timer.advance(2 * HOURS);
    // omp's own retry, or a message sent, starts a run: no answer yet.
    resume.onEvent(CHAT, run);
    expect(resume.isWaiting(CHAT)).toBe(true);
    resume.onEvent(CHAT, reply("stop"));
    expect(resume.isWaiting(CHAT)).toBe(false);
    await timer.advance(RESUME_GRACE_MS + HOURS);
    expect(resumed).toEqual([]);
  });

  test("a short wait is kept too: omp can skip its own continue after one", async () => {
    const { timer, resume, resumed } = setup();
    resume.onEvent(CHAT, reply("error", "429 {} retry-after-ms=55000"));
    expect(resume.isWaiting(CHAT)).toBe(true);
    await timer.advance(55_000 + RESUME_GRACE_MS - 1);
    expect(resumed).toEqual([]);
    await timer.advance(1);
    expect(resumed).toEqual([CHAT]);
  });

  test("a job's result refused while a retry is kept (as reported on #2781) keeps it, at the later of the two times", async () => {
    const { timer, resume, resumed } = setup();
    // Refused, the provider's wait 128 s.
    resume.onEvent(CHAT, reply("error", "429 {} retry-after-ms=128000"));
    const kept = timer.now + 128_000 + RESUME_GRACE_MS;
    // 72 s later a background job's result starts a turn, refused too, with a wait of 55 s.
    await timer.advance(72_000);
    resume.onEvent(CHAT, run);
    resume.onEvent(CHAT, reply("error", "429 {} retry-after-ms=55000"));
    expect(resume.due().get(CHAT)?.at).toBe(kept);
    await timer.advance(kept - timer.now - 1);
    expect(resumed).toEqual([]);
    await timer.advance(1);
    expect(resumed).toEqual([CHAT]);
  });

  test("a longer wait moves the retry later; a shorter one after it does not bring it back", async () => {
    const { timer, resume, resumed } = setup();
    resume.onEvent(CHAT, reply("error", "429 {} retry-after-ms=60000"));
    resume.onEvent(CHAT, waitStart(2 * HOURS));
    const at = timer.now + 2 * HOURS + RESUME_GRACE_MS;
    expect(resume.due().get(CHAT)?.at).toBe(at);
    resume.onEvent(CHAT, reply("error", "429 {} retry-after-ms=5000"));
    expect(resume.due().get(CHAT)?.at).toBe(at);
    await timer.advance(2 * HOURS);
    expect(resumed).toEqual([]);
    await timer.advance(RESUME_GRACE_MS);
    expect(resumed).toEqual([CHAT]);
  });

  test("a turn refused with the provider's wait in its error, and no retry of omp's, is retried after that wait", async () => {
    const { timer, resume, resumed } = setup();
    resume.onEvent(CHAT, reply("error", "429 {} retry-after-ms=9385000"));
    await timer.advance(9_385_000 + RESUME_GRACE_MS);
    expect(resumed).toEqual([CHAT]);
  });

  test("Stop drops the app's retry", async () => {
    const { timer, resume, resumed } = setup();
    resume.onEvent(CHAT, waitStart(HOURS));
    resume.cancel(CHAT);
    await timer.advance(2 * HOURS);
    expect(resumed).toEqual([]);
  });

  test("an error that outlives every reset is retried three times in a row at most; a good turn starts the count again", async () => {
    const { timer, resume, resumed } = setup();
    for (let round = 0; round < RESUME_MOST_IN_ROW + 1; round += 1) {
      resume.onEvent(CHAT, waitStart(HOURS));
      await timer.advance(HOURS + RESUME_GRACE_MS);
      resume.onEvent(CHAT, run);
      resume.onEvent(CHAT, reply("error", "429 still refused"));
    }
    expect(resumed).toHaveLength(RESUME_MOST_IN_ROW);
    resume.onEvent(CHAT, reply("stop"));
    resume.onEvent(CHAT, waitStart(HOURS));
    await timer.advance(HOURS + RESUME_GRACE_MS);
    expect(resumed).toHaveLength(RESUME_MOST_IN_ROW + 1);
  });

  test("a chat whose turn is running when its retry comes due is looked at again a minute later, and retried once it is not", async () => {
    const { timer, resume, resumed } = setup(["busy", "busy", "sent"]);
    resume.onEvent(CHAT, reply("error", "429 {} retry-after-ms=3600000"));
    await timer.advance(HOURS + RESUME_GRACE_MS);
    expect(resumed).toEqual([CHAT]);
    expect(resume.isWaiting(CHAT)).toBe(true);
    await timer.advance(RESUME_RECHECK_MS);
    expect(resumed).toEqual([CHAT, CHAT]);
    await timer.advance(RESUME_RECHECK_MS);
    expect(resumed).toEqual([CHAT, CHAT, CHAT]);
    expect(resume.isWaiting(CHAT)).toBe(false);
  });

  test("a chat that got a new id is retried under it", async () => {
    const { timer, resume, resumed, saved } = setup();
    const next = "01a18633-f642-75c0-b0bd-000000000002" as ThreadId;
    resume.onEvent(CHAT, waitStart(HOURS));
    resume.move(CHAT, next);
    expect([resume.isWaiting(CHAT), resume.isWaiting(next)]).toEqual([false, true]);
    await timer.advance(HOURS + RESUME_GRACE_MS);
    expect(resumed).toEqual([next]);
    expect(saved.at(-1)?.chats.size).toBe(0);
  });

  test("one that fails (the chat's omp ended as it was asked) is tried again a minute later, three times at most", async () => {
    const { timer, resume, resumed, saved } = setup(["fails", "sent"]);
    resume.onEvent(CHAT, waitStart(HOURS));
    await timer.advance(HOURS + RESUME_GRACE_MS);
    expect(resumed).toEqual([CHAT]);
    expect(resume.isWaiting(CHAT)).toBe(true);
    // On disk it was due all along: a server that stopped as it tried would have tried again.
    expect(saved.every(({ chats }) => chats.has(CHAT))).toBe(true);
    await timer.advance(RESUME_RECHECK_MS);
    expect(resumed).toEqual([CHAT, CHAT]);
    expect(resume.isWaiting(CHAT)).toBe(false);
    expect(saved.at(-1)?.chats.size).toBe(0);

    const always = setup(["fails"]);
    always.resume.onEvent(CHAT, waitStart(HOURS));
    await always.timer.advance(HOURS + RESUME_GRACE_MS + 10 * RESUME_RECHECK_MS);
    expect(always.resumed).toHaveLength(RESUME_MOST_IN_ROW);
    expect(always.resume.isWaiting(CHAT)).toBe(false);
    expect(always.saved.at(-1)?.chats.size).toBe(0);
  });

  test("one stopped or refused anew while it is looked at keeps to that, whatever the look finds", async () => {
    for (const outcome of ["busy", "sent", "fails"] as const) {
      const stopped = setup([outcome, "sent"], undefined, (resume) => resume.cancel(CHAT));
      stopped.resume.onEvent(CHAT, waitStart(HOURS));
      await stopped.timer.advance(2 * HOURS);
      expect(stopped.resumed).toEqual([CHAT]);
      expect(stopped.resume.isWaiting(CHAT)).toBe(false);
      expect(stopped.saved.at(-1)?.chats.size).toBe(0);
    }
    const refused = setup("sent", undefined, (resume) => resume.onEvent(CHAT, waitStart(HOURS)));
    refused.resume.onEvent(CHAT, waitStart(HOURS));
    await refused.timer.advance(HOURS + RESUME_GRACE_MS);
    expect(refused.resume.isWaiting(CHAT)).toBe(true);
    await refused.timer.advance(HOURS + RESUME_GRACE_MS);
    expect(refused.resumed).toEqual([CHAT, CHAT]);
  });

  test("one held for hours is looked at every minute and logged once; the list hears of no end in between", async () => {
    const { timer, resume, resumed, logged } = setup([...Array(60).fill("held"), "sent"]);
    resume.onEvent(CHAT, waitStart(HOURS));
    const heard: (number | null)[] = [];
    resume.onChange((_threadId, continuesAt, folder) => {
      expect(folder).toBe(FOLDER);
      heard.push(continuesAt);
    });
    await timer.advance(HOURS + RESUME_GRACE_MS + 59 * RESUME_RECHECK_MS);
    expect(resumed).toHaveLength(60);
    expect(heard).not.toContain(null);
    expect(logged).toEqual([
      "usage_resume.scheduled",
      "usage_resume.fired",
      "usage_resume.scheduled",
    ]);
    await timer.advance(RESUME_RECHECK_MS);
    expect(resume.isWaiting(CHAT)).toBe(false);
    expect(heard.at(-1)).toBeNull();
    expect(logged).toHaveLength(4);
  });

  test("a pause of the reader's is kept with the chat's retry, and told with it after a restart; letting it go on ends it", async () => {
    const before = setup();
    before.resume.onEvent(CHAT, waitStart(HOURS));
    before.resume.onPause(CHAT, true);
    await new Promise((resolve) => setImmediate(resolve));
    const kept = before.saved.at(-1);
    expect([...(kept?.paused ?? [])]).toEqual([CHAT]);
    expect(kept?.chats.get(CHAT)?.folder).toBe(FOLDER);

    const after = setup("gone", kept);
    await after.resume.restore();
    await after.timer.advance(2 * HOURS);
    expect(after.paused).toEqual([true]);
    expect(after.resume.isWaiting(CHAT)).toBe(false);

    const goesOn = setup("sent", kept);
    await goesOn.resume.restore();
    goesOn.resume.onPause(CHAT, false);
    await goesOn.timer.advance(2 * HOURS);
    expect(goesOn.paused).toEqual([false]);
  });

  test("looks that found a turn running are no tries; that turn ending well drops the retry", async () => {
    const { timer, resume, resumed } = setup("busy");
    resume.onEvent(CHAT, reply("error", "429 {} retry-after-ms=60000"));
    await timer.advance(60_000 + RESUME_GRACE_MS);
    for (let look = 1; look <= RESUME_MOST_IN_ROW + 1; look += 1) {
      await timer.advance(RESUME_RECHECK_MS);
    }
    expect(resumed).toHaveLength(RESUME_MOST_IN_ROW + 2);
    expect(resume.isWaiting(CHAT)).toBe(true);
    resume.onEvent(CHAT, reply("stop"));
    expect(resume.isWaiting(CHAT)).toBe(false);
    await timer.advance(HOURS);
    expect(resumed).toHaveLength(RESUME_MOST_IN_ROW + 2);
  });

  test("the schedule outlives a restart: one still ahead runs on time, one already due runs shortly after the start", async () => {
    const later = new FakeTimer().now + 2 * HOURS;
    const { timer, resume, resumed } = setup("sent", dueAt(later));
    await resume.restore();
    await timer.advance(2 * HOURS - 1);
    expect(resumed).toEqual([]);
    await timer.advance(1);
    expect(resumed).toEqual([CHAT]);

    const overdue = setup("sent", dueAt(0));
    await overdue.resume.restore();
    await overdue.timer.advance(RESUME_AFTER_START_MS - 1);
    expect(overdue.resumed).toEqual([]);
    await overdue.timer.advance(1);
    expect(overdue.resumed).toEqual([CHAT]);
  });

  test("a chat that only a newer version of the app can run is looked at once and keeps its retry, for a server that can", async () => {
    const at = new FakeTimer().now + HOURS;
    const older = setup("newer", dueAt(at));
    await older.resume.restore();
    await older.timer.advance(48 * HOURS);
    expect(older.resumed).toEqual([CHAT]);
    expect(older.resume.isWaiting(CHAT)).toBe(true);
    // Another chat's retry is written beside it, not over it.
    const other = "01a18633-f642-75c0-b0bd-ad38cbbf8500" as ThreadId;
    older.resume.onEvent(other, waitStart(HOURS));
    await Bun.sleep(0);
    const kept = older.saved.at(-1);
    if (kept === undefined) throw new Error("nothing was written");
    expect(kept.chats.get(CHAT)).toEqual({ at, folder: null });

    // Its clock starts where the first one's did.
    const newer = setup("sent", kept);
    await newer.resume.restore();
    await newer.timer.advance(HOURS);
    expect(newer.resumed).toEqual([CHAT]);
  });

  test("the schedule's file keeps what is due and who is paused and reads back the same, and one from before is read", async () => {
    const folder = join(process.cwd(), ".data", `usage-resume-${crypto.randomUUID()}`);
    try {
      const path = join(folder, "usage-resume.json");
      const file = usageResumeFile(path);
      expect(await file.load()).toEqual({ chats: new Map(), paused: new Set() });
      const marks = {
        chats: new Map([[CHAT, { at: 1_790_000_123_456, folder: FOLDER }]]),
        paused: new Set([CHAT]),
      };
      await file.save(marks);
      expect(await file.load()).toEqual(marks);
      await Bun.write(path, JSON.stringify({ version: 1, chats: { [CHAT]: 1_790_000_123_456 } }));
      expect(await file.load()).toEqual(dueAt(1_790_000_123_456));
    } finally {
      await removeTree(folder);
    }
  });
});
