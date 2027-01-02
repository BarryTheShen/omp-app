/** How full the person's plans are: as pi's program says it, and as a server goes by it for a pi chat. */
import { afterEach, expect } from "bun:test";
import { rm } from "node:fs/promises";
import { ChatSessionPort, FolderPath, UsageLimitStore } from "@omp-app/contracts";
import { LIMITS } from "../../src/harness/pi/about";
import { piHarness } from "../../src/harness/pi/harness";
import { signInsOf } from "../../src/harness/pi/signed-in";
import { endServers, setup, until } from "../e2e/whole-server";
import { startModel } from "./model";
import { TOLD, type Told } from "./pi";
import { COMMAND, HOME, test } from "./rig";

const TEST_MS = 60_000;
const ending: (() => unknown)[] = [];
afterEach(async () => {
  await endServers();
  for (const end of ending.splice(0)) await end();
}, TEST_MS);

/** A whole hour that is still to come: a window that opened again pauses nobody. */
const RESET = (Math.floor(Date.now() / 3_600_000) + 2) * 3_600_000;
const claims = {
  "https://api.openai.com/auth": { chatgpt_account_id: "acct-7" },
  "https://api.openai.com/profile": { email: "pat@example.com" },
};
const TOKENS = {
  anthropic: "made-up-token-a",
  "openai-codex": `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`,
};

/** What each provider says of the plan, as their own pages do. */
const SAID = {
  "/usage": {
    five_hour: { utilization: 37.5, resets_at: new Date(RESET).toISOString() },
    seven_day: null,
    limits: [
      { kind: "session", percent: 37.5, resets_at: new Date(RESET).toISOString() },
      { kind: "weekly_all", percent: 80, resets_at: null, is_active: false },
      { kind: "weekly_scoped", percent: 91, scope: { model: { display_name: "Large" } } },
    ],
  },
  "/profile": { account: { uuid: "acct-1", email: "pat@example.com" } },
  "/wham/usage": {
    plan_type: "plus",
    rate_limit: {
      primary_window: { used_percent: 12, limit_window_seconds: 18_000, reset_at: RESET / 1_000 },
      secondary_window: {
        used_percent: 60,
        limit_window_seconds: 604_800,
        reset_at: RESET / 1_000,
      },
    },
  },
} as const;

/** The two providers; `failing`: the pages that answer with a failure of their own. */
function plans(failing: readonly string[] = []) {
  const asked: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: ({ url, headers }) => {
      const { pathname } = new URL(url);
      asked.push(pathname);
      const token = pathname === "/wham/usage" ? TOKENS["openai-codex"] : TOKENS.anthropic;
      if (headers.get("authorization") !== `Bearer ${token}`)
        return new Response(null, { status: 401 });
      if (failing.includes(pathname)) return new Response("busy", { status: 503 });
      return Response.json(SAID[pathname as keyof typeof SAID]);
    },
  });
  ending.push(() => server.stop(true));
  const at = `http://127.0.0.1:${server.port}`;
  return { asked, plansAt: { anthropic: at, "openai-codex": at } };
}

/** The person signed in to both, and gave a key for a third; until the test ends, as the next chat would spend them. */
const signIn = (home: string) => {
  ending.push(() => rm(signInsOf(home), { force: true }));
  return Bun.write(
    signInsOf(home),
    JSON.stringify({
      ...Object.fromEntries(
        Object.entries(TOKENS).map(([provider, access]) => [
          provider,
          { type: "oauth", access, refresh: "renew", expires: Date.now() + 3_600_000 },
        ]),
      ),
      openrouter: { type: "api_key", key: "made-up-key" },
    }),
  );
};

