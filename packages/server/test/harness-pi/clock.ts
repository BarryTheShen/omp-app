/** A clock that goes faster, for what pi does by itself after minutes. Read before any of pi's code. */
import type { Told } from "./pi";

const { faster = 1 }: Partial<Told> = JSON.parse(process.env.TRY_PI ?? "{}");
if (faster > 1) {
  const now = Date.now.bind(Date);
  const began = now();
  Date.now = () => began + (now() - began) * faster;
  const wait = globalThis.setTimeout;
  // The short ones stay: a connection that takes 20 ms would be too slow.
  globalThis.setTimeout = ((done: () => void, ms = 0, ...rest: never[]) =>
    wait(done, ms < 30_000 ? ms : ms / faster, ...rest)) as typeof setTimeout;
}
