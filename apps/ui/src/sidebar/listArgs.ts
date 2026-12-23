import type { AppClient } from "@omp-app/client";

/**
 * Asks for a folder's chats without their subagents, which no list shows: they were most of an answer read again after
 * every turn. A server from before it can leave them out sends them.
 */
export const listArgs = (client: AppClient): { withoutSubagents?: true } =>
  client.hasCapability("host.sessions-without-subagents") ? { withoutSubagents: true } : {};
