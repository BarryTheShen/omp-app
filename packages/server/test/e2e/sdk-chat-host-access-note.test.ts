/**
 * What a chat is told about the computers agent access reaches (#20, PLAN §7e), end to end on the fake model provider:
 * the server names its access `ssh_config` in the chat's environment, and omp's system prompt holds the note, after
 * the person's own append prompt.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brand } from "@omp-app/contracts/brand";
import { ACCESS_SSH_CONFIG_ENV } from "../../src/chat-program/access-note";
import { removeTree } from "../../src/modules/A1/fs/remove-tree";
import { chatHostChats, PROGRAMS, realTest } from "./sdk-chat-host-harness";

const chats = chatHostChats();
const folders: string[] = [];
afterEach(async () => {
  await chats.stopAll();
  for (const folder of folders.splice(0)) await removeTree(folder);
}, 60_000);

const promptOf = async (chat: Awaited<ReturnType<typeof chats.start>>) =>
  (await chat.client.request("get_session_dump", {})).systemPrompt.join("\n");

describe("the computers a chat reaches through agent access", () => {
  for (const program of PROGRAMS) {
    const programTest = program.command === undefined ? test.skip : realTest;
    const command = program.command ?? [];

    programTest(
      `${program.name}: named in the system prompt after the person's own append prompt; nothing without them`,
      async () => {
        const folder = await mkdtemp(join(tmpdir(), "omp-access-note-e2e-"));
        folders.push(folder);
        const config = join(folder, "ssh_config");
        await writeFile(config, "Host laptop\n  HostName laptop\n  User omp-agent\n");
        const told = await chats.start(command, {
          args: ["--append-system-prompt", "Words the person appends."],
          env: { [ACCESS_SSH_CONFIG_ENV]: config },
        });
        const prompt = await promptOf(told);
        expect(prompt).toContain(`Linked to this ${brand.name} server: laptop.`);
        expect(prompt).toContain(`ssh -F ${config} <name>`);
        expect(prompt.indexOf("Words the person appends.")).toBeGreaterThan(-1);
        expect(prompt.indexOf("Words the person appends.")).toBeLessThan(
          prompt.indexOf(`Computers you can reach (${brand.name} agent access)`),
        );
        // Every chat is told how the app's messages are made, after the person's own append prompt.
        expect(prompt.indexOf("Words the person appends.")).toBeLessThan(
          prompt.indexOf(`## Messages in ${brand.name}`),
        );
        expect(prompt).toContain("`<app-notice source=");

        // Set to nothing: a test run inside a chat with agent access has the chat's own in its environment.
        const untold = await chats.start(command, { env: { [ACCESS_SSH_CONFIG_ENV]: "" } });
        const plain = await promptOf(untold);
        expect(plain).not.toContain(`${brand.name} agent access`);
        expect(plain).toContain(`## Messages in ${brand.name}`);
        expect(plain).toContain("`<host-context host=");
        // The figures the app draws, told to every chat (`apps/ui/src/visuals`).
        expect(plain).toContain("## Visual answers");
        expect(plain).toContain("```ui for a card");
        // Widgets: the kit and three.js are named, or the model writes neither.
        expect(plain).toContain('`libs="three"` on the fence gives three.js');
        expect(plain).toContain("omp.canvas(el,");
      },
      120_000,
    );
  }
});
