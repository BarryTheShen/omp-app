/**
 * Chats of a harness other than omp, as an app sees them: a whole server with the echo (`test/harness-echo/`), on a
 * computer where omp cannot run. One beside a real omp's: `test/e2e/d2-detached-hosts.test.ts`.
 */
import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type AddTaskArgs,
  AgentsPort,
  type AppFailure,
  type ChatOpenResult,
  ChatSessionPort,
  FolderPath,
  type OpenThreadArgs,
  SessionFileStore,
  TasksPort,
  type ThreadId,
  type UsageRule,
} from "@omp-app/contracts";
import type { ChatHostMethod, ChatHostMethodMap } from "@omp-app/contracts/chat-host";
import { scout } from "../../test/e2e/agents-rig";
import { crash, endServers, type RunningServer, setup, until } from "../../test/e2e/whole-server";
import { ECHO_METHODS } from "../../test/harness-echo/echo";
import { echoHarness } from "../../test/harness-echo/harness";

const TEST_MS = 60_000;
afterEach(endServers, TEST_MS);

/** A computer with the echo and without omp. */
const computer = () => setup("60000", {}, { harnesses: (at) => [echoHarness(at)], omp: false });

/** What an app that knows of harnesses asks of a server, in one folder. */
function appOn({ client }: RunningServer, at: string) {
  const folder = FolderPath.parse(at);
  const chats = client.port(ChatSessionPort);
  const store = client.port(SessionFileStore);
  const request = <M extends ChatHostMethod>(
    threadId: ThreadId,
    method: M,
    params: ChatHostMethodMap[M]["params"],
    more: { registrationOwner?: string } = {},
  ) =>
    chats.request({ threadId, method, params, ...more }) as Promise<ChatHostMethodMap[M]["result"]>;
  return {
    client,
    chats,
    request,
    open: (args: OpenThreadArgs): Promise<ChatOpenResult> =>
      chats.open({ ...args, harnesses: true }),
    openNew: (harness = "echo", folderPath = folder): Promise<ChatOpenResult> =>
      chats.open({ folderPath, start: "new", harness, harnesses: true }),
    /** Sends a message, and waits for the reply. */
    say: async (threadId: ThreadId, text: string): Promise<void> => {
      const state = () => request(threadId, "get_state", {});
      const { messageCount: before } = await state();
      await request(threadId, "prompt", { text });
      await until(async () => {
        const { isSettled, messageCount } = await state();
        return isSettled && messageCount === before + 2;
      }, 10_000);
    },
    /** The chats of the folder: every harness's, or as an app from before asks. */
    listed: async (harnesses = true) =>
      (await store.listSessions({ folder, ...(harnesses ? { harnesses } : {}) })).sessions,
  };
}

/** What a call is refused with. */
const refusal = (call: Promise<unknown>) =>
  call.then(
    () => ({ code: "none", message: "it was taken" }),
    (failure: AppFailure) => failure.appError,
  );

test(
  "it is opened, answered and listed, goes on under the next server, and is found again once its program is gone",
  async () => {
    const pc = await computer();
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const { threadId, harness, methods } = await app.openNew();
    expect(harness).toBe("echo");
    expect([...methods].sort()).toEqual([...ECHO_METHODS].sort());
    await app.say(threadId, "hello there");
    const row = { id: threadId, harness: "echo", firstPrompt: "hello there" };
    expect(await app.listed()).toMatchObject([{ ...row, messageCount: 2 }]);
    expect(await app.listed(false)).toEqual([]);
    // Another harness's problem is none of the echo's.
    expect((await refusal(app.openNew("omp"))).message).toContain("omp");

    await pc.stop(first);
    const second = await pc.start();
    const next = appOn(second, pc.folder);
    expect((await next.open({ threadId })).harness).toBe("echo");
    await next.say(threadId, "and again");
    // What the server before had read of the file is shown at first, and read again beside it.
    await until(async () => (await next.listed())[0]?.messageCount === 4, 10_000);
    expect(await next.listed()).toMatchObject([row]);

    await pc.stop(second);
    await crash(pc.folder);
    const last = appOn(await pc.start(), pc.folder);
    const folderPath = FolderPath.parse(pc.folder);
    const newest = await last.open({ folderPath, start: "latest", harness: "echo" });
    expect(newest).toMatchObject({ threadId, harness: "echo" });
    expect(await last.request(threadId, "get_state", {})).toMatchObject({ messageCount: 4 });
  },
  TEST_MS,
);

