import { expect, test } from "bun:test";

import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ThreadId } from "@omp-app/contracts";
import type { ChatEvent } from "@omp-app/contracts/chat-host";
import { removeTree } from "../../modules/A1/fs/remove-tree";
import type { ProcessTimer } from "../../process/omp-process";
import type { KeptMarks } from "./chat-marks";
import {
  SIGN_IN_LOOK_MS,
  SIGN_IN_SETTLE_MS,
  type SignedOutChat,
  SignInResume,
  signInResumeFile,
} from "./sign-in-resume";
import type { ResumeOutcome } from "./usage-resume";

const FIRST = "01a18633-f642-75c0-b0bd-ad38cbbf851a" as ThreadId;
const SECOND = "01a18633-f642-75c0-b0bd-ad38cbbf851b" as ThreadId;
const MINUTE = 60_000;

/** A clock the test moves by hand; it holds the one timer there is. */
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
      await new Promise((resolve) => setImmediate(resolve));
    }
    this.now = end;
  }
}

function setup(
  outcomes: readonly (ResumeOutcome | "fails")[] = ["sent"],
  kept: KeptMarks<SignedOutChat> = { chats: new Map(), paused: new Set() },
) {
  const timer = new FakeTimer();
  const world = {
    signedInAt: null as number | null,
    /** The same for the chats of another harness. */
    echoSignedInAt: null as number | null,
    provider: "anthropic" as string | null,
    saved: 0,
    paused: [] as boolean[],
  };
  const resumed: ThreadId[] = [];
  const resume = new SignInResume({
    now: () => timer.now,
    timer,
    load: async () => kept,
    save: async ({ chats }) => {
      world.saved = chats.size;
    },
    signedInAt: async ({ harness }) =>
      harness === "echo" ? world.echoSignedInAt : world.signedInAt,
    providerOf: async () => world.provider,
    resume: async (threadId, paused) => {
      resumed.push(threadId);
      world.paused.push(paused);
      const outcome = outcomes[Math.min(resumed.length, outcomes.length) - 1] ?? "sent";
      if (outcome === "fails") throw new Error("The chat host ended.");
      return outcome;
    },
  });
  return { timer, world, resumed, resume };
}

const ended = (errorMessage?: string): ChatEvent =>
  ({
    type: "message_end",
    message: {
      role: "assistant",
      provider: "anthropic",
      stopReason: errorMessage === undefined ? "stop" : "error",
      ...(errorMessage === undefined ? {} : { errorMessage }),
    },
  }) as unknown as ChatEvent;
const SIGNED_OUT = ended("No API key for provider: anthropic");

test("chats a missing sign-in stopped go on once somebody signed in, each once", async () => {
  const { timer, world, resumed, resume } = setup();
  resume.onEvent(FIRST, SIGNED_OUT);
  await timer.advance(MINUTE);
  resume.onEvent(SECOND, SIGNED_OUT);
  expect(resume.isWaiting(FIRST)).toBe(true);
  await timer.advance(60 * MINUTE);
  expect(resumed).toEqual([]);
  // The chat it is made in goes on by itself first.
  world.signedInAt = timer.now;
  await timer.advance(SIGN_IN_SETTLE_MS - 1);
  expect(resumed).toEqual([]);
  await timer.advance(SIGN_IN_LOOK_MS + 1);
  expect(resumed).toEqual([FIRST, SECOND]);
  await timer.advance(60 * MINUTE);
  expect(resumed).toHaveLength(2);
  expect(resume.isWaiting(FIRST)).toBe(false);
  expect(world.saved).toBe(0);
  expect(timer.timers.size).toBe(0);
});

