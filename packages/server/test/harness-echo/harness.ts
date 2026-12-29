/** The echo as a harness of a server (`harnesses` of the composition's options): what no build of the app has. */
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { Harness } from "../../src/harness/harness";
import { ECHO, ECHO_METHODS } from "./echo";

const PROGRAM = join(import.meta.dir, "main.ts");

/** A file that is there once somebody signed in, as old as that. */
export const echoSignIn = (home: string): string => join(home, ".echo-sign-in");

/** `limits`: how full its accounts' limits are, in the form `omp usage --json` prints; it reads none when left out. */
export function echoHarness(
  server: { readonly appDataDir: string; readonly homeDir: string },
  limits?: unknown,
): Harness {
  const root = join(server.appDataDir, "chats", ECHO.harness, "sessions");
  return {
    id: ECHO.harness,
    name: "Echo",
    root,
    program: {
      version: ECHO.version,
      methods: ECHO_METHODS,
      features: [...ECHO.features, ...(limits === undefined ? [] : ["limits"])],
    },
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
    signedInAt: () =>
      stat(echoSignIn(server.homeDir)).then(
        ({ mtimeMs }) => mtimeMs,
        () => null,
      ),
    ...(limits === undefined
      ? {}
      : {
          limits: async () => ({
            command: [
              process.execPath,
              "-e",
              `console.log(${JSON.stringify(JSON.stringify(limits))})`,
            ],
            env: {},
          }),
        }),
  };
}
