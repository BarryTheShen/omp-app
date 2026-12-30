/**
 * A chat's wake-ups (`src/wake-ups/`) through the whole server on real omp and the fake model: the chat sets one with its
 * tool, a turn begins by itself at that time, and one that was due while the server was off comes once, late.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ChatSessionPort, FolderPath, WakeUpsPort } from "@omp-app/contracts";
import { tool } from "./agents-rig";
import { endServers, type RunningServer, setup, until } from "./whole-server";

const realTest = Bun.env.OMP_APP_REAL_OMP === "1" ? test : test.skip;
afterEach(endServers, 90_000);

const STEP_MS = 60_000;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const clockOf = (at: number): string => new Date(at).toISOString().slice(11, 16);

describe("a chat's wake-ups, on real omp", () => {
  realTest(
    "set with the tool, one begins a turn at its time; due while the server was off, it comes once and late",
    async () => {
      const { start, stop, folder, appDataDir, requests } = await setup("60000");
      const of = ({ client }: RunningServer) => ({
        chats: client.port(ChatSessionPort),
        list: async () => (await client.port(WakeUpsPort).list({})).wakeUps,
      });
      /** How often the chat's last request to the model has a wake-up in it, once it has `words`. */
      const rung = async (words: string): Promise<number> => {
        let last = "";
        await until(async () => {
          last = (await requests()).split("\n").findLast((line) => line.includes(words)) ?? "";
          return last !== "";
        }, 2 * STEP_MS);
        return last.split("This chat's wake-up for").length - 1;
      };

      const first = await start();
      const { chats, list } = of(first);
      const { threadId } = await chats.open({ folderPath: FolderPath.parse(folder), start: "new" });
      const says = async (text: string): Promise<void> => {
        await chats.request({ threadId, method: "prompt", params: { text } });
        await until(async () => {
          const state = await chats.request({ threadId, method: "get_state", params: {} });
          return (state as { readonly isSettled: boolean }).isSettled;
        }, STEP_MS);
      };
      await says("count_reply hello");
      const at = Math.ceil((Date.now() + 15_000) / MINUTE) * MINUTE;
      const command = `wake_up set --at ${clockOf(at)} --zone UTC --text 'count_reply morning'`;
      await says(tool("bash", { command }));
      expect(await list()).toMatchObject([
        { chat: threadId, by: "chat", at: clockOf(at), zone: "UTC", next: at, last: null },
      ]);
      expect(await rung(`(${new Date(at).toISOString().slice(0, 16)}Z, id `)).toBe(1);
      expect(Date.now()).toBeGreaterThanOrEqual(at);
      await until(async () => (await list())[0]?.last === at, STEP_MS);

      // Off for three days, and back two hours after the last time it was due.
      await stop(first);
      const file = join(appDataDir, "wake-ups.json");
      const kept = JSON.parse(await readFile(file, "utf8")) as { wakeUps: object[] };
      const due = at - 120 * MINUTE;
      const [wakeUp] = kept.wakeUps;
      kept.wakeUps = [{ ...wakeUp, at: clockOf(due), seen: due - 3 * DAY }];
      await writeFile(file, JSON.stringify(kept));
      const next = of(await start());
      expect(await rung("late; any that were due in between are left out.")).toBe(2);
      await until(async () => (await next.list())[0]?.waits === false, STEP_MS);
      expect(await next.list()).toMatchObject([{ last: due, next: due + DAY, problem: null }]);
    },
    300_000,
  );
});
