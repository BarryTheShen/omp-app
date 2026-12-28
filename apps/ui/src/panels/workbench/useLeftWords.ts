import type { AppClient } from "@omp-app/client";
import type { WorkThreadId } from "@omp-app/contracts";
import { useEffect, useRef } from "react";
import { keepBack } from "./kept";
import { type KeptDrafts, withoutAnswers } from "./keptForms";
import type { leftWith } from "./leftWords";
import { asMessage } from "./round";

/** On a thread's question card: moves such words to the thread's reply box. `change`: of what the card keeps. */
export function useLeftWords(
  client: AppClient,
  thread: WorkThreadId,
  left: ReturnType<typeof leftWith>,
  change: (next: (now: KeptDrafts) => KeptDrafts | null) => void,
): void {
  const moved = useRef(new Set<string>());
  useEffect(() => {
    for (const { question, draft } of left) {
      if (moved.current.has(question.id)) continue;
      moved.current.add(question.id);
      change((now) => withoutAnswers(now, [question.id]));
      void keepBack(client, `reply:${thread}`, asMessage(question, draft));
    }
  });
}
