import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ThreadId, UsageLimitsResult } from "@omp-app/contracts";
import type { ChatEvent } from "@omp-app/contracts/chat-host";
import { removeTree } from "../fs/remove-tree";
import { UsageShares } from "./shares";

const MIN = 60_000;
const START = Date.parse("2026-11-11T08:00:00Z");
const RESET = START + 4 * 60 * MIN;
const FIVE_HOURS = 5 * 60 * MIN;
const A = "chat-a" as ThreadId;
const B = "chat-b" as ThreadId;

let folder: string | null = null;
afterEach(async () => {
  // A save may still be under way, and puts its files into the folder as it goes.
  for (let tries = 0; folder !== null; tries += 1) {
    try {
      await removeTree(folder);
      folder = null;
    } catch (error) {
      if (tries === 100) throw error;
      await Bun.sleep(10);
    }
  }
});

/** One read: anthropic's 5-hour window at `used` percent, resetting at `resetsAt`; with `accounts`, theirs together. */
const read = (
  used: number,
  resetsAt = RESET,
  accounts?: { readonly count: number; readonly usedAccounts: number },
): UsageLimitsResult => ({
  state: "ready",
  fetchedAt: new Date(START).toISOString(),
  providers: [
    {
      providerId: "anthropic",
      windows: [
        {
          label: "5 Hour",
          usedPercent: used,
          resetsAt: new Date(resetsAt).toISOString(),
          accounts: accounts?.count ?? 1,
          durationMs: FIVE_HOURS,
          ...(accounts === undefined ? {} : { usedAccounts: accounts.usedAccounts }),
        },
      ],
    },
  ],
});

