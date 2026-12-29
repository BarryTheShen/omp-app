/**
 * The process that runs the person's MCP servers for the chats of other harnesses, asked as the server asks it: omp's real
 * code, in a made-up home, with made-up servers.
 */
import { afterEach, describe, expect } from "bun:test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { McpListing } from "@omp-app/contracts/chat-host";
import { CUT_OFF, mcpProgram } from "../../src/process/mcp-program";
import { webServer } from "./mcp-web";
import { test, until } from "./rig";

const ends: (() => unknown)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
});

const local = (env: Record<string, string> = {}) => ({
  type: "stdio",
  command: process.execPath,
  args: [join(import.meta.dir, "mcp-server.ts")],
  env,
});

type Servers = Record<string, object>;

/** A person with these servers in every folder, and a folder they work in. */
async function person(
  servers: Servers,
  more: { disabledServers?: string[]; idleMs?: number; withheld?: () => boolean } = {},
) {
  const home = await mkdtemp(join(tmpdir(), "mcp-"));
  const agentDir = join(home, ".omp", "agent");
  const folder = join(home, "work");
  await mkdir(agentDir, { recursive: true });
  await mkdir(folder);
  const { idleMs = 60_000, withheld = () => false, ...rest } = more;
  const write = (mcpServers: Servers, lists: object = rest) =>
    writeFile(join(agentDir, "mcp.json"), JSON.stringify({ mcpServers, ...lists }));
  await write(servers);
  // No daemon of omp's: the servers are the process's own.
  await writeFile(join(agentDir, "config.yml"), "mcp:\n  shared: false\n");
  const start = () =>
    mcpProgram({
      program: [process.execPath, join(import.meta.dir, "../../src/chat-host/main.ts")],
      env: {
        ...(process.env as Record<string, string>),
        HOME: home,
        PI_CODING_AGENT_DIR: agentDir,
      },
      cwd: home,
      idleMs,
      withheld,
    });
  const program = start();
  const chat = new AbortController();
  ends.push(() => program.close());
  const call = (tool: string, args: Record<string, unknown> = {}, signal = chat.signal) =>
    program.call(folder, { toolCallId: "1", tool, arguments: args }, join(home, "chat"), signal);
  const said = async (...given: Parameters<typeof call>) => {
    const { content } = await call(...given);
    return content.map((part) => (part.type === "text" ? part.text : part.type)).join("\n");
  };
  return { home, folder, program, chat: chat.signal, call, said, write };
}

const states = ({ servers }: McpListing) =>
  Object.fromEntries(servers.map(({ name, state }) => [name, state]));

