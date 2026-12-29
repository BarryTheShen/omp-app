/** What a test changes and hears of the program from within; read before any of pi's code. */

import { appendFileSync } from "node:fs";
import type { Told } from "./pi";

// A clock that goes faster, for what pi does by itself after minutes.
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

// Every address the program asks, for the test to read.
const { TRY_PI_FETCHED: log } = process.env;
if (log !== undefined) {
  const ask = globalThis.fetch;
  globalThis.fetch = Object.assign(
    ((to: string | URL | Request, how?: RequestInit) => {
      appendFileSync(log, `${to instanceof Request ? to.url : to}\n`);
      return ask(to, how);
    }) as typeof fetch,
    ask,
  );
}
