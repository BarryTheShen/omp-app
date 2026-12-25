import type { AppClient } from "@omp-app/client";
import { ChatSessionPort, type RunningChat, type ThreadId } from "@omp-app/contracts";
import { useState } from "react";
import { usePresses } from "../useAtPress";
import { problemWords } from "./problems";

const LATER = "Pausing from here comes with the next server update.";

/**
 * Pauses and continues running chats from the dashboard, as `/pause` does: through the chat's own requests, opened for the
 * call as a tab opens it, and let go after. `stateOf` says what a chat does with what was pressed on it at once.
 */
export function useChatHold(client: AppClient): {
  readonly stateOf: (chat: RunningChat) => RunningChat["state"];
  readonly hold: (threadId: ThreadId, state: "paused" | "working") => void;
  readonly problem: string | null;
} {
  const [pressed, presses] = usePresses<ThreadId, "paused" | "working">();
  const [problem, setProblem] = useState<string | null>(null);
  return {
    problem,
    stateOf: (chat) => {
      const as = presses.findLast(({ on }) => on === chat.threadId)?.as;
      // Continued, it is what the server says of it: working, or idle.
      return as === "paused" || (as === "working" && chat.state === "paused") ? as : chat.state;
    },
    hold: (threadId, state) => {
      const session = client.port(ChatSessionPort);
      const method = state === "paused" ? "pause" : "resume";
      setProblem(null);
      pressed
        .press(threadId, state, async () => {
          await session.open({ threadId });
          try {
            await session.request({ threadId, method, params: {} });
          } finally {
            await session.close({ threadId }).catch(() => undefined);
          }
        })
        .catch((failure: unknown) =>
          setProblem(problemWords(failure, LATER, method === "pause" ? "pause it" : "continue it")),
        );
    },
  };
}