describe("the MCP servers' process", () => {
  test("says what there is, runs a call, and tells a chat of a change in Settings", async () => {
    const notes = join(await mkdtemp(join(tmpdir(), "mcp-notes-")), "notes");
    const at = await person(
      { words: local({ NOTES: notes, KEY: "made-secret" }), off: local() },
      { disabledServers: ["off"] },
    );
    const first = await at.program.tools(at.folder, null, at.chat);
    expect(states(first)).toEqual({ words: "ready" });
    expect(first.servers[0]?.about).toBe("Says words. And more.");
    expect(first.tools.map(({ name }) => name)).toContain("mcp__words_say");
    expect(JSON.stringify(first)).not.toContain("made-secret");
    expect(await at.said("mcp__words_say", { word: "tree" })).toBe("said tree");

    // omp tries a server's kind out before it stays with one.
    const starts = async () => (await readFile(notes, "utf8")).match(/started/g)?.length;
    const before = await starts();
    const next = at.program.tools(at.folder, first.version, at.chat);
    await at.write({ words: local({ NOTES: notes, KEY: "made-secret" }), more: local() }, {});
    at.program.changed();
    let listing = await next;
    while (states(listing).more !== "ready")
      listing = await at.program.tools(at.folder, listing.version, at.chat);
    expect(states(listing)).toEqual({ more: "ready", words: "ready" });
    // What stands as it stood goes on.
    expect(await starts()).toBe(before);
  }, 60_000);

  test("a server that never answers and one that is no program hold up neither the others nor the answer", async () => {
    const at = await person({
      deaf: local({ MADE_UP: "deaf" }),
      none: { type: "stdio", command: "/nowhere/no-such-program" },
      words: local(),
    });
    // The process itself is up.
    await at.program.tools(at.folder, null, at.chat);
    const began = Date.now();
    const listing = await at.program.tools(at.folder, null, at.chat);
    expect(Date.now() - began).toBeLessThan(2_500);
    expect(states(listing)).toEqual({ deaf: "starting", none: "failed", words: "ready" });
    expect(await at.said("mcp__words_say", { word: "tree" })).toBe("said tree");
  }, 60_000);

  test("a stopped call ends at its server, one that is cut off fails with a sentence, and the next runs", async () => {
    const notes = join(await mkdtemp(join(tmpdir(), "mcp-notes-")), "notes");
    const at = await person({ words: local({ NOTES: notes }) });
    await at.program.tools(at.folder, null, at.chat);
    const stop = new AbortController();
    const stopped = at.call("mcp__words_wait", {}, stop.signal);
    const noted = async (what: string) => {
      await until(async () => (await readFile(notes, "utf8")).includes(what));
    };
    await noted("called wait");
    stop.abort();
    expect(stopped).rejects.toThrow();
    await noted("cancelled");

    // The server dies in a call: a sentence, and it is there again.
    expect((await at.call("mcp__words_die")).isError).toBe(true);
    expect(await at.said("mcp__words_say", { word: "again" })).toBe("said again");

    // The process dies in a call.
    const cut = at.said("mcp__words_wait");
    await Bun.sleep(300);
    Bun.spawnSync(["pkill", "-9", "-f", "__omp_app_mcp"]);
    expect(await cut).toBe(CUT_OFF);
    expect(await at.said("mcp__words_say", { word: "anew" })).toBe("said anew");
  }, 60_000);

  test("signs in once for all chats, renews the token that ran out, and says when it wants a sign-in again", async () => {
    const web = webServer({ lastsS: 2 });
    ends.push(web.close);
    const at = await person({ web: { type: "http", url: web.url } });
    const first = await at.program.tools(at.folder, null, at.chat);
    expect(states(first)).toEqual({ web: "signed_out" });

    const { page } = await at.program.signIn(at.folder, { name: "web", step: "begin" }, at.chat);
    // The browser on this computer, which ends at the program that waits for it.
    await fetch(page?.url ?? "");
    const { status } = await at.program.signIn(at.folder, { name: "web", step: "finish" }, at.chat);
    expect(status).toBe("connected");
    const listing = await at.program.tools(at.folder, first.version, at.chat);
    expect(JSON.stringify(listing)).not.toContain("made-access");
    expect(await at.said("mcp__web_ask", { word: "one" })).toBe("asked one");
    await Bun.sleep(2_500);
    expect(await at.said("mcp__web_ask", { word: "two" })).toBe("asked two");
    expect(web.seen.renewed).toBeGreaterThan(0);

    web.revoke();
    await Bun.sleep(2_500);
    expect((await at.call("mcp__web_ask", { word: "three" })).isError).toBe(true);
    let now = listing;
    while (states(now).web !== "signed_out")
      now = await at.program.tools(at.folder, now.version, at.chat);
  }, 60_000);

  test("a chat behind an agent's wall gets none of the person's servers, whatever it asks for", async () => {
    const at = await person({ words: local() }, { withheld: () => true });
    expect((await at.program.tools(at.folder, null, at.chat)).tools).toEqual([]);
    expect(await at.said("mcp__words_say", { word: "tree" })).toContain("no MCP servers");
    await expect(
      at.program.signIn(at.folder, { name: "words", step: "begin" }, at.chat),
    ).rejects.toThrow("no MCP servers");
  });

  test("ends, and its servers with it, some time after the last chat has gone", async () => {
    const at = await person({ words: local() }, { idleMs: 200 });
    const chat = new AbortController();
    await at.program.tools(at.folder, null, chat.signal);
    const alive = () =>
      Bun.spawnSync(["pgrep", "-f", "__omp_app_mcp|mcp-server.ts"]).stdout.toString() !== "";
    expect(alive()).toBe(true);
    chat.abort();
    await until(() => !alive());
  }, 20_000);
});
