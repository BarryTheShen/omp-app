import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { UsageLimitsResult } from "@omp-app/contracts";
import {
  type FakeProgram,
  runsFileOf,
  writeFakeProgram,
} from "../../../test-fixtures/fake-program";
import { removeTree } from "../fs/remove-tree";
import { UsageLimitStoreService } from "./usage-limits";

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => removeTree(directory)));
});

/** A stand-in for omp, doing `does` in place of `omp usage`; the command that starts it. */
async function fakeOmp(does: FakeProgram): Promise<string[]> {
  const directory = await mkdtemp(join(tmpdir(), "omp-app-usage-limits-"));
  directories.push(directory);
  return writeFakeProgram(directory, "omp", does);
}

const PATH = process.env.PATH ?? "/usr/bin:/bin";

// The shape omp 18.18.5 prints for `omp usage --json` (pi-coding-agent src/cli/usage-cli.ts, payload near :1715):
// reports with their limits, each account's email, and fields the app never passes on.
const usageJson = JSON.stringify({
  generatedAt: 1_000,
  reports: [
    {
      provider: "anthropic",
      fetchedAt: 1_000,
      metadata: { email: "pat@example.com", accountId: "acct-1", orgName: "acct-secret-org" },
      limits: [
        {
          id: "anthropic:5h",
          label: "5 Hour",
          window: { id: "5h", label: "5 Hour", resetsAt: Date.parse("2026-10-10T08:30:00.000Z") },
          amount: { usedFraction: 0.41 },
        },
        {
          id: "anthropic:7d",
          label: "7 Day",
          window: { id: "7d", label: "7 Day" },
          amount: { usedFraction: 0.2 },
        },
      ],
    },
    {
      provider: "anthropic",
      fetchedAt: 1_000,
      metadata: { email: "ola@example.com", accountId: "acct-2" },
      limits: [
        {
          id: "anthropic:5h",
          label: "5 Hour",
          window: { id: "5h", label: "5 Hour", resetsAt: Date.parse("2026-10-10T09:00:00.000Z") },
          amount: { used: 60, limit: 100 },
        },
      ],
    },
    {
      provider: "openai-codex",
      fetchedAt: 1_000,
      limits: [
        {
          id: "openai-codex:7d",
          label: "7 Day",
          // A length omp gives itself counts before what the id says.
          window: {
            id: "weekly",
            label: "7 Day",
            durationMs: 604_800_000,
            resetsAt: Date.parse("2026-10-14T00:00:00.000Z"),
          },
          amount: { usedFraction: 1.25 },
        },
      ],
    },
    {
      provider: "cursor",
      fetchedAt: 1_000,
      limits: [
        {
          id: "cursor:monthly",
          label: "Monthly",
          window: { id: "monthly", label: "Monthly" },
          amount: { usedFraction: 0.5 },
        },
      ],
    },
  ],
  accountsWithoutUsage: [{ provider: "anthropic", email: "theo@example.com" }],
});

