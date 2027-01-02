import type { MCPManager } from "@oh-my-pi/pi-coding-agent/mcp/manager";

/** How long a server that is connecting may take. */
const CONNECTING_MS = 20_000;
/** How long one that is not connected may take to begin anew. */
const GONE_MS = 2_000;
const LOOK_MS = 50;

/**
 * How an MCP server stands once a sign-in to it is over. omp answers as soon as its own reconnect has ended, but another
 * chat's program on the same server takes up the new sign-in too, and each has the other connect once more (omp 19.9.1,
 * `mcp/host/`): asked in that moment, a server that works was "connecting", or not connected at all.
 */
export async function settledConnection(
  manager: Pick<MCPManager, "getConnectionStatus">,
  name: string,
  { connectingMs = CONNECTING_MS, goneMs = GONE_MS } = {},
): Promise<ReturnType<MCPManager["getConnectionStatus"]>> {
  const from = performance.now();
  for (;;) {
    const status = manager.getConnectionStatus(name);
    if (status === "connected") return status;
    if (performance.now() - from >= (status === "connecting" ? connectingMs : goneMs))
      return status;
    await Bun.sleep(LOOK_MS);
  }
}
