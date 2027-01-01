/**
 * A chat's helpers (omp's subagents) as the chat list has them: how many work and how many the last day had, over a
 * restart of the server and the end of omp; and a message to one that has finished. On real omp and the fake model.
 */
import { afterEach, expect, test } from "bun:test";
import {
  ChatSessionPort,
  FolderPath,
  HELPERS_SECTION,
  HelpersOfChats,
  SessionFileStore,
  StatusPort,
} from "@omp-app/contracts";
import type { ChatHostMethod } from "@omp-app/contracts/chat-host";
import { crash, endServers, type RunningServer, setup, until } from "./whole-server";

const realTest = Bun.env.OMP_APP_REAL_OMP === "1" ? test : test.skip;
afterEach(endServers, 90_000);

const STEER = "steer_probe: you are done";

realTest(
  "a chat's helpers are counted over a server restart and omp's end, and a finished one goes on with a message, also once its omp is another",
  async () => {
    const rig = await setup("60000");
    const first = await rig.start();
    const { threadId, sessionFile } = await first.client
      .port(ChatSessionPort)
      .open({ folderPath: FolderPath.parse(rig.folder), start: "new" });
    const ask = ({ client }: RunningServer, method: ChatHostMethod, params: object) =>
      client.port(ChatSessionPort).request({ threadId, method, params } as never);
    const counts = async ({ client }: RunningServer) => {
      const { sections } = await client.port(StatusPort).read({ scope: "app" });
      const rows = HelpersOfChats.parse(sections[HELPERS_SECTION]);
      const row = rows.find((each) => each.threadId === threadId);
      return row === undefined ? null : [row.working, row.recent];
    };
    const become = (server: RunningServer, wanted: readonly number[]) =>
      until(async () => Bun.deepEquals(await counts(server), wanted), 40_000);
    const newest = async ({ client }: RunningServer) => {
      const file = sessionFile as NonNullable<typeof sessionFile>;
      return client.port(SessionFileStore).listSubagents({ sessionFile: file, newest: 1 });
    };
    const written = async (agentId: string) =>
      Bun.file(`${sessionFile?.slice(0, -".jsonl".length)}/${agentId}.jsonl`).text();

    expect(await counts(first)).toBeNull();
    await ask(first, "prompt", { text: "spawn_two_steerable" });
    await become(first, [2, 2]);

    // The chat's omp outlives the server, and the next one hears of what works in it.
    await rig.stop(first);
    const second = await rig.start();
    await become(second, [2, 2]);
    await ask(second, "wake_subagent", { subagentId: "FirstProbe", message: STEER });
    await become(second, [1, 2]);
    // What it came to is there with its end, before its transcript has it.
    const { transcripts, total } = await newest(second);
    expect(total).toBe(2);
    expect(transcripts).toMatchObject([{ agentId: "FirstProbe", recordedStatus: "completed" }]);

    // One that finished goes on with a message, and is counted once.
    await ask(second, "wake_subagent", { subagentId: "FirstProbe", message: "slow_tool 3" });
    await become(second, [2, 2]);
    await become(second, [1, 2]);
    expect(await written("FirstProbe")).toContain("slow_tool 3");

    // omp dies with one at work.
    await crash(rig.folder);
    await become(second, [0, 2]);

    // The next omp has run neither: it finds the finished one by its transcript.
    await ask(second, "wake_subagent", { subagentId: "FirstProbe", message: "slow_tool 4" });
    await become(second, [1, 2]);
    await become(second, [0, 2]);
    expect(await written("FirstProbe")).toContain("slow_tool 4");
    // So does one that its omp's end cut off, and one that was stopped.
    await ask(second, "wake_subagent", { subagentId: "SecondProbe", message: "go on" });
    await become(second, [1, 2]);
    await ask(second, "cancel_subagent", { subagentId: "SecondProbe" });
    await become(second, [0, 2]);
    await ask(second, "wake_subagent", { subagentId: "SecondProbe", message: "go on" });
    await become(second, [1, 2]);
    await ask(second, "steer_subagent", { subagentId: "SecondProbe", message: STEER });
    await become(second, [0, 2]);
    await expect(
      ask(second, "wake_subagent", { subagentId: "Nobody", message: "hello" }),
    ).rejects.toThrow("Could not find the subagent");

    // The computer restarts: nothing is left of its omp, and the ends are still known.
    await rig.stop(second);
    await crash(rig.folder);
    const third = await rig.start();
    expect(await counts(third)).toEqual([0, 2]);
  },
  240_000,
);
