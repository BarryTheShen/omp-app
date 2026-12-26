/**
 * Watches (`src/watches/`) through the whole server: `omp-app watch` posts to it, the programs are really run, a server
 * that ends takes none of them with it for good, and what came of one is told once, in its thread and to its chat.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { symlink } from "node:fs/promises";
import { join } from "node:path";
import {
  ChatSessionPort,
  FolderPath,
  WATCH_COMMAND_PATH,
  WatchesPort,
  WorkThreadId,
} from "@omp-app/contracts";
import { systemdUserScopes } from "../../src/process";
import { on, tool } from "./agents-rig";
import { endServers, type RunningServer, setup, until } from "./whole-server";

const realTest = Bun.env.OMP_APP_REAL_OMP === "1" ? test : test.skip;
afterEach(endServers, 90_000);

const ways = [
  "as children of the server",
  ...(systemdUserScopes(Bun.env) ? ["as services of systemd"] : []),
];

describe("watches on the whole server", () => {
  for (const way of ways)
    realTest(
      `${way}: a watch goes on over a restart of the server; its end is told once, in its thread and to its chat`,
      async () => {
        const { start, stop, folder, requests, env } = await setup("60000");
        // The test's own runtime folder has no systemd: this one lends it the user's.
        if (way === "as services of systemd")
          for (const name of ["bus", "systemd"])
            await symlink(
              join(Bun.env.XDG_RUNTIME_DIR ?? "", name),
              join(env.XDG_RUNTIME_DIR ?? "", name),
            );
        const ask = async ({ server }: RunningServer, body: object, token = server.token) => {
          const answer = await fetch(`${server.url}${WATCH_COMMAND_PATH}`, {
            method: "POST",
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
            body: JSON.stringify(body),
          });
          return { status: answer.status, said: JSON.stringify(await answer.json()) };
        };
        const first = await start();
        const { threads } = on(first);
        const chat = first.client.port(ChatSessionPort);
        const main = await chat.open({ folderPath: FolderPath.parse(folder), start: "new" });
        const opening = { title: "The certificate", kind: "task", text: "Wait for it." };
        await chat.request({
          threadId: main.threadId,
          method: "prompt",
          params: { text: tool("thread_open", opening) },
        });
        const mine = async () =>
          (await threads.list({})).threads.find(({ title }) => title === opening.title);
        await until(async () => (await mine()) !== undefined, 60_000);
        const thread = WorkThreadId.parse((await mine())?.id);

        const flag = join(folder, "found it");
        const watch = {
          action: "add",
          name: "cert",
          about: "the certificate",
          argv: ["sh", "-c", 'until [ -e "$0" ]; do sleep 0.1; done; echo "it is there"', flag],
          folder,
          path: Bun.env.PATH,
          thread,
          keep: false,
          replace: false,
        };
        expect((await ask(first, watch, "guess")).status).toBe(401);
        expect((await ask(first, { ...watch, thread: "nosuchthread" })).said).toContain(
          "There is no thread nosuchthread.",
        );
        const added = await ask(first, watch);
        expect(added.status).toBe(200);
        expect(added.said).toContain("cert: runs since ");
        expect((await ask(first, { action: "list" })).said).toContain(`thread ${thread}`);
        const list = async ({ client }: RunningServer) =>
          (await client.port(WatchesPort).list({})).watches;
        expect(await list(first)).toMatchObject([{ name: "cert", running: true, over: null }]);
        await stop(first);

        // With systemd it ends now, with no server there; a child of the server's starts again and ends then.
        await Bun.write(flag, "");
        const second = await start();
        const after = on(second);
        const said = await after.posted(thread, "has ended by itself");
        expect(said).toMatchObject({ by: { kind: "app" } });
        expect(said?.type === "update" ? said.text : "").toContain("it is there");
        await until(async () => (await requests()).includes("has ended by itself"), 60_000);
        await until(async () => (await list(second))[0]?.over?.how === "well", 10_000);
        await second.client.port(WatchesPort).stop({ name: "cert" });
        await second.client.port(WatchesPort).stop({ name: "cert" });
        expect(await list(second)).toEqual([]);
        const told = (await after.entries(thread)).filter(
          (entry) => entry.type === "update" && entry.by.kind === "app",
        );
        expect(told).toHaveLength(1);
      },
      180_000,
    );
});
