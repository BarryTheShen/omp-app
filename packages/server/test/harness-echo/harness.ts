/** The echo as a harness of a server (`harnesses` of the composition's options): what no build of the app has. */
import { join } from "node:path";
import type { Harness } from "../../src/harness/harness";
import { ECHO, ECHO_METHODS } from "./echo";

const PROGRAM = join(import.meta.dir, "main.ts");

export function echoHarness(server: {
  readonly appDataDir: string;
  readonly homeDir: string;
}): Harness {
  const root = join(server.appDataDir, "chats", ECHO.harness, "sessions");
  return {
    id: ECHO.harness,
    name: "Echo",
    root,
    program: { version: ECHO.version, methods: ECHO_METHODS, features: [] },
    start: async ({ goesOn }) => {
      const file = goesOn === undefined || goesOn === "newest" ? null : goesOn;
      return {
        command: [process.execPath, PROGRAM],
        args: file === null ? [root] : [root, file],
        env: { HOME: server.homeDir },
        file,
      };
    },
    problem: async () => null,
    heldElsewhere: async () => "no",
    signedInAt: async () => null,
    setUpAt: async () => 0,
  };
}
