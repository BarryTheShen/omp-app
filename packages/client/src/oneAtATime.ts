/** A round that takes longer holds up the next no more: what it waits for may never be answered. */
const LONGEST_MS = 10_000;

/**
 * `work` as often as it is asked for, but one round at a time: what asks during a round is answered together, by one more
 * after it. For what is read again whenever something was missed. A phone back at a busy chat heard of 56 gaps at once
 * and read the chat 56 times over, 14 MB in 7 s (Dec 27).
 */
export function oneAtATime(work: () => Promise<unknown>): () => void {
  let running = false;
  let asked = false;
  const rounds = async (): Promise<void> => {
    running = true;
    while (asked) {
      asked = false;
      let late: ReturnType<typeof setTimeout> | undefined;
      const tooLong = new Promise<void>((over) => {
        late = setTimeout(over, LONGEST_MS);
      });
      await Promise.race([work().catch(() => undefined), tooLong]);
      clearTimeout(late);
    }
    running = false;
  };
  return () => {
    asked = true;
    if (!running) void rounds();
  };
}
