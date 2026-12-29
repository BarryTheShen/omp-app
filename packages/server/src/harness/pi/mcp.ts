/**
 * The MCP servers a chat may use, chosen in the app: pi's own list of them (`mcp.json`, the person's and the folder's) is
 * not read. MCP is part of pi's terminal program, not of its SDK, so it comes as a plugin of pi's own.
 */
import { join } from "node:path";
import {
  createMcpExtension,
  type InlineExtension,
  type McpServerConfig,
} from "@earendil-works/pi-coding-agent";
import { PI_FOLDER } from "./environment";

/** By name. */
export type McpServers = Readonly<Record<string, McpServerConfig>>;

export function mcp(servers: McpServers): InlineExtension {
  return {
    name: "mcp",
    factory: createMcpExtension({
      loadConfig: () => ({
        servers: Object.entries(servers).map(([name, config]) => ({
          name,
          // Offered to the model as they are; else it reaches them only by writing programs.
          config: { exposure: "direct", ...config },
          source: "omp-app",
        })),
        autoEnableCodemode: false,
        errors: [],
      }),
      updateConfig: () => undefined,
      openUrl: () => undefined,
      logPath: join(PI_FOLDER, "mcp.log"),
    }),
  };
}
