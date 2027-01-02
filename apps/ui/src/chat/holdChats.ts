import type { AppClient } from "@omp-app/client";
import { ChatSessionPort, type RunningChat } from "@omp-app/contracts";
import { useState } from "react";
import { offerUndo } from "../undoOffer";

/** The chats a press would pause, or with `paused` false resume: those that are not so yet. */
const toHold = (chats: readonly RunningChat[], paused: boolean): readonly RunningChat[] =>
  chats.filter((chat) => (chat.state === "paused") !== paused);

/** What the one button over several chats does now: pause while any of them is not paused, resume once all are. */
export const nextHold = (chats: readonly RunningChat[]): "pause" | "resume" =>
  toHold(chats, true).length > 0 ? "pause" : "resume";

/** That button's words, over all chats or over a provider's. */
export const holdLabel = (next: "pause" | "resume", ofProvider: boolean): string =>
  ofProvider
    ? next === "pause"
      ? "Pause chats"
      : "Resume chats"
    : next === "pause"
      ? "Pause all"
      : "Resume all";

/**
 * Pauses or resumes several running chats at once (omp's `/pause` in each) and offers Undo. Only the chats that change
 * are named to the server, so that Undo never touches one the person paused before.
 */
export async function holdChats(
  client: AppClient,
  chats: readonly RunningChat[],
  paused: boolean,
): Promise<void> {
  const session = client.port(ChatSessionPort);
  const threadIds = toHold(chats, paused).map((chat) => chat.threadId);
  if (threadIds.length === 0)
    throw new Error(paused ? "No chats are running." : "No chats are paused.");
  const { chats: count } = await session.pauseAll({ paused, threadIds });
  if (count === 0) throw new Error("The chats did not respond. Try again.");
  offerUndo(`${count} ${count === 1 ? "chat" : "chats"} ${paused ? "paused" : "resumed"}`, () =>
    session.pauseAll({ paused: !paused, threadIds }),
  );
}

/** `holdChats` for a button: `busy` from its press until the answer, and what went wrong. */
export function useHoldChats(
  client: AppClient,
  chats: readonly RunningChat[],
): {
  readonly next: "pause" | "resume";
  readonly busy: boolean;
  readonly problem: string | null;
  readonly press: () => void;
} {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const next = nextHold(chats);
  return {
    next,
    busy,
    problem,
    press: () => {
      setBusy(true);
      setProblem(null);
      holdChats(client, chats, next === "pause")
        .catch((failure: unknown) =>
          setProblem(failure instanceof Error ? failure.message : String(failure)),
        )
        .finally(() => setBusy(false));
    },
  };
}
