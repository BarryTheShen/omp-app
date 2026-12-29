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

// Every address the program asks, for the test to read. None but this computer's is really asked: outside the container (a
// browser spec's server) there is a network, and a key in the environment would have pi ask its provider.
const { TRY_PI_FETCHED: log } = process.env;
const ask = globalThis.fetch;
globalThis.fetch = Object.assign(
  (async (to: string | URL | Request, how?: RequestInit) => {
    const address = to instanceof Request ? to.url : String(to);
    if (log !== undefined) appendFileSync(log, `${address}\n`);
    if (!["127.0.0.1", "localhost"].includes(new URL(address).hostname))
      throw new TypeError(`No network in a test: ${address}`);
    return ask(to, how);
  }) as typeof fetch,
  ask,
);
