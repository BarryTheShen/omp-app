/** What pi's program does, by how it was started: one chat, or the limits of the person's plans. */
import { runProgram } from "../../chat-program/program";
import { LIMITS, PI } from "./about";
import { PI_WAYS, piChat } from "./chat";
import { printLimits } from "./limits";
import type { PiOptions } from "./session";

export function run(options: PiOptions): void {
  if (process.argv[2] === LIMITS) void printLimits(options).then(() => process.exit());
  else void runProgram(PI, piChat(options), PI_WAYS);
}
