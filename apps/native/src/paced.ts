/**
 * Runs `run` at most once every `everyMs`: the first poke at once, the pokes after it as one run at the end of the
 * window, so the last change is never lost. The widget and watch refresh (`Glance.refresh`) went through this after
 * each Workbench change made them open a connection of their own and read the list and its threads: one every 12 s on
 * the owner's link from China while the app's own link was reconnecting (Dec 21).
 */
export function paced(
  run: () => void,
  everyMs: number,
  now: () => number = Date.now,
): { readonly poke: () => void; readonly stop: () => void } {
  let last = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const fire = (): void => {
    timer = undefined;
    last = now();
    run();
  };
  return {
    poke: () => {
      if (timer !== undefined) return;
      const wait = last + everyMs - now();
      if (wait <= 0) fire();
      else timer = setTimeout(fire, wait);
    },
    stop: () => {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}
