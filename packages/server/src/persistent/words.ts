import type { LeaveNoticeParams } from "@omp-app/contracts/chat-host";

/** The source of the line in a chat that says what it is now. */
export const PERSISTENT_NOTICE_SOURCE = "persistent";

type Said = Pick<LeaveNoticeParams, "source" | "text">;

/** What a chat reads, and the person in it, once it is a persistent agent or a normal chat again; `by`: whose doing. */
export function markWords(persistent: boolean, by: "user" | "chat"): Said {
  const text =
    by === "chat"
      ? persistent
        ? "This chat is now a persistent agent, by its own choice. It is listed under Agents."
        : "This chat is now a normal chat again, by its own choice."
      : persistent
        ? "The user made this chat a persistent agent: its work goes on for good, and it stands under Agents in their chat list. Once that work has ended you may make it a normal chat again (persistent_agent)."
        : "The user made this chat a normal chat again.";
  return { source: PERSISTENT_NOTICE_SOURCE, text };
}

/** What the chat that switched itself gets as its tool's answer. */
export function markAnswer(persistent: boolean, changed: boolean): string {
  if (!changed)
    return persistent
      ? "This chat is a persistent agent already."
      : "This chat is a normal chat already.";
  return persistent
    ? "This chat is a persistent agent now: it stands under Agents in the user's chat list."
    : "This chat is a normal chat again.";
}
