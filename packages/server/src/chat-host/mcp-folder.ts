/**
 * The MCP servers of one folder, as omp finds and runs them for a chat there (`createAgentSession`, omp 19.8 `sdk.ts`): the
 * same files, switches and allow-list, the servers its own tools take the place of left out, the same sign-ins and their
 * renewal, and its daemon's shared servers.
 *
 * They are read again as a chat asks for them and after a change in Settings. A server that stands as it stood goes on, with
 * the calls under way in it; one that is gone, off or set up differently is ended, a new one started.
 */

import { reset as forgetReadFiles } from "@oh-my-pi/pi-coding-agent/capability";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { cfgEvalJs, cfgEvalPy } from "@oh-my-pi/pi-coding-agent/eval/settings";
import type { CustomToolContext } from "@oh-my-pi/pi-coding-agent/extensibility/custom-tools/types";
import { cfgExtensions } from "@oh-my-pi/pi-coding-agent/extensibility/settings";
import {
  loadAllMCPConfigs,
  shouldFilterBrowserMCPForPrelude,
} from "@oh-my-pi/pi-coding-agent/mcp/config";
import { holdSharedMcp } from "@oh-my-pi/pi-coding-agent/mcp/host/access";
import { MCPManager } from "@oh-my-pi/pi-coding-agent/mcp/manager";
import { analyzeAuthError } from "@oh-my-pi/pi-coding-agent/mcp/oauth-discovery";
import {
  cfgMcpAllowedServers,
  cfgMcpEnableProjectConfig,
  cfgMcpIdleStopMinutes,
  cfgMcpShared,
  cfgMcpStartupTimeoutMs,
} from "@oh-my-pi/pi-coding-agent/mcp/settings";
import { deduplicateMCPToolsByName } from "@oh-my-pi/pi-coding-agent/mcp/tool-bridge";
import { mcpToolNameParts } from "@oh-my-pi/pi-coding-agent/mcp/tool-names";
import { resolveMCPTransformContext } from "@oh-my-pi/pi-coding-agent/mcp/transforms";
import type { MCPServerConfig } from "@oh-my-pi/pi-coding-agent/mcp/types";
import type { AuthStorage } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import { cfgBrowserEnabled } from "@oh-my-pi/pi-coding-agent/tools/browser/settings";
import type {
  McpCallRequest,
  McpListing,
  McpServerTools,
  ToolCallAnswer,
} from "@omp-app/contracts/chat-host";
import { settledConnection } from "./mcp-standing";

/** How long whoever asks waits for the servers that are being started: as long as omp's chats do (`sdk.ts`). */
const START_MS = 1_500;
/** How long a call waits for its server, which may have to be started again. */
const CALL_START_MS = 20_000;
/** Changes that come together are told as one. */
const TELL_MS = 50;
const ABOUT_LENGTH = 200;
/** How omp ends its words on a sign-in that cannot be renewed (`mcp/errors.ts`): as text it has no other sign of it. */
const OVER = "; log in again";

/** Whether servers are omp's daemon's is one choice for the whole process, as in omp: the newest settings make it. */
let sharing: ReturnType<typeof holdSharedMcp> | undefined;

export class McpFolder {
  readonly #folder: string;
  readonly #auth: AuthStorage;
  readonly #tell: (listing: McpListing) => void;
  #manager: MCPManager | undefined;
  #settings!: Settings;
  #configs: Readonly<Record<string, MCPServerConfig>> = {};
  /** The servers that want a sign-in. */
  readonly #signedOut = new Set<string>();
  /** The last reading, and the one that is still to begin: whoever asks meanwhile shares it. */
  #last: Promise<void> = Promise.resolve();
  #next: Promise<void> | undefined;
  #told: string | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;

  /** `tell`: hears each change of the servers. */
  constructor(folder: string, auth: AuthStorage, tell: (listing: McpListing) => void) {
    this.#folder = folder;
    this.#auth = auth;
    this.#tell = tell;
  }