describe("the provider usage limits omp reports", () => {
  test("summarises each provider's windows: the fullest account's share and reset, how many accounts report it, its length, and with two or more accounts their shares added up and each account by its email as omp shows it, nothing else of theirs", async () => {
    const service = new UsageLimitStoreService({
      command: await fakeOmp({ stdout: usageJson }),
      env: { PATH },
      now: () => 1_000,
    });

    const result = await service.read();

    expect(result).toEqual({
      state: "ready",
      fetchedAt: "1970-01-01T00:00:01.000Z",
      providers: [
        {
          providerId: "anthropic",
          windows: [
            {
              label: "5 Hour",
              usedPercent: 60,
              resetsAt: "2026-10-10T09:00:00.000Z",
              accounts: 2,
              durationMs: 18_000_000,
              // omp's combined line: 0.41 + 0.60 of 2 accounts used.
              usedAccounts: 1.01,
            },
            {
              label: "7 Day",
              usedPercent: 20,
              resetsAt: null,
              accounts: 1,
              durationMs: 604_800_000,
            },
          ],
          accounts: [
            {
              label: "pat@example.com",
              windows: [
                { label: "5 Hour", usedPercent: 41, resetsAt: "2026-10-10T08:30:00.000Z" },
                { label: "7 Day", usedPercent: 20, resetsAt: null },
              ],
            },
            {
              label: "ola@example.com",
              windows: [{ label: "5 Hour", usedPercent: 60, resetsAt: "2026-10-10T09:00:00.000Z" }],
            },
          ],
        },
        {
          providerId: "cursor",
          windows: [
            { label: "Monthly", usedPercent: 50, resetsAt: null, accounts: 1, durationMs: null },
          ],
        },
        {
          providerId: "openai-codex",
          windows: [
            {
              label: "7 Day",
              usedPercent: 125,
              resetsAt: "2026-10-14T00:00:00.000Z",
              accounts: 1,
              durationMs: 604_800_000,
            },
          ],
        },
      ],
    });
    expect(JSON.stringify(result)).not.toMatch(/acct-secret|ac\*1\*/);
  });

  test("an account omp names nowhere is called by one of its limits' accounts, else by its place, and one account signed in twice is told apart", async () => {
    const unnamed = JSON.stringify({
      reports: [
        {
          provider: "openai-codex",
          limits: [
            {
              window: { id: "5h", label: "5 hours" },
              amount: { usedFraction: 0.5 },
              scope: { accountId: "acct-9" },
            },
          ],
        },
        {
          provider: "openai-codex",
          limits: [{ window: { id: "5h", label: "5 hours" }, amount: { usedFraction: 0.25 } }],
        },
        {
          provider: "openai-codex",
          metadata: { email: "sam@example.com" },
          limits: [{ window: { id: "5h", label: "5 hours" }, amount: { usedFraction: 0.1 } }],
        },
        {
          provider: "openai-codex",
          metadata: { email: "sam@example.com" },
          limits: [{ window: { id: "5h", label: "5 hours" }, amount: { usedFraction: 0.2 } }],
        },
      ],
    });
    const service = new UsageLimitStoreService({
      command: await fakeOmp({ stdout: unnamed }),
      env: { PATH },
      now: () => 1_000,
    });
    const result = await service.read();
    expect(
      result.state === "ready" ? result.providers[0]?.accounts?.map((each) => each.label) : null,
    ).toEqual(["acct-9", "Account 2", "sam@example.com", "sam@example.com (2)"]);
  });

  test("a provider refused for a moment has no limit to show; one refused for longer has, with its other accounts", async () => {
    const refused = (provider: string, resetsAt?: number) => ({
      provider,
      limits: [
        {
          window: { id: "retry-after", label: "Retry-after", ...(resetsAt && { resetsAt }) },
          amount: { usedFraction: resetsAt === undefined ? 0 : 1 },
        },
      ],
    });
    const now = 1_000_000;
    const service = new UsageLimitStoreService({
      command: await fakeOmp({
        stdout: JSON.stringify({
          reports: [
            refused("parallel", now + 60_000),
            refused("exa", now - 1_000),
            refused("openrouter", now + 3 * 3_600_000),
            refused("openrouter"),
          ],
        }),
      }),
      env: { PATH },
      now: () => now,
    });
    const result = await service.read();
    expect(result.state === "ready" ? result.providers : null).toMatchObject([
      {
        providerId: "openrouter",
        windows: [{ label: "Retry-after", usedPercent: 100, accounts: 2, usedAccounts: 1 }],
      },
    ]);
  });

  test("says why when omp does not answer within the deadline, and stops it", async () => {
    const service = new UsageLimitStoreService({
      command: await fakeOmp({ sleepMs: 5_000 }),
      env: { PATH },
      timeoutMs: 2_000,
    });

    await expect(service.read()).resolves.toEqual({
      state: "unavailable",
      reason: "omp did not report usage limits within 2 seconds.",
    });
  });

  test("says why when omp stops with an error, and never shows what it wrote to stderr", async () => {
    const service = new UsageLimitStoreService({
      command: await fakeOmp({ stderr: "token sk-secret-value", exitCode: 3 }),
      env: { PATH },
    });

    const result = await service.read();

    expect(result).toEqual({
      state: "unavailable",
      reason: "Could not load the usage limits. omp stopped with exit code 3.",
    });
    expect(JSON.stringify(result)).not.toContain("sk-secret-value");
  });

  test("says why when omp's output is not JSON", async () => {
    const service = new UsageLimitStoreService({
      command: await fakeOmp({ stdout: "not json at all" }),
      env: { PATH },
    });

    await expect(service.read()).resolves.toEqual({
      state: "unavailable",
      reason: "Could not read omp's usage data.",
    });
  });

  test("says why when the output has no reports list in a form the app reads", async () => {
    const service = new UsageLimitStoreService({
      command: await fakeOmp({ stdout: '{"generatedAt": 1}' }),
      env: { PATH },
    });

    await expect(service.read()).resolves.toEqual({
      state: "unavailable",
      reason: "omp's usage data has an unknown format.",
    });
  });

  test("reuses a read for a minute, and concurrent reads share one omp run", async () => {
    // The stand-in counts its own runs in its folder, so the counter needs no setup.
    const command = await fakeOmp({ stdout: usageJson, countRuns: true });
    const counter = runsFileOf(command);
    const runs = async () => (await readFile(counter, "utf8")).trim().split("\n").length;
    let now = 1_000;
    const service = new UsageLimitStoreService({
      command,
      env: { PATH },
      now: () => now,
      cacheMs: 60_000,
    });

    await Promise.all([service.read(), service.read(), service.read()]);
    expect(await runs()).toBe(1);

    now = 30_000;
    await service.read();
    expect(await runs()).toBe(1);
  });

  test("a read over a minute old answers at once while a fresh one goes to every subscriber; one past ten minutes waits for omp", async () => {
    const command = await fakeOmp({ stdout: usageJson, countRuns: true });
    const counter = runsFileOf(command);
    const runs = async () => (await readFile(counter, "utf8")).trim().split("\n").length;
    let now = 1_000;
    const service = new UsageLimitStoreService({
      command,
      env: { PATH },
      now: () => now,
      cacheMs: 60_000,
      staleMs: 600_000,
    });
    const first = await service.read();

    now = 61_001;
    const fresh = new Promise<UsageLimitsResult>((told) => service.subscribe(told));
    expect(await service.read()).toBe(first);
    const next = await fresh;
    expect(next).not.toBe(first);
    expect(next).toMatchObject({ state: "ready", fetchedAt: new Date(61_001).toISOString() });
    expect(await runs()).toBe(2);
    // The fresh read is the current one now.
    expect(await service.read()).toBe(next);

    now = 61_001 + 600_001;
    const waited = await service.read();
    expect(await runs()).toBe(3);
    expect(waited).toMatchObject({ fetchedAt: new Date(661_002).toISOString() });
    service.dispose();
  });

  test("a failed read is not shown again after its minute: the next read waits for omp", async () => {
    let now = 1_000;
    const service = new UsageLimitStoreService({
      command: await fakeOmp({ exitCode: 3 }),
      env: { PATH },
      now: () => now,
      cacheMs: 60_000,
      staleMs: 600_000,
    });
    const failed = await service.read();
    expect(failed).toMatchObject({ state: "unavailable" });
    now = 61_001;
    const again = await service.read();
    expect(again).toMatchObject({ state: "unavailable" });
    expect(again).not.toBe(failed);
  });

  test("says that omp could not be started when there is no omp to run", async () => {
    const service = new UsageLimitStoreService({
      command: ["/nonexistent/omp-app-usage-limits-test/omp"],
      env: { PATH },
    });

    await expect(service.read()).resolves.toMatchObject({ state: "unavailable" });
  });

  test("a page's fresh read goes to every subscriber; a reused one does not (#2781)", async () => {
    const service = new UsageLimitStoreService({
      command: await fakeOmp({ stdout: usageJson }),
      env: { PATH },
      now: () => 1_000,
    });
    const told: unknown[] = [];
    service.subscribe((result) => told.push(result));
    const read = await service.read();
    await service.read();
    expect(told).toEqual([read]);
    service.dispose();
  });

  test("watching, the server reads again after a read that failed on its way to a page", async () => {
    const service = new UsageLimitStoreService({
      command: await fakeOmp({ stdout: usageJson }),
      env: { PATH },
      watchMs: 1,
      nearWatchMs: 1,
    });
    let reads = 0;
    const second = new Promise<void>((done) => {
      service.subscribe(() => {
        reads += 1;
        if (reads === 1) throw new Error("the page's link is gone");
        done();
      });
    });
    service.watch();
    await second;
    service.dispose();
    expect(reads).toBe(2);
  });

  test("watching, the server reads by itself, every minute near a limit and every 5 minutes else; disposed, it stops (#2781)", async () => {
    // omp's report with one window at 20%: far from any limit. The fixture above has one at 125%.
    const farJson = JSON.stringify({
      generatedAt: 1_000,
      reports: [
        {
          provider: "anthropic",
          fetchedAt: 1_000,
          limits: [
            {
              id: "anthropic:5h",
              label: "5 Hour",
              window: { id: "5h", label: "5 Hour" },
              amount: { usedFraction: 0.2 },
            },
          ],
        },
      ],
    });
    const watched = async (json: string) => {
      const service = new UsageLimitStoreService({
        command: await fakeOmp({ stdout: json }),
        env: { PATH },
        // The test's minutes: 150 ms for the usual pace, 10 ms near a limit.
        watchMs: 150,
        nearWatchMs: 10,
      });
      let reads = 0;
      service.subscribe(() => {
        reads++;
      });
      service.watch();
      return { service, reads: () => reads };
    };
    const near = await watched(usageJson);
    const far = await watched(farJson);
    await Bun.sleep(500);
    far.service.dispose();
    // Far: at 150, 300 and 450 ms at most.
    expect(far.reads()).toBeGreaterThanOrEqual(1);
    expect(far.reads()).toBeLessThanOrEqual(3);
    // Near: after 150 ms, about every 10 ms plus omp's run, which the Bun stand-in makes about 100 ms on a slow runner,
    // so it is given until six reads or 5 s.
    const deadline = Date.now() + 5_000;
    while (near.reads() < 6 && Date.now() < deadline) await Bun.sleep(20);
    near.service.dispose();
    expect(near.reads()).toBeGreaterThanOrEqual(6);
    const stopped = near.reads();
    await Bun.sleep(200);
    expect(near.reads()).toBe(stopped);
  }, 10_000);
});
