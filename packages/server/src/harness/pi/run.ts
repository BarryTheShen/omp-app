/** What pi's program does, by how it was started: one chat, the limits of the person's plans, or its version said. */
import { VERSION } from "@earendil-works/pi-coding-agent";
import { runProgram } from "../../chat-program/program";
import { LIMITS, PI } from "./about";
import { PI_WAYS, piChat } from "./chat";
import { printLimits } from "./limits";
import type { PiOptions } from "./session";

export function runPi(options: PiOptions): void {
  // By then all of pi's code that a chat needs is loaded: the server asks so whether a chat can start (`harness.ts`).
  if (process.argv[2] === "--version") console.log(`${PI.harness}/${VERSION}`);
  else if (process.argv[2] === LIMITS) void printLimits(options).then(() => process.exit());
  else void runProgram(PI, piChat(options), PI_WAYS);
}
