/** The echo as a harness of a server (`harnesses` of the composition's options): what no build of the app has. */
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { Harness } from "../../src/harness/harness";
import { ECHO, ECHO_METHODS, ECHO_SIGN_IN_METHODS } from "./echo";
import { echoSignIn, WANTS_SIGN_IN } from "./sign-in";

export { echoSignIn } from "./sign-in";

const PROGRAM = join(import.meta.dir, "main.ts");

/** While this file is in the app data folder, an echo that wants a sign-in does not start. */
const ECHO_MISSING = "echo-missing";

export interface EchoGiven {
  /** How full its accounts' limits are, in the form `omp usage --json` prints; it reads none when left out. */
  readonly limits?: unknown;
  /** It wants a sign-in before it has a model (`sign-in.ts`); left out, it knows nothing of any. */
  readonly signIn?: boolean;
}

export function echoHarness(
  server: { readonly appDataDir: string; readonly homeDir: string },
  { limits, signIn = false }: EchoGiven = {},
): Harness {
  const root = join(server.appDataDir, "chats", ECHO.harness, "sessions");
  return {
    id: ECHO.harness,
    name: "Echo",
    root,
    program: {
      version: ECHO.version,
      methods: signIn ? ECHO_SIGN_IN_METHODS : ECHO_METHODS,
      features: [...ECHO.features, ...(limits === undefined ? [] : ["limits"])],
    },
    start: async ({ goesOn }) => {
      const file = goesOn === undefined || goesOn === "newest" ? null : goesOn;
      return {
        command: [process.execPath, PROGRAM],
        args: file === null ? [root] : [root, file],
        env: { HOME: server.homeDir, ...(signIn ? { [WANTS_SIGN_IN]: "1" } : {}) },
        file,
      };
    },
    problem: async () =>
      signIn && existsSync(join(server.appDataDir, ECHO_MISSING))
        ? "Echo is not set up on this computer."
        : null,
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
