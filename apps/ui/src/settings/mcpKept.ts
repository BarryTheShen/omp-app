/**
 * omp's MCP servers in a folder as they were read last. This page keeps them whole; the device keeps each server's row as
 * it shows, for a page that has not read them yet, with nothing an argument, an address or a header may hold a key in.
 */
import { type FolderPath, McpConfigListResult, type McpConfigServer } from "@omp-app/contracts";
import { checkedBy, FOLDERS_KEPT, lastSeenOf } from "../lastSeen";
import { reachWords } from "./mcpForm";

const read = new Map<FolderPath, readonly McpConfigServer[]>();
const rows = lastSeenOf<McpConfigListResult>(
  "mcp-rows",
  FOLDERS_KEPT,
  checkedBy(McpConfigListResult),
);

/** A server as its row shows it (`reachWords` masks what names a secret, and leaves an address its origin). */
function rowOf({ config, ...server }: McpConfigServer): McpConfigServer {
  const reach = reachWords(config).slice(0, 1_024);
  return {
    ...server,
    config: {
      type: config.type,
      ...(config.enabled === undefined ? {} : { enabled: config.enabled }),
      ...(reach === "" ? {} : config.type === "stdio" ? { command: reach } : { url: reach }),
    },
  };
}

/** The servers to show before they are read, and whether they are whole: only then can they be changed from there. */
export function lastMcpServers(folder: FolderPath): {
  readonly servers: readonly McpConfigServer[] | null;
  readonly whole: boolean;
} {
  return {
    servers: read.get(folder) ?? rows(folder).get()?.servers ?? null,
    whole: read.has(folder),
  };
}

export function keepMcpServers(folder: FolderPath, servers: readonly McpConfigServer[]): void {
  read.set(folder, servers);
  rows(folder).set({ servers: servers.map(rowOf) });
}
