import { noteStep } from "@omp-app/client";
import { useLayoutEffect } from "react";

/**
 * Notes each drawing of a part of the screen in the app's recording (`recorder.ts`), with how long it held the app: from
 * its render to its commit, whatever is drawn inside it included. On the web and in the iPhone app.
 */
export function useDrawn(what: string): void {
  const started = performance.now();
  useLayoutEffect(() => {
    noteStep(`drew ${what}`, { ms: performance.now() - started }, started);
  });
}

let batch: { at: number; n: number } | undefined;

/**
 * A row of the transcript was drawn: those drawn in one go are one step, from the first one's render to the end of their
 * commit, with how many. A chat update that draws rows it did not change shows by the count.
 */
export function useRowDrawn(): void {
  const started = performance.now();
  useLayoutEffect(() => {
    if (batch === undefined) {
      const drawing = { at: started, n: 0 };
      batch = drawing;
      // The commit's other layout effects run before this: it is over then.
      queueMicrotask(() => {
        batch = undefined;
        noteStep("drew rows", { ms: performance.now() - drawing.at, n: drawing.n }, drawing.at);
      });
    }
    batch.n += 1;
    batch.at = Math.min(batch.at, started);
  });
}
