/** What Settings → Tools says of omp's MCP servers, shared by the web and iPhone apps. No React, no DOM. */
import type { McpCommandServerSummary } from "@omp-app/contracts";
import type { McpReauthResult } from "@omp-app/contracts/chat-host";

/** How a server's state in the open chat reads. omp's `/mcp list` says only "configured" for a server that is on: its switch says that already. */
export const MCP_STATUS_WORDS: Readonly<Record<McpCommandServerSummary["status"], string | null>> =
  {
    configured: null,
    connecting: "connecting",
    ready: "connected",
    error: "failed",
    disabled: "off",
  };

/** How omp reaches a server, in a word. */
export const MCP_KIND_WORDS = { stdio: "Command", http: "HTTP", sse: "SSE" } as const;

/** What a sign-in ended with, by the server's connection after it. */
export function signedInWords(name: string, status: McpReauthResult["status"]): string {
  if (status === "connected") return `Signed in to ${name} again. The server is connected.`;
  if (status === "connecting") return `Signed in to ${name} again. The server is connecting.`;
  return `Signed in to ${name} again.`;
}

/** `/mcp` commands take no spaces in a name (`McpCommandServerName`); omp's files do. */
export const commandable = (name: string): boolean => !name.includes(" ");
