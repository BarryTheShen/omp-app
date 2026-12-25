import type { SessionFile, ThreadId } from "@omp-app/contracts";
import type { Press } from "../pressed";

/** A chat's name as the list shows it: the name it was given, else its first message. */
export const titleOf = (session: SessionFile): string =>
  session.displayTitle ?? session.title ?? session.firstPrompt ?? "Untitled chat";

/** The chats with the names just given to them, while the server saves those. */
export function withNames(
  sessions: readonly SessionFile[],
  given: readonly Press<ThreadId, string>[],
): readonly SessionFile[] {
  if (given.length === 0) return sessions;
  const names = new Map(given.map(({ on, as }) => [on, as]));
  return sessions.map((session) => {
    const displayTitle = names.get(session.id);
    return displayTitle === undefined ? session : { ...session, displayTitle };
  });
}
