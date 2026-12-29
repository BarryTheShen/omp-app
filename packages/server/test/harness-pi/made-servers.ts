/** The person's MCP servers as a chat's program hears of them, made up: what the server would answer it. */
import type {
  HostRequest,
  McpListing,
  McpServerTools,
  McpTool,
  ToolCallAnswer,
} from "@omp-app/contracts/chat-host";

export const server = (
  name: string,
  state: McpServerTools["state"] = "ready",
  about?: string,
): McpServerTools => ({
  name,
  prefix: `mcp__${name}_`,
  state,
  transport: "stdio",
  scope: "user",
  ...(about === undefined ? {} : { about }),
});

export const tool = (of: string, does: string, description = `Does ${does}`): McpTool => ({
  name: `mcp__${of}_${does}`,
  label: `${of}/${does}`,
  description,
  parameters: { type: "object", properties: { word: { type: "string" } }, required: ["word"] },
  server: of,
});

type Listed = Pick<McpListing, "servers" | "tools">;

export class MadeServers {
  readonly calls: { readonly id: string; readonly tool: string; readonly arguments: object }[] = [];
  /** The calls the chat gave up, by their requests. */
  readonly stopped: string[] = [];
  /** How often the chat has asked for them. */
  asked = 0;
  #listing: McpListing;
  #next = Promise.withResolvers<void>();
  readonly #call: (word: string) => ToolCallAnswer | Promise<ToolCallAnswer>;

  constructor(
    listed: Listed,
    call: (word: string) => ToolCallAnswer | Promise<ToolCallAnswer> = (word) => ({
      content: [{ type: "text", text: `did ${word}` }],
    }),
  ) {
    this.#listing = { version: "1", ...listed };
    this.#call = call;
  }

  set(listed: Listed): void {
    this.#listing = { version: `${Number(this.#listing.version) + 1}`, ...listed };
    this.#next.resolve();
    this.#next = Promise.withResolvers();
  }

  async answer({ id, method, params }: HostRequest): Promise<unknown> {
    if (method === "app.mcp_tools") {
      this.asked++;
      if (params.known === this.#listing.version) await this.#next.promise;
      return this.#listing;
    }
    if (method !== "app.mcp_call") throw new Error("Not made up.");
    this.calls.push({ id, tool: params.tool, arguments: params.arguments });
    return this.#call(String(params.arguments.word));
  }
}
