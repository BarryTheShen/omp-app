/** pi as a harness of the server. */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { CHAT_HOST_PI_ARG } from "@omp-app/contracts/chat-host/args";
import { isRun } from "../../chat-program/one-program";
import type { Harness } from "../harness";
import { LIMITS, PI, PI_METHODS } from "./about";
import { signedInTimes, signInsOf } from "./signed-in";

/** How long its program may take to say its version: far longer than on a busy computer, and an end where it hangs. */
const STARTS_WITHIN_MS = 20_000;

/**
 * What starts its program: an entry of the compiled chat host (`scripts/pi-program.ts`), or this folder's from source.
 * Null where it is not: a chat host from before pi was in it, or a checkout without pi's packages.
 */
export function piCommand(chatHost: string | undefined): readonly string[] | null {
  if (chatHost !== undefined)
    return existsSync(join(dirname(chatHost), "pi", "package.json"))
      ? [chatHost, CHAT_HOST_PI_ARG]
      : null;
  return existsSync(join(import.meta.dir, "node_modules/@earendil-works/pi-coding-agent"))
    ? [process.execPath, join(import.meta.dir, "main.ts")]
    : null;
}

export interface PiHarnessOptions {
  readonly appDataDir: string;
  readonly homeDir: string;
  /** What starts its program (`piCommand`). */
  readonly command: readonly string[];
  readonly env?: Readonly<Record<string, string>>;
  /** Hears why its program did not start, in the words of the computer. */
  readonly onProblem?: (reason: string) => void;
}

export function piHarness({
  appDataDir,
  homeDir,
  command,
  env = {},
  onProblem,
}: PiHarnessOptions): Harness {
  const root = join(appDataDir, "chats", PI.harness, "sessions");
  const own = { HOME: homeDir, ...env };
  /** Asked once; again only while it does not start. */
  let starts: Promise<string | null> | undefined;
  return {
    id: PI.harness,
    name: "pi",
    root,
    program: { version: PI.version, methods: PI_METHODS, features: PI.features },
    start: async ({ goesOn }) => {
      const file = goesOn === undefined || goesOn === "newest" ? null : goesOn;
      return { command, args: file === null ? [root] : [root, file], env: own, file };
    },
    problem: async () => {
      starts ??= whyNot(command, own);
      const reason = await starts;
      if (reason === null) return null;
      starts = undefined;
      onProblem?.(reason);
      return "pi, the program this chat runs on, does not start on this computer.";
    },
    // pi's own terminal program opens none of the app's files: only a program of the app's from before can still run it.
    heldElsewhere: async ({ file }, { ownPid } = {}) =>
      ownPid === undefined && isRun(file) ? "yes" : "no",
    heldWords:
      "The program it ran in before the app started anew is still there and does not answer yet. Try again in a moment.",
    signedInAt: async (provider) => (await signedInTimes(root))[provider] ?? null,
    limits: async () =>
      (await Bun.file(signInsOf(homeDir)).exists())
        ? { command: [...command, LIMITS], env: { HOME: homeDir, ...env } }
        : null,
  };
}

/** Why the program cannot run a chat here; null: it says the version the server knows. */
async function whyNot(
  command: readonly string[],
  env: Readonly<Record<string, string>>,
): Promise<string | null> {
  try {
    const child = Bun.spawn([...command, "--version"], {
      env: { ...process.env, ...env },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      timeout: STARTS_WITHIN_MS,
      killSignal: "SIGKILL",
    });
    const [said, complaint, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    if (code === 0 && said.trim() === `${PI.harness}/${PI.version}`) return null;
    return child.signalCode === null
      ? `exit ${code}: ${`${complaint}${said}`.trim().slice(-2_000)}`
      : `ended by ${child.signalCode}`;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
