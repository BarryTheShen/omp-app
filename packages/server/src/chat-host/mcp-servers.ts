/**
 * The chat host's `__omp_app_mcp` mode: the person's MCP servers, run by omp's own code for the chats of other harnesses,
 * which ask through the server (`process/mcp-program.ts`; the lines: `McpProgramRequest`, `McpProgramLine`). One such
 * process serves them all, folder by folder (`mcp-folder.ts`). It ends with its stdin.
 */
import { homedir } from "node:os";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { initializeWithSettings } from "@oh-my-pi/pi-coding-agent/discovery";
import { discoverAuthStorage } from "@oh-my-pi/pi-coding-agent/sdk";
import { createAuthStorageSettingsSync } from "@oh-my-pi/pi-coding-agent/session/auth-broker-config";
import { setInteractiveHost } from "@oh-my-pi/pi-utils/env";
import type { McpProgramLine, McpProgramRequest } from "@omp-app/contracts/chat-host";
import { takeOverStdout } from "../chat-program/output";
import { failed, McpFolder } from "./mcp-folder";
import { McpSignIns } from "./mcp-sign-in";

/** How long the servers have to end. */
const CLOSE_MS = 3_000;

export async function runMcpServers(): Promise<void> {
  const writer = takeOverStdout(() => process.exit(1));
  const write = (line: McpProgramLine): void => writer.write(JSON.stringify(line));
  setInteractiveHost(false);
  const settings = await Settings.init({ cwd: homedir() });
  const auth = await discoverAuthStorage(undefined, { settings });
  createAuthStorageSettingsSync(settings, auth);
  initializeWithSettings(settings);

  const folders = new Map<string, McpFolder>();
  const folderOf = (path: string): McpFolder => {
    const open = folders.get(path);
    if (open !== undefined) return open;
    const made = new McpFolder(path, auth, (listing) => write({ folder: path, listing }));
    folders.set(path, made);
    return made;
  };
  const rereadAll = async (): Promise<void> => {
    await Promise.all([...folders.values()].map((folder) => folder.reread()));
  };
  const signIns = new McpSignIns(auth, rereadAll);
  const running = new Map<number, AbortController>();

  const answer = async (request: McpProgramRequest) => {
    switch (request.ask) {
      case "look":
        return folderOf(request.folder).look();
      case "call": {
        const stop = new AbortController();
        running.set(request.id, stop);
        try {
          return await folderOf(request.folder).call(request.call, request.beside, stop.signal);
        } catch (error) {
          return failed(wordsOf(error));
        } finally {
          running.delete(request.id);
        }
      }
      case "stop":
        running.get(request.which)?.abort();
        return null;
      case "reread":
        await rereadAll();
        return null;
      case "leave": {
        const folder = folders.get(request.folder);
        folders.delete(request.folder);
        await folder?.close();
        return null;
      }
      case "sign_in":
        return signIns.step(request.folder, folderOf(request.folder), request.step);
    }
  };

  for await (const line of console) {
    if (line.trim() === "") continue;
    const request = JSON.parse(line) as McpProgramRequest;
    const { id } = request;
    void answer(request).then(
      (result) => write({ id, result }),
      (error: unknown) => write({ id, error: wordsOf(error) }),
    );
  }
  const closed = Promise.allSettled([...folders.values()].map((folder) => folder.close()));
  await Promise.race([closed, Bun.sleep(CLOSE_MS)]);
  process.exit(0);
}

const wordsOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
