import { afterEach, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeFakeProgram } from "../../../test-fixtures/fake-program";
import { removeTree } from "../fs/remove-tree";
import { LimitsByHarness } from "./by-harness";
import { createUsageLimitStore } from "./usage-limits";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(directories.splice(0).map((directory) => removeTree(directory)));
});

interface Account {
  readonly provider: string;
  readonly used: number;
  readonly accountId?: string;
  readonly email?: string;
}

/** What a program prints of the accounts it is signed in to, each with its 5-hour window. */
async function printer(accounts: readonly Account[]): Promise<string[]> {
  const directory = await mkdtemp(join(tmpdir(), "omp-app-limits-"));
  directories.push(directory);
  const reports = accounts.map(({ provider, used, ...metadata }) => ({
    provider,
    metadata,
    limits: [{ window: { id: "5h", label: "5 Hour" }, amount: { usedFraction: used / 100 } }],
  }));
  return writeFakeProgram(directory, "program", { stdout: JSON.stringify({ reports }) });
}

/** omp's accounts and another harness's, both read; what each reading said, in order. */
async function read(omps: readonly Account[], its: readonly Account[]) {
  const command = await printer(its);
  const ompsStore = createUsageLimitStore({ command: await printer(omps) });
  const limits = new LimitsByHarness(
    ompsStore,
    new Map([
      [
        "other",
        createUsageLimitStore({ command: async () => ({ command, env: {} }), name: "Other" }),
      ],
    ]),
  );
  const heard: unknown[] = [];
  limits.subscribe((reading, harness) => {
    if (reading.state !== "ready") throw new Error(reading.reason);
    heard.push([
      harness,
      reading.providers.map(({ providerId, windows }) => [providerId, windows[0]?.usedPercent]),
    ]);
  });
  return { limits, heard, readOmps: () => ompsStore.read() };
}

const PAT = { accountId: "acct-1", email: "pat@example.com" };

test("the one account both are signed in to is one window; any other is counted apart, by its own reading", async () => {
  const { limits, heard, readOmps } = await read(
    [
      { provider: "anthropic", used: 40, ...PAT },
      { provider: "openai-codex", used: 10, accountId: "acct-7" },
    ],
    [
      { provider: "anthropic", used: 41, accountId: "acct-1", email: "Pat@Example.com" },
      { provider: "openai-codex", used: 90, accountId: "acct-8" },
    ],
  );
  expect(await limits.others()).toMatchObject([
    {
      harness: "other",
      result: { providers: [{ providerId: "anthropic" }, { providerId: "openai-codex" }] },
      ompsToo: [],
    },
  ]);
  // Nothing is known of omp's yet: two accounts.
  expect(limits.meter("other", "anthropic")).toBe("other/anthropic");
  await readOmps();
  expect(limits.meter("other", "anthropic")).toBe("anthropic");
  expect(limits.meter("other", "openai-codex")).toBe("other/openai-codex");
  expect(limits.meter(undefined, "openai-codex")).toBe("openai-codex");
  expect((await limits.others())[0]?.ompsToo).toEqual(["anthropic"]);

  const counted = ["anthropic", "openai-codex", "other/openai-codex"].map((providerId) => ({
    providerId,
  }));
  expect(limits.of(undefined, counted)).toEqual([
    { providerId: "anthropic" },
    { providerId: "openai-codex" },
  ]);
  expect(limits.of("other", counted)).toEqual([
    { providerId: "anthropic" },
    { providerId: "openai-codex" },
  ]);
  expect(heard).toEqual([
    [
      "other",
      [
        ["other/anthropic", 41],
        ["other/openai-codex", 90],
      ],
    ],
    [
      undefined,
      [
        ["anthropic", 40],
        ["openai-codex", 10],
      ],
    ],
  ]);
});

test.each([
  ["another person of the same firm", [PAT], { accountId: "acct-1", email: "ola@example.com" }],
  ["one of omp's two", [PAT, { accountId: "acct-2" }], PAT],
  ["nothing that both say", [{ email: "pat@example.com" }], { accountId: "acct-1" }],
])("%s: counted apart", async (_what, omps, its) => {
  const { limits, readOmps } = await read(
    omps.map((account) => ({ provider: "anthropic", used: 40, ...account })),
    [{ provider: "anthropic", used: 40, ...its }],
  );
  await readOmps();
  await limits.others();
  expect(limits.meter("other", "anthropic")).toBe("other/anthropic");
});
