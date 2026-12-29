/** pi as a harness of the server. */
import { join } from "node:path";
import type { Harness } from "../harness";
import { LIMITS, PI, PI_METHODS } from "./about";
import { signedInTimes, signInsOf } from "./signed-in";

export interface PiHarnessOptions {
  readonly appDataDir: string;
  readonly homeDir: string;
  /** What starts its program; without it, this folder's. */
  readonly command?: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
}

export function piHarness({
  appDataDir,
  homeDir,
  command = [process.execPath, join(import.meta.dir, "main.ts")],
  env = {},
}: PiHarnessOptions): Harness {
  const root = join(appDataDir, "chats", PI.harness, "sessions");
  return {
    id: PI.harness,
    name: "pi",
    root,
    program: { version: PI.version, methods: PI_METHODS, features: PI.features },
    start: async ({ goesOn }) => {
      const file = goesOn === undefined || goesOn === "newest" ? null : goesOn;
      return {
        command,
        args: file === null ? [root] : [root, file],
        env: { HOME: homeDir, ...env },
        file,
      };
    },
    problem: async () => null,
    // pi's own terminal program opens none of the app's files.
    heldElsewhere: async () => "no",
    signedInAt: async (provider) => (await signedInTimes(root))[provider] ?? null,
    limits: async () =>
      (await Bun.file(signInsOf(homeDir)).exists())
        ? { command: [...command, LIMITS], env: { HOME: homeDir, ...env } }
        : null,
  };
}
