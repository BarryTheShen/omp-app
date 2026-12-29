/**
 * The tools of the person's MCP servers as pi's own, by omp's names for them. pi's model is not told of them one by one, as
 * a hundred would fill every request: its instructions name the servers, a line each, and `tool_search` finds a tool and
 * declares it from then on. A chat's requests so begin the same whenever a server comes or goes.
 *
 * What there is changes for pi only between its runs (`take`), and only by what is known: the tools and the words of a
 * server that is just starting, or does not answer, stay as the chat had them. A chat that goes on from its file therefore
 * asks its model the same as before, whichever of its servers is up again by then.
 */
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { getCurrentSystemMessage, getCurrentTools } from "@earendil-works/pi-ai";
import {
  createToolSearchExtension,
  type ExtensionAPI,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { limitMcpContent, normalizeMcpInputSchema } from "@earendil-works/pi-mcp";
import { type McpListing, type McpTool, mcpSignedOutWords } from "@omp-app/contracts/chat-host";
import type { ChatFile } from "../../chat-program/chat-file";
import type { McpServers } from "../../chat-program/mcp";
import type { Secrets } from "../../chat-program/secrets";

const SEARCH = "tool_search";
/** The part of the instructions that names the servers. */
const SECTION = "mcp_servers";
const INTRO = `The person's MCP servers. Their tools are not declared to you: find the ones you need with \`${SEARCH}\`.`;
const WANTS_SIGN_IN = "(the person has to sign in to it first)";
/** With which the names of all their tools begin. */
const THEIRS = "mcp__";

interface OfTheChat {
  readonly servers: McpServers;
  readonly file: () => ChatFile;
  readonly hidden: Secrets["hidden"];
  readonly notice: (message: string) => void;
}

export class McpTools {
  readonly #chat: OfTheChat;
  #pi: ExtensionAPI | undefined;
  /** By name, as pi has them. */
  #tools: ReadonlyMap<string, McpTool> = new Map();
  /** What the instructions say of each server. */
  #lines: ReadonlyMap<string, string> = new Map();
  #taken: McpListing | undefined;

  constructor(chat: OfTheChat) {
    this.#chat = chat;
  }

  /** Gives them to a session of pi's; the one before, if there was one, is over. */
  register(pi: ExtensionAPI): void {
    this.#pi = pi;
    createToolSearchExtension()(pi);
    // What the chat was told before this program was started, or this session of pi's.
    pi.on("session_start", (_event, { sessionManager }) => {
      const said = sessionManager.buildSessionProjection().messages;
      const before = getCurrentTools(said).filter(({ name }) => name.startsWith(THEIRS));
      this.#tools = new Map(
        before.map(({ name, description, parameters }) => [
          name,
          {
            name,
            label: name,
            description,
            parameters: parameters as unknown as McpTool["parameters"],
            server: "",
          },
        ]),
      );
      for (const tool of this.#tools.values()) pi.registerTool(this.#definition(tool));
      this.#lines = linesOf(getCurrentSystemMessage(said)?.sections?.[SECTION] ?? "");
      this.#taken = undefined;
    });
    pi.on("before_agent_start", ({ systemPromptOptions: { sections } }) => {
      if (this.#lines.size > 0) sections[SECTION] = [INTRO, ...this.#lines.values()].join("\n");
      else delete sections[SECTION];
    });
  }

  /** Takes in what has changed; to be called as a run begins. */
  async take(signal: AbortSignal): Promise<void> {
    const { servers, notice } = this.#chat;
    await servers.heard(signal);
    const listing = servers.listing;
    const pi = this.#pi;
    if (listing === undefined || listing === this.#taken || pi === undefined) return;
    this.#taken = listing;
    const unsettled = listing.servers.filter(({ state }) => state !== "ready");
    const kept = [...this.#tools.values()].filter(({ name }) =>
      unsettled.some(({ prefix }) => name.startsWith(prefix)),
    );
    const tools = new Map([...kept, ...listing.tools].map((tool) => [tool.name, tool]));
    for (const [name, tool] of this.#tools)
      if (!tools.has(name)) pi.registerTool({ ...this.#definition(tool), exposure: "hidden" });
    for (const [name, tool] of tools)
      if (!Bun.deepEquals(tool, this.#tools.get(name))) pi.registerTool(this.#definition(tool));
    this.#tools = tools;

    const before = this.#lines;
    this.#lines = new Map(
      listing.servers.map(({ name, state, about }) => {
        const head = `- ${name}`;
        const known = about === undefined ? undefined : `${head}: ${about}`;
        const old = before.get(name);
        if (state === "signed_out") return [name, `${head} ${WANTS_SIGN_IN}`];
        if (state === "ready" || old === undefined) return [name, known ?? head];
        return [name, old];
      }),
    );
    // Said once: what the chat was told stands in its instructions, also after a new start.
    for (const { name, state } of listing.servers)
      if (state === "signed_out" && before.get(name) !== this.#lines.get(name))
        notice(mcpSignedOutWords(name));
    const active = pi.getActiveTools();
    if (this.#lines.size > 0 && !active.includes(SEARCH)) pi.setActiveTools([...active, SEARCH]);
  }

  #definition({ name, label, description, parameters, server }: McpTool): ToolDefinition {
    const { servers, hidden } = this.#chat;
    return {
      name,
      label,
      description,
      parameters: normalizeMcpInputSchema(parameters) as ToolDefinition["parameters"],
      exposure: "deferred",
      ...(server === "" ? {} : { namespace: { name: server } }),
      execute: async (toolCallId, given, signal) => {
        const { content, details, isError } = await servers.call(
          { toolCallId, tool: name, arguments: given as Record<string, unknown> },
          signal,
        );
        // Without the saved secrets before it is cut: half of one would not be known for what it is.
        const limited = await limitMcpContent(hidden(content), this.#save);
        return {
          content: limited.content,
          details: {
            ...(details as object | undefined),
            ...(limited.fullOutputPath === undefined
              ? {}
              : { fullOutputPath: limited.fullOutputPath }),
          },
          ...(isError === true ? { isError } : {}),
        };
      },
    };
  }

  /** Keeps the whole of a long result beside the chat's file. */
  readonly #save = async (data: string | Uint8Array, extension: string): Promise<string> => {
    const folder = join(this.#chat.file().helpers, "mcp-output");
    await mkdir(folder, { recursive: true });
    const path = join(folder, `${randomUUID()}${extension}`);
    await writeFile(path, data, { mode: 0o600 });
    return path;
  };
}

/** The servers' lines of the instructions, by their names. */
function linesOf(section: string): Map<string, string> {
  const lines = section.split("\n").filter((line) => line.startsWith("- "));
  return new Map(
    lines.map((line) => {
      const head = line.slice(2).replace(` ${WANTS_SIGN_IN}`, "");
      return [head.split(": ", 1)[0] ?? head, line];
    }),
  );
}
