import { describe, expect, test } from "bun:test";
import { ProviderHolds } from "./provider-holds";

/** omp's model lookup, as `ctx.models.resolve` answers it: a selector or a role, to its model's provider. */
const PROVIDERS: Record<string, string> = {
  "anthropic/claude-haiku-5-5": "anthropic",
  "openai-codex/gpt-6": "openai-codex",
  "@task": "anthropic",
};
const providerOf = (spec: string): string | undefined => PROVIDERS[spec];
const ANTHROPIC_HELD =
  "The usage pause holds anthropic for this chat (its 5-hour window is at this chat's limit) until Fri, 17:40 CST.";
const NOT_STARTED = `${ANTHROPIC_HELD} The subagent was not started.`;
const SUB = { kind: "sub", id: "0-Explore", name: "explore" } as const;

/** A clock the test moves: timers run when `advance` passes them. */
function fakeClock() {
  let now = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  let next = 0;
  return {
    clock: {
      now: () => now,
      setTimeout: (run: () => void, ms: number) => {
        timers.set(++next, { at: now + ms, run });
        return next;
      },
      clearTimeout: (handle: unknown) => {
        timers.delete(handle as number);
      },
    },
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(id);
          timer.run();
        }
      }
    },
  };
}

/** Whether a promise has settled, after the microtasks before it ran. */
async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
  return done;
}

describe("provider holds: new subagents (#108)", () => {
  test("a subagent whose first model is on a held provider is refused with the hold's sentence", () => {
    const holds = new ProviderHolds();
    holds.set([{ providerId: "anthropic", reason: ANTHROPIC_HELD }]);
    expect(holds.refusal(["anthropic/claude-haiku-5-5"], providerOf)).toEqual({
      block: true,
      reason: NOT_STARTED,
    });
    // A role resolves to its model's provider the same way.
    expect(holds.refusal(["@task"], providerOf)).toEqual({ block: true, reason: NOT_STARTED });
  });

  test("another provider's model, the chat's own (no pattern) and an unknown model start", () => {
    const holds = new ProviderHolds();
    holds.set([{ providerId: "anthropic", reason: ANTHROPIC_HELD }]);
    expect(holds.refusal(["openai-codex/gpt-6"], providerOf)).toBeUndefined();
    // Only the model omp tries first counts: a held provider later in the list does not refuse.
    expect(
      holds.refusal(["openai-codex/gpt-6", "anthropic/claude-haiku-5-5"], providerOf),
    ).toBeUndefined();
    expect(holds.refusal([], providerOf)).toBeUndefined();
    expect(holds.refusal(["somewhere/unknown"], providerOf)).toBeUndefined();
  });

  test("a new set replaces the last: an empty one lets every subagent start", () => {
    const holds = new ProviderHolds();
    holds.set([{ providerId: "anthropic", reason: ANTHROPIC_HELD }]);
    holds.set([{ providerId: "openai-codex", reason: "OpenAI is held." }]);
    expect(holds.refusal(["anthropic/claude-haiku-5-5"], providerOf)).toBeUndefined();
    expect(holds.refusal(["openai-codex/gpt-6"], providerOf)).toEqual({
      block: true,
      reason: "OpenAI is held. The subagent was not started.",
    });
    holds.set([]);
    expect(holds.refusal(["openai-codex/gpt-6"], providerOf)).toBeUndefined();
  });
});

describe("provider holds: running subagents (#108)", () => {
  test("a subagent on a held provider waits at its tool call until the hold ends; the main agent is told once", async () => {
    const { clock } = fakeClock();
    const holds = new ProviderHolds(clock, 1_000);
    const told: [string, string][] = [];
    holds.attach((subagent, reason) => told.push([subagent, reason]));
    holds.set([{ providerId: "anthropic", reason: ANTHROPIC_HELD }]);

    const call = holds.hold(SUB, () => "anthropic");
    expect(await settled(call)).toBe(false);
    expect(told).toEqual([["0-Explore", ANTHROPIC_HELD]]);
    // Another provider's hold changing wakes it, but it is still held, and is not reported again.
    holds.set([
      { providerId: "anthropic", reason: ANTHROPIC_HELD },
      { providerId: "openai-codex", reason: "OpenAI is held." },
    ]);
    expect(await settled(call)).toBe(false);
    expect(told).toHaveLength(1);
    holds.set([]);
    expect(await call).toBeUndefined();
  });

  test("the main agent, an advisor and a subagent on another provider are never held here", async () => {
    const holds = new ProviderHolds(fakeClock().clock, 1_000);
    holds.set([{ providerId: "anthropic", reason: ANTHROPIC_HELD }]);
    expect(await holds.hold({ kind: "main", id: "Main", name: "main" }, () => "anthropic")).toBe(
      undefined,
    );
    expect(
      await holds.hold({ kind: "sub", id: "advisor", name: "advisor" }, () => "anthropic"),
    ).toBe(undefined);
    expect(await holds.hold(SUB, () => "openai-codex")).toBeUndefined();
    expect(await holds.hold(SUB, () => undefined)).toBeUndefined();
  });

  test("a hold that outlasts the wait blocks the call and tells the subagent to stop and report", async () => {
    const { clock, advance } = fakeClock();
    const holds = new ProviderHolds(clock, 6 * 3_600_000);
    holds.set([{ providerId: "anthropic", reason: ANTHROPIC_HELD }]);
    const call = holds.hold(SUB, () => "anthropic");
    advance(6 * 3_600_000 - 1);
    expect(await settled(call)).toBe(false);
    advance(1);
    expect(await call).toEqual({
      block: true,
      reason: `${ANTHROPIC_HELD} This subagent has waited 6 hours for it; stop here and report what you have done so far.`,
    });
  });
});