  get settings(): Settings {
    return this.#settings;
  }

  /** The servers as they are now; those that do not answer in time are still starting. */
  async look(): Promise<McpListing> {
    await this.reread();
    await this.#manager?.waitForStartup(START_MS);
    const listing = this.#listing();
    this.#told = listing.version;
    return listing;
  }

  reread(): Promise<void> {
    if (this.#next !== undefined) return this.#next;
    const next = this.#last.then(() => {
      this.#next = undefined;
      return this.#read();
    });
    this.#next = next;
    this.#last = next.catch(() => undefined);
    return next;
  }

  /** After a sign-in: the server is reached with it. */
  async signedIn(name: string): Promise<ReturnType<MCPManager["getConnectionStatus"]>> {
    this.#signedOut.add(name);
    await this.reread();
    await this.#manager?.waitForStartup(CALL_START_MS);
    return this.#manager === undefined ? "disconnected" : settledConnection(this.#manager, name);
  }

  async manager(): Promise<MCPManager> {
    if (this.#manager === undefined) await this.reread();
    return this.#manager as MCPManager;
  }

  async call(
    { tool, toolCallId, arguments: given }: McpCallRequest,
    beside: string,
    signal: AbortSignal,
  ): Promise<ToolCallAnswer> {
    const manager = await this.manager();
    const find = () =>
      manager.getTools().find(({ name, mcpServerName = "" }) => {
        return name === tool && mcpServerName in this.#configs;
      });
    if (find() === undefined) await manager.waitForStartup(CALL_START_MS);
    signal.throwIfAborted();
    const found = find();
    if (found === undefined)
      return failed(
        `The tool ${tool} is not there: its MCP server is off, was removed or does not answer.`,
      );
    // What omp's tool reads of a chat: where it works, and where files of its own go.
    const context = {
      sessionManager: { getArtifactsDir: () => beside, getCwd: () => this.#folder },
      settings: this.#settings,
    } as unknown as CustomToolContext;
    const { content, details, isError } = await found.execute(
      toolCallId,
      given,
      undefined,
      context,
      signal,
    );
    const { serverName = "", mcpToolName, rawContent } = details ?? {};
    // The server itself said nothing: it was not reached, or let nobody in.
    if (
      isError === true &&
      rawContent === undefined &&
      this.#wantsSignIn(serverName, textOf(content))
    ) {
      this.#signedOut.add(serverName);
      this.#changed();
    }
    return {
      content: content as ToolCallAnswer["content"],
      // Not what else omp keeps: the whole result once more, and what the server added for its own programs.
      details: { serverName, mcpToolName },
      ...(isError === true ? { isError } : {}),
    };
  }

  async close(): Promise<void> {
    clearTimeout(this.#timer);
    await this.#last;
    await this.#manager?.disconnectAll();
  }

  async #read(): Promise<void> {
    forgetReadFiles();
    const settings = await Settings.loadReadOnly({ cwd: this.#folder });
    this.#settings = settings;
    sharing?.release();
    sharing = holdSharedMcp(cfgMcpShared.get(settings));
    const evalActive = cfgEvalPy.get(settings) || cfgEvalJs.get(settings);
    const { configs, sources } = await loadAllMCPConfigs(this.#folder, {
      settings,
      authStorage: this.#auth,
      enableProjectConfig: cfgMcpEnableProjectConfig.get(settings),
      allowedServers: cfgMcpAllowedServers.get(settings),
      extensionRoots: {
        explicit: [],
        mode: "merge",
        configured: cfgExtensions.get(settings),
        configuredLevel: settings.extensionsSourceLevel(),
      },
      filterExa: true,
      filterBrowser: shouldFilterBrowserMCPForPrelude({
        restrictToolNames: false,
        browserEnabled: cfgBrowserEnabled.get(settings),
        evalRegistered: evalActive,
        evalActive,
      }),
      builtinTransforms: resolveMCPTransformContext(settings, { evalActive }),
    });
    this.#manager ??= this.#open(cfgMcpIdleStopMinutes.get(settings));
    const manager = this.#manager;
    for (const [name, config] of Object.entries(this.#configs)) {
      if (Bun.deepEquals(config, configs[name])) continue;
      this.#signedOut.delete(name);
      await manager.disconnectServer(name);
    }
    this.#configs = configs;
    await manager.connectServers(configs, sources, undefined, cfgMcpStartupTimeoutMs.get(settings));
    // Reached once and lost, or reached without the sign-in it wants, which may be there by now.
    for (const name of Object.keys(configs))
      if (
        manager.getConnection(name) !== undefined &&
        (this.#signedOut.has(name) || manager.getConnectionStatus(name) === "disconnected")
      )
        void manager.reconnectServer(name, { manual: this.#signedOut.has(name) }).catch(() => null);
    this.#changed();
  }

  #open(idleMinutes: number): MCPManager {
    const manager = new MCPManager(this.#folder, undefined, idleMinutes * 60_000);
    manager.setAuthStorage(this.#auth);
    manager.addConnectionStatusListener((event) => {
      if (event.type === "failed" && this.#wantsSignIn(event.serverName, event.error))
        this.#signedOut.add(event.serverName);
      else if (event.type === "connected")
        if (event.warning === undefined)
          // Reached, but its sign-in could not be used.
          this.#signedOut.delete(event.serverName);
        else this.#signedOut.add(event.serverName);
      this.#changed();
    });
    manager.setOnToolsChanged(() => this.#changed());
    return manager;
  }

  /** Only a server reached over the network can be signed in to. */
  #wantsSignIn(name: string, error: string): boolean {
    const config = this.#configs[name];
    return (
      (config?.type === "http" || config?.type === "sse") &&
      (error.includes(OVER) || analyzeAuthError(new Error(error), config.url).requiresAuth)
    );
  }

  #changed(): void {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      const listing = this.#listing();
      if (listing.version === this.#told) return;
      this.#told = listing.version;
      this.#tell(listing);
    }, TELL_MS);
  }

  #listing(): McpListing {
    const manager = this.#manager;
    const names = Object.keys(this.#configs).sort();
    const instructions = manager?.getServerInstructions();
    const servers = names.map((name): McpServerTools => {
      const about = instructions?.get(name)?.replace(/\s+/g, " ").trim();
      return {
        name,
        prefix: `mcp__${mcpToolNameParts(name, "").server}_`,
        state: this.#stateOf(name),
        transport: this.#configs[name]?.type ?? "stdio",
        scope: manager?.getSource(name)?.level === "project" ? "project" : "user",
        ...(about ? { about: shortened(about) } : {}),
      };
    });
    const tools = deduplicateMCPToolsByName(manager?.getTools() ?? []).flatMap((tool) => {
      const { name, label = name, description, parameters, mcpServerName: server = "" } = tool;
      return names.includes(server)
        ? [{ name, label, description, parameters: parameters as Record<string, unknown>, server }]
        : [];
    });
    return { version: Bun.hash(JSON.stringify([servers, tools])).toString(36), servers, tools };
  }

  #stateOf(name: string): McpServerTools["state"] {
    if (this.#signedOut.has(name)) return "signed_out";
    const status = this.#manager?.getConnectionStatus(name);
    return status === "connected" ? "ready" : status === "connecting" ? "starting" : "failed";
  }
}

export const failed = (text: string): ToolCallAnswer => ({
  content: [{ type: "text", text }],
  isError: true,
});

const textOf = (content: readonly { type: string; text?: string }[]): string =>
  content.map(({ text = "" }) => text).join("\n");

const shortened = (text: string): string =>
  text.length <= ABOUT_LENGTH ? text : `${text.slice(0, ABOUT_LENGTH - 1).trimEnd()}…`;
