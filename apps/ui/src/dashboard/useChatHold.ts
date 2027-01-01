import type { AppClient } from "@omp-app/client";
import { ChatSessionPort, type RunningChat, type ThreadId } from "@omp-app/contracts";
import { useState } from "react";
import { usePresses } from "../useAtPress";
import { problemWords } from "./problems";
import { STATE_WORDS } from "./words";

const LATER = "This server cannot pause chats from here yet. Update the server.";

/**
 * Pauses and continues running chats from the dashboard, as `/pause` does: through the chat's own requests, opened for the
 * call as a tab opens it, and let go after. `now` says what a chat does, with what was pressed on it at once.
 */
export function useChatHold(client: AppClient): {
  readonly now: (chat: RunningChat) => {
    readonly state: RunningChat["state"];
    readonly words: string;
  };
  readonly hold: (threadId: ThreadId, state: "paused" | "working") => void;
  readonly problem: string | null;
} {
  const [pressed, presses] = usePresses<ThreadId, "paused" | "working">();
  const [problem, setProblem] = useState<string | null>(null);
  return {
    problem,
    now: (chat) => {
      const as = presses.findLast(({ on }) => on === chat.threadId)?.as;
      // Whether it then works or is idle is the server's to say.
      if (as === "working" && chat.state === "paused") return { state: as, words: "Continuing…" };
      const state = as === "paused" ? as : chat.state;
      return { state, words: STATE_WORDS[state] };
    },
    hold: (threadId, state) => {
      // Pause turns into Continue at the press.
      if (pressed.double()) return;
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
          setProblem(
            problemWords(
              failure,
              LATER,
              method === "pause" ? "pause the chat" : "continue the chat",
            ),
          ),
        );
    },
  };
}