/** A reply of `provider`'s model that cost `cost` dollars for `tokens` tokens. */
const reply = (cost: number, tokens = 1_000, provider = "anthropic"): ChatEvent =>
  ({
    type: "message_end",
    messageId: "m",
    message: {
      role: "assistant",
      content: [],
      api: "anthropic-messages",
      provider,
      model: "claude",
      stopReason: "stop",
      timestamp: START,
      usage: {
        input: tokens,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: tokens,
        cost: { input: cost, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
      },
    },
  }) as unknown as ChatEvent;

async function open(clock: { at: number }): Promise<UsageShares> {
  folder ??= await mkdtemp(join(tmpdir(), "omp-app-shares-"));
  return UsageShares.open(join(folder, "usage-shares.json"), { now: () => clock.at });
}

const parts = (shares: UsageShares) =>
  Object.fromEntries(
    (shares.snapshot().providers[0]?.chats ?? []).map((chat) => [chat.threadId, chat.share]),
  );

describe("each chat's part of its provider's 5-hour window (#14)", () => {
  test("a reading's growth goes to the chats by what each spent; the use before the first reading is outside", async () => {
    const clock = { at: START };
    const shares = await open(clock);
    shares.onReading(read(10));
    shares.onEvent(A, reply(3));
    shares.onEvent(B, reply(1));
    clock.at += 5 * MIN;
    shares.onReading(read(30));
    expect(parts(shares)).toEqual({ [A]: 15, [B]: 5 });
    expect(shares.snapshot().providers[0]).toMatchObject({ used: 30, outside: 10, since: START });
    expect(shares.shareOf(A, "anthropic")).toBe(15);
    expect(shares.shareOf(B)).toBe(5);
  });

  test("a chat that got a new id takes its parts and what it spent since the last reading along", async () => {
    const clock = { at: START };
    const shares = await open(clock);
    const next = "chat-a-moved" as ThreadId;
    shares.onReading(read(10));
    shares.onEvent(A, reply(3));
    clock.at += 5 * MIN;
    shares.onReading(read(20));
    shares.onEvent(A, reply(1));
    shares.move(A, next);
    shares.onEvent(next, reply(1));
    clock.at += 5 * MIN;
    shares.onReading(read(30));
    expect(parts(shares)).toEqual({ [next]: 20 });
  });

  test("growth while no chat spent is outside the app; spend on another provider counts there only", async () => {
    const clock = { at: START };
    const shares = await open(clock);
    shares.onReading(read(10));
    shares.onEvent(A, reply(2, 1_000, "openai-codex"));
    clock.at += 5 * MIN;
    shares.onReading(read(18));
    expect(parts(shares)).toEqual({});
    expect(shares.snapshot().providers[0]).toMatchObject({ used: 18, outside: 18 });
  });

  test("what a chat of another harness spends waits for a reading of its own accounts", async () => {
    const clock = { at: START };
    const shares = await open(clock);
    const its = (used: number): UsageLimitsResult => {
      const reading = read(used);
      if (reading.state !== "ready") throw new Error("no reading");
      return {
        ...reading,
        providers: reading.providers.map((each) => ({ ...each, providerId: "other/anthropic" })),
      };
    };
    const [ofOmp, ofOther] = [
      (meter: string) => !meter.startsWith("other/"),
      (meter: string) => meter.startsWith("other/"),
    ];
    shares.onReading(read(10), ofOmp);
    shares.onReading(its(40), ofOther);
    shares.onEvent(A, reply(2));
    shares.onEvent(B, reply(2), (provider) => `other/${provider}`);
    clock.at += 5 * MIN;
    shares.onReading(read(20), ofOmp);
    shares.onReading(its(70), ofOther);
    expect([shares.shareOf(A, "anthropic"), shares.shareOf(B, "anthropic")]).toEqual([10, null]);
    expect(shares.shareOf(B, "other/anthropic")).toBe(30);
  });

  test("a chat's subagents' replies count as the chat's own, on their own provider", async () => {
    const clock = { at: START };
    const shares = await open(clock);
    shares.onReading(read(10));
    shares.onEvent(A, reply(1));
    shares.onEvent(B, { type: "subagent_spend", provider: "anthropic", cost: 3, tokens: 9_000 });
    shares.onEvent(B, { type: "subagent_spend", provider: "openai-codex", cost: 5, tokens: 9_000 });
    clock.at += 5 * MIN;
    shares.onReading(read(18));
    expect(parts(shares)).toEqual({ [A]: 2, [B]: 6 });
  });

  test("a window whose reset has passed or moved, or whose percent falls far, starts over", async () => {
    const clock = { at: START };
    const shares = await open(clock);
    shares.onReading(read(40));
    shares.onEvent(A, reply(1));
    clock.at += 5 * MIN;
    shares.onReading(read(60));
    expect(parts(shares)).toEqual({ [A]: 20 });
    // The reset passed: the new window's use is the chats' that spent since.
    clock.at = RESET + MIN;
    shares.onEvent(B, reply(1));
    shares.onReading(read(4, RESET + FIVE_HOURS));
    expect(parts(shares)).toEqual({ [B]: 4 });
    expect(shares.snapshot().providers[0]).toMatchObject({ outside: 0, since: RESET });
    clock.at += 5 * MIN;
    shares.onEvent(B, reply(1));
    shares.onReading(read(30, RESET + FIVE_HOURS));
    expect(parts(shares)).toEqual({ [B]: 30 });
    // The percent fell far without a reset said (another account's window): it starts over too, and the use the new
    // window already has came before this count, as on a first reading: outside, not the last few minutes' spenders'.
    clock.at += 5 * MIN;
    shares.onEvent(A, reply(1));
    shares.onReading(read(12, RESET + FIVE_HOURS));
    expect(parts(shares)).toEqual({});
    expect(shares.snapshot().providers[0]).toMatchObject({ used: 12, outside: 12 });
    // A reset time hours later without its reset having passed (the account changed): a new window, its use outside.
    clock.at += 5 * MIN;
    shares.onEvent(B, reply(1));
    shares.onReading(read(40, RESET + 2 * FIVE_HOURS));
    expect(parts(shares)).toEqual({});
    expect(shares.snapshot().providers[0]).toMatchObject({ used: 40, outside: 40 });
    // The spend meanwhile waited, and goes with the next rise.
    clock.at += 5 * MIN;
    shares.onReading(read(44, RESET + 2 * FIVE_HOURS));
    expect(parts(shares)).toEqual({ [A]: 2, [B]: 2 });
  });

  test("a reading that wobbles down a point keeps the window: no part is lost and no rise counted twice", async () => {
    const clock = { at: START };
    const shares = await open(clock);
    shares.onReading(read(40));
    shares.onEvent(A, reply(1));
    clock.at += 5 * MIN;
    shares.onReading(read(44));
    // Anthropic's readings on 2026-11-15: 44, then 43 with the same reset, then 46.
    clock.at += 2 * MIN;
    shares.onEvent(B, reply(1));
    shares.onReading(read(43));
    expect(parts(shares)).toEqual({ [A]: 4 });
    expect(shares.snapshot().providers[0]).toMatchObject({ used: 44, outside: 40, since: START });
    clock.at += 5 * MIN;
    shares.onReading(read(46));
    expect(parts(shares)).toEqual({ [A]: 4, [B]: 2 });
  });

  test("what is spent while the reading does not rise waits for the next rise", async () => {
    const clock = { at: START };
    const shares = await open(clock);
    shares.onReading(read(10));
    shares.onEvent(A, reply(3));
    clock.at += 5 * MIN;
    shares.onReading(read(10));
    expect(parts(shares)).toEqual({});
    shares.onEvent(B, reply(1));
    clock.at += 5 * MIN;
    shares.onReading(read(14));
    expect(parts(shares)).toEqual({ [A]: 3, [B]: 1 });
    expect(shares.snapshot().providers[0]?.outside).toBe(10);
  });

  test("two accounts count together: their shares added up, over how many there are", async () => {
    const clock = { at: START };
    const shares = await open(clock);
    shares.onReading(read(95, RESET, { count: 2, usedAccounts: 0.6 }));
    shares.onEvent(A, reply(1));
    clock.at += 5 * MIN;
    shares.onReading(read(95, RESET, { count: 2, usedAccounts: 1 }));
    expect(parts(shares)).toEqual({ [A]: 20 });
    expect(shares.snapshot().providers[0]?.used).toBe(50);
  });

  test("replies with no price weigh by their tokens", async () => {
    const clock = { at: START };
    const shares = await open(clock);
    shares.onReading(read(0));
    shares.onEvent(A, reply(0, 3_000));
    shares.onEvent(B, reply(0, 1_000));
    clock.at += 5 * MIN;
    shares.onReading(read(8));
    expect(parts(shares)).toEqual({ [A]: 6, [B]: 2 });
  });

  test("the parts, and spend not yet read, are kept across a restart", async () => {
    const clock = { at: START };
    const shares = await open(clock);
    shares.onReading(read(10));
    shares.onEvent(A, reply(1));
    clock.at += 5 * MIN;
    shares.onReading(read(20));
    shares.onEvent(B, reply(1));
    await shares.saved();
    const again = await open(clock);
    expect(again.snapshot()).toEqual(shares.snapshot());
    clock.at += 5 * MIN;
    again.onReading(read(26));
    expect(parts(again)).toEqual({ [A]: 10, [B]: 6 });
  });
});