test("an answer, another failure, a stop or another provider's model leaves the chat alone", async () => {
  const { timer, world, resumed, resume } = setup();
  const signIn = async (): Promise<void> => {
    world.signedInAt = timer.now + 1;
    await timer.advance(10 * MINUTE);
  };
  resume.onEvent(FIRST, SIGNED_OUT);
  resume.onEvent(FIRST, ended());
  await signIn();
  resume.onEvent(FIRST, SIGNED_OUT);
  resume.onEvent(FIRST, ended("The socket connection was closed unexpectedly"));
  await signIn();
  resume.onEvent(FIRST, SIGNED_OUT);
  resume.cancel(FIRST);
  await signIn();
  resume.onEvent(FIRST, SIGNED_OUT);
  world.provider = "openai-codex";
  await signIn();
  // One account of several, by omp's own words: the others go on.
  world.provider = "anthropic";
  resume.onEvent(
    FIRST,
    ended("Your Anthropic (Claude Pro/Max) account me@example.com was signed out automatically."),
  );
  await signIn();
  expect(resumed).toEqual([]);
});

test("a chat of another harness waits for a sign-in to that one, not to omp", async () => {
  const { timer, world, resumed, resume } = setup();
  resume.onEvent(FIRST, SIGNED_OUT, "echo");
  world.signedInAt = timer.now + 1;
  await timer.advance(10 * MINUTE);
  expect(resumed).toEqual([]);
  world.echoSignedInAt = timer.now;
  await timer.advance(MINUTE);
  expect(resumed).toEqual([FIRST]);
});

test("a sign-in from before the failure is none, and one that fails again waits for the next", async () => {
  const { timer, world, resumed, resume } = setup();
  world.signedInAt = timer.now - MINUTE;
  resume.onEvent(FIRST, SIGNED_OUT);
  await timer.advance(10 * MINUTE);
  expect(resumed).toEqual([]);
  world.signedInAt = timer.now;
  await timer.advance(MINUTE);
  expect(resumed).toEqual([FIRST]);
  resume.onEvent(FIRST, SIGNED_OUT);
  await timer.advance(10 * MINUTE);
  expect(resumed).toHaveLength(1);
  world.signedInAt = timer.now;
  await timer.advance(MINUTE);
  expect(resumed).toHaveLength(2);
});

test("a chat at work, paused or held by an update is looked at again; one that cannot go on, three times", async () => {
  const later = setup(["busy", "paused", "held", "sent"]);
  later.resume.onEvent(FIRST, SIGNED_OUT);
  later.world.signedInAt = later.timer.now + 1;
  await later.timer.advance(10 * MINUTE);
  expect(later.resumed).toHaveLength(4);
  const broken = setup(["fails"]);
  broken.resume.onEvent(FIRST, SIGNED_OUT);
  broken.world.signedInAt = broken.timer.now + 1;
  await broken.timer.advance(10 * MINUTE);
  expect(broken.resumed).toHaveLength(3);
  expect(broken.resume.isWaiting(FIRST)).toBe(false);
});

test("the marks outlive the server, and move with a chat that goes on under another id", async () => {
  const folder = join(tmpdir(), `omp-sign-in-resume-${crypto.randomUUID()}`);
  try {
    const file = signInResumeFile(join(folder, "sign-in-resume.json"));
    expect((await file.load()).chats.size).toBe(0);
    const at = 1_790_000_000_000 - MINUTE;
    const echoes = "echo-chat" as ThreadId;
    await file.save({
      chats: new Map([
        [FIRST, { provider: "anthropic", at }],
        [echoes, { provider: "anthropic", at, harness: "echo" }],
      ]),
      paused: new Set([FIRST]),
    });
    const { timer, world, resumed, resume } = setup(["sent"], await file.load());
    await resume.restore();
    resume.move(FIRST, SECOND);
    world.signedInAt = timer.now;
    // Its omp went with the computer: nothing says which model it is on.
    world.provider = null;
    await timer.advance(MINUTE);
    expect(resumed).toEqual([SECOND]);
    expect(world.paused).toEqual([true]);
    // Another harness's chat waits for a sign-in to that one.
    world.echoSignedInAt = timer.now;
    await timer.advance(MINUTE);
    expect(resumed).toEqual([SECOND, echoes]);
  } finally {
    await removeTree(folder);
  }
});