test(
  "what its program lacks is not sent: what an app reads as it opens a chat is none, the rest is refused in words",
  async () => {
    const pc = await computer();
    const app = appOn(await pc.start(), pc.folder);
    const { threadId, sessionFile } = await app.openNew();
    const ask = app.request;

    expect(await app.chats.setSubagentSubscription({ threadId, level: "progress" })).toEqual({
      level: "off",
    });
    const updates = { messageUpdates: "delta" } as const;
    expect(await app.chats.setEventOptions({ threadId, ...updates })).toEqual(updates);
    expect(await ask(threadId, "get_subagents", {})).toEqual({ subagents: [] });
    expect(await ask(threadId, "get_plan_mode", {})).toEqual({ enabled: false, available: false });
    expect(await ask(threadId, "goal", { op: "get" })).toEqual({ goal: null, state: null });
    // A side panel offers its tools to each chat it shows: this one takes none of them.
    const panel = { registrationOwner: "panel" };
    const tools = [{ name: "page", description: "The page", parameters: {} }];
    expect(await ask(threadId, "set_host_tools", { tools }, panel)).toEqual({ toolNames: [] });
    // Where a file sent along goes, by the chat's own file.
    const { folder } = await ask(threadId, "local_folder", {});
    expect(folder).toStartWith(sessionFile.replace(/\.jsonl$/, ""));

    const refused = { code: "permission", message: "This chat cannot do that.", retryable: false };
    expect(await refusal(ask(threadId, "compact", {}))).toEqual(refused);
    expect(await refusal(ask(threadId, "goal", { op: "drop" }))).toEqual(refused);
  },
  TEST_MS,
);

test(
  "omp's limits are not its: they set nothing for it, and what it spends is no part of them",
  async () => {
    const pc = await computer();
    const first = await pc.start();
    const app = appOn(first, pc.folder);
    const { threadId } = await app.openNew();
    // The provider omp's own chats use too.
    await app.request(threadId, "set_model", { provider: "anthropic", modelId: "echo" });
    await app.say(threadId, "hello");

    const rule = (more: Partial<UsageRule>): UsageRule => ({
      id: "r1",
      name: "Nights",
      chats: [threadId],
      fiveHourAt: null,
      weeklyAt: null,
      paceAt: null,
      hours: null,
      enabled: true,
      ...more,
    });
    const atReset: AddTaskArgs = {
      text: "go on",
      target: { kind: "chat", threadId },
      when: { kind: "reset" },
    };
    for (const [call, words] of [
      [app.chats.setUsagePause({ threadId, percent: 90 }), "A rule by the clock can"],
      [app.chats.setUsageBudget({ threadId, percent: 20 }), "a part of a limit"],
      [app.chats.setUsageRule(rule({ weeklyAt: 80 })), "cannot list a chat of Echo"],
      [app.client.port(TasksPort).add(atReset), "Queue the message for when the chat is free"],
    ] as const)
      expect(await refusal(call)).toMatchObject({
        code: "permission",
        message: expect.stringContaining(words),
      });
    expect(
      await app.chats.setUsageRule(rule({ hours: { from: "23:00", to: "08:00" } })),
    ).toBeNull();

    const pause = { paused: true };
    expect(await app.chats.pauseProvider({ providerId: "anthropic", ...pause })).toEqual({
      chats: 0,
    });
    expect(await app.chats.pauseAll(pause)).toEqual({ chats: 1 });

    await pc.stop(first);
    expect(existsSync(join(pc.appDataDir, "usage-shares.json"))).toBeFalse();
    // Nor for one that is closed.
    await crash(pc.folder);
    const { chats } = appOn(await pc.start(), pc.folder);
    expect((await refusal(chats.setUsageRule(rule({ fiveHourAt: 90 })))).message).toContain("Echo");
  },
  TEST_MS,
);

test(
  "it does not start in an agent's folder: only omp's program is made to stand behind the wall",
  async () => {
    const pc = await computer();
    const app = appOn(await pc.start(), pc.folder);
    await app.client.port(AgentsPort).save({ agent: scout, revision: null });
    const home = FolderPath.parse(join(pc.appDataDir, "agents", scout.id, "home"));
    expect(await refusal(app.openNew("echo", home))).toMatchObject({
      code: "conflict",
      message: "Scout works with omp only: start this chat in a folder of yours.",
    });
  },
  TEST_MS,
);
