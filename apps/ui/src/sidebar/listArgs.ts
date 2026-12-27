import type { AppClient } from "@omp-app/client";
import type { SessionFile, SessionListResult } from "@omp-app/contracts";
import { naming } from "../chat/harness";

/** What a list's asks go by: what the server can do, and whose chats it runs. */
export type ListServer = Pick<AppClient, "hasCapability" | "harnesses">;

/**
 * Asks for a folder's chats without their subagents, which no list shows: they were most of an answer read again after
 * every turn. A server from before it can leave them out sends them. Where the server runs others' chats than omp's, for
 * those too, each named.
 */
export const listArgs = (
  client: ListServer,
): { withoutSubagents?: true } & ReturnType<typeof naming> => ({
  ...(client.hasCapability("host.sessions-without-subagents") ? { withoutSubagents: true } : {}),
  ...naming(client),
});

/**
 * Asks for the first page of a folder's list: its newest chats, and its pinned ones however old they are. Pinned chats
 * older than the page were missing from Pinned (2 of 12 showed, 2026-12-25). A server from before it can add them does not.
 */
export const firstPageArgs = (
  client: ListServer,
): ReturnType<typeof listArgs> & { withPinned?: true } => ({
  ...listArgs(client),
  ...(client.hasCapability("host.sessions-with-pinned") ? { withPinned: true } : {}),
});

/** The chats a list shows: those of its first page, then the pinned ones older than it. */
export const chatsOf = (
  listed: Pick<SessionListResult, "sessions" | "pinned">,
): readonly SessionFile[] =>
  listed.pinned === undefined ? listed.sessions : [...listed.sessions, ...listed.pinned];