async function printed({ plansAt }: ReturnType<typeof plans>) {
  const told: Told = { url: "http://127.0.0.1:1", window: 100_000, settings: {}, plansAt };
  const child = Bun.spawn([...COMMAND, LIMITS], {
    env: { ...process.env, [TOLD]: JSON.stringify(told) },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, errors] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  expect({ code: await child.exited, errors }).toMatchObject({ code: 0 });
  for (const token of Object.values(TOKENS)) expect(out + errors).not.toContain(token);
  return JSON.parse(out).reports;
}

const window = (id: string, label: string, hours: number, resetsAt?: number) => ({
  id,
  label,
  durationMs: hours * 3_600_000,
  ...(resetsAt === undefined ? {} : { resetsAt }),
});
const CODEX = {
  provider: "openai-codex",
  limits: [
    { window: window("5h", "5 hours", 5, RESET), amount: { usedFraction: 0.12 } },
    { window: window("7d", "7 days", 168, RESET), amount: { usedFraction: 0.6 } },
  ],
  metadata: { accountId: "acct-7", email: "pat@example.com" },
};

test(
  "the limits of each plan the person is signed in to are printed, with whose it is; one that fails takes none from the others",
  async () => {
    await signIn(HOME);
    const both = plans();
    expect(await printed(both)).toEqual([
      {
        provider: "anthropic",
        limits: [
          { window: window("5h", "5 Hour", 5, RESET), amount: { usedFraction: 0.375 } },
          { window: window("7d", "7 Day", 168), amount: { usedFraction: 0.8 } },
          { window: window("7d", "7 Day", 168), amount: { usedFraction: 0.91 } },
        ],
        metadata: { accountId: "acct-1", email: "pat@example.com" },
      },
      CODEX,
    ]);
    const one = plans(["/usage"]);
    expect(await printed(one)).toEqual([CODEX]);
    // Once more, as it may have been busy for a moment.
    expect(one.asked.filter((path) => path === "/usage")).toHaveLength(2);
  },
  TEST_MS,
);

test(
  "a pi chat pauses at its mark by the plan pi is signed in to, and goes on without it",
  async () => {
    const model = startModel(() => ({ text: "said" }));
    ending.push(() => model.stop());
    const { plansAt } = plans();
    const told: Told = {
      url: model.url,
      window: 100_000,
      settings: {},
      provider: "anthropic",
      plansAt,
    };
    let home = "";
    const pc = await setup(
      "60000",
      {},
      {
        harnesses: (at) => {
          home = at.homeDir;
          return [piHarness({ ...at, command: COMMAND, env: { [TOLD]: JSON.stringify(told) } })];
        },
        omp: false,
      },
    );
    const { client } = await pc.start();
    await signIn(home);
    const chats = client.port(ChatSessionPort);
    const { threadId } = await chats.open({
      folderPath: FolderPath.parse(pc.folder),
      start: "new",
      harness: "pi",
      harnesses: true,
    });
    const pauses: boolean[] = [];
    const events = await client.subscribe(ChatSessionPort, "event", { scope: threadId });
    events.onEvent((heard) => {
      if (heard.kind === "event" && heard.event.type === "pause_changed")
        pauses.push(heard.event.pausedAt !== null);
    });
    await chats.request({
      threadId,
      method: "set_model",
      params: { provider: "anthropic", modelId: "m" },
    });
    await chats.setUsagePause({ threadId, percent: 30 });
    const { harnesses } = await client.port(UsageLimitStore).others({});
    expect(harnesses).toMatchObject([
      {
        harness: "pi",
        ompsToo: [],
        result: {
          state: "ready",
          providers: [
            { providerId: "anthropic", windows: [{ usedPercent: 37.5 }, { usedPercent: 91 }] },
            { providerId: "openai-codex", windows: [{ usedPercent: 12 }, { usedPercent: 60 }] },
          ],
        },
      },
    ]);
    await until(() => pauses.length > 0, 5_000);
    expect((await chats.usageShares({ harness: "pi" })).providers).toMatchObject([
      { providerId: "anthropic", used: 37.5 },
      { providerId: "openai-codex", used: 12 },
    ]);
    // omp's own accounts are read by omp, and there is none here.
    expect((await chats.usageShares({})).providers).toEqual([]);
    await chats.setUsagePause({ threadId, percent: null });
    await until(() => pauses.length > 1, 5_000);
    expect(pauses).toEqual([true, false]);
  },
  TEST_MS,
);
