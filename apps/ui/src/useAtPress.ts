import { useState } from "react";
import { SETTLES_MS } from "./pressed";

/** A press nobody answers for (its handler gives no promise back) holds this long, when nothing comes of it. */
const HOLDS_MS = 5_000;

/**
 * A switch's value as pressed, while the server's answer is on its way: 0.3 to 1 s on a far link, in which the switch
 * went back by itself and then over again (on iOS under the finger). A handler that gives its promise back holds the
 * press until that has ended, so a refused one goes back beside the words that say why; one that gives `false` did not
 * take it; any other holds it until the value is as pressed.
 */
export function useAtPress(
  value: boolean,
  change: ((next: boolean) => unknown) | undefined,
): readonly [boolean, (next: boolean) => void] {
  const [press, setPress] = useState<{ readonly as: boolean; readonly answered: boolean } | null>(
    null,
  );
  if (press !== null && !press.answered && press.as === value) setPress(null);
  const onPress = (next: boolean): void => {
    const answer = change?.(next);
    if (answer === false) return;
    const promise = answer as PromiseLike<unknown> | undefined;
    const answered = typeof promise?.then === "function";
    const mine = { as: next, answered };
    setPress(mine);
    const letGo = (): void => setPress((now) => (now === mine ? null : now));
    if (answered) promise.then(() => setTimeout(letGo, SETTLES_MS), letGo);
    else setTimeout(letGo, HOLDS_MS);
  };
  return [press?.as ?? value, onPress];
}
