import type { AppClient } from "@omp-app/client";
import { AppFailure, type SessionFilePath, SessionFileStore } from "@omp-app/contracts";
import { endedAgent, type KnownAgent } from "./endedAgent";

/** How many of a chat's ended agents are read as it opens; all of them once they are wanted (`readEnded`). */
export const NEWEST_AGENTS = 20;

/**
 * The subagents whose transcripts beside the chat's file record an end; none before omp has written the file. The newest
 * ones and how many more there are, until `all` are wanted: a chat may have hundreds.
 */
export async function readEnded(
  client: AppClient,
  sessionFile: SessionFilePath | null,
  all: boolean,
): Promise<{ readonly agents: readonly KnownAgent[]; readonly unread: number }> {
  if (sessionFile === null) return { agents: [], unread: 0 };
  const store = client.port(SessionFileStore);
  const some = client.hasCapability("host.helpers");
  try {
    // The names that are still known come with the newest only.
    const [newest, whole] = await Promise.all([
      some ? store.listSubagents({ sessionFile, newest: NEWEST_AGENTS }) : null,
      some && !all ? null : store.listSubagents({ sessionFile }),
    ]);
    const read = new Map(
      [...(whole?.transcripts ?? []), ...(newest?.transcripts ?? [])].map((each) => [
        each.agentId,
        each,
      ]),
    );
    return {
      agents: [...read.values()].flatMap(endedAgent),
      unread: whole !== null ? 0 : Math.max(0, (newest?.total ?? 0) - read.size),
    };
  } catch (failure) {
    if (failure instanceof AppFailure && failure.appError.code === "not_found")
      return { agents: [], unread: 0 };
    throw failure;
  }
}

/** Why a finished subagent could not be woken: the chat's omp may still be the one from before the server's update. */
export const wakeFailure = (failure: unknown): unknown =>
  failure instanceof AppFailure && failure.appError.omp?.code === "unknown_method"
    ? new Error(
        "this chat runs a version from before the app's last update and cannot do it yet. It is renewed once the chat rests.",
      )
    : failure;
