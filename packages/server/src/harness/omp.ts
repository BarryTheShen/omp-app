/** omp as a harness of this server: the one file here that knows it. */
import { readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { startFilesChangedAt } from "../modules/A1/config/set-up-at";
import { ensureAppDataDir } from "../modules/A1/fs/app-data";
import { writeFileAtomic } from "../modules/A1/fs/atomic-file";
import { findExternalOmp } from "../process/external-omp";
import { chatEnvironment } from "../process/omp-process";
import type { SessionLeaseProbeFunction } from "../process/session-lease";
import type { ChatProgram, ChatStart, Harness } from "./harness";

type Env = Readonly<Record<string, string | undefined>>;

/** App-owned policy keeps omp chats from silently spending saved provider resets. */
const USAGE_RESET_POLICY = `codexResets:
  autoRedeem: no
claudeResets:
  autoRedeem: no
`;
const USAGE_RESET_POLICY_FILE = "omp-app-usage-reset-policy.yml";

/** The policy as a file of omp's settings, in the app's data folder of this environment. */
async function usageResetPolicy(env: Env, homeDir: string, folder: string): Promise<string> {
  const file = join(await ensureAppDataDir({ env, homeDir, cwd: folder }), USAGE_RESET_POLICY_FILE);
  // A missing policy is written; other failures are reported by the atomic write.
  const current = await readFile(file, "utf8").catch(() => undefined);
  if (current !== USAGE_RESET_POLICY) await writeFileAtomic(file, USAGE_RESET_POLICY);
  return file;
}

/**
 * omp moves itself to `/tmp` when it starts in the home folder, so a chat opened there was saved in
 * another folder (issue 1143). `--allow-home` keeps omp in the folder the chat names. It is passed for
 * the home folder itself only, compared by real path; a subfolder or any other folder starts as before.
 */
export async function homeFolderArguments(
  folder: string,
  homeDir: string,
): Promise<readonly string[]> {
  const [chat, home] = await Promise.all([realPathOrResolved(folder), realPathOrResolved(homeDir)]);
  return chat === home ? ["--allow-home"] : [];
}

async function realPathOrResolved(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    return resolve(path);
  }
}

export interface OmpProgramOptions {
  /** The program that runs omp's chats, and what makes it one's: `chatHostCommand()`, or a test's stand-in. */
  readonly chatCommand: readonly string[];
  readonly folder: string;
  /** The home folder the server runs under; the operating system's when left out. */
  readonly homeDir?: string;
  /** omp's flags for the chat. */
  readonly args?: readonly string[];
  readonly env?: Env;
  readonly file?: string | null;
}

/** What starts a chat of omp's: its flags for the folder, and the app's policy after any settings files it is given. */
export function ompProgram(options: OmpProgramOptions): () => Promise<ChatProgram> {
  return async () => {
    const { chatCommand, folder, homeDir = homedir(), args = [], file = null } = options;
    const env = chatEnvironment(options.env ?? {});
    const settings = env.PI_CONFIG_FILES?.split(delimiter).filter(Boolean) ?? [];
    const [policy, home] = await Promise.all([
      usageResetPolicy(env, homeDir, folder),
      homeFolderArguments(folder, homeDir),
    ]);
    return {
      command: chatCommand,
      args: [...home, ...args],
      env: { ...options.env, PI_CONFIG_FILES: [...settings, policy].join(delimiter) },
      file,
    };
  };
}

/** omp's flags for what a chat begins with. */
export function ompArguments({ goesOn, model }: Pick<ChatStart, "goesOn" | "model">): string[] {
  return [
    ...(goesOn === undefined ? [] : goesOn === "newest" ? ["--continue"] : ["--resume", goesOn]),
    ...(model === undefined ? [] : ["--model", `${model.provider}/${model.modelId}`]),
  ];
}

export interface OmpHarnessOptions extends Pick<OmpProgramOptions, "chatCommand" | "homeDir"> {
  /** omp's agent folder. */
  readonly agentDir: string;
  /** What omp's chats and commands are given beside the server's own environment. */
  readonly env: Env;
  readonly program: Harness["program"];
  /** Why omp cannot run here, as the server found it when it started; null: it can. */
  readonly problem: string | null;
  /** Whether a live omp holds a chat (`sessionLeaseProbe`). */
  readonly lease: SessionLeaseProbeFunction;
  /** When somebody last signed in to a provider, or to any when none is named. */
  readonly signedInAt: (provider?: string) => number | null;
  /** What this chat's program gets beside what every one does (an agent's chat: its tools, its model). */
  readonly beside?: (chat: ChatStart) => { readonly args: readonly string[]; readonly env: Env };
}

/** Its limits are what its own command prints (`createUsageLimitStore`). */
export function ompHarness(
  options: OmpHarnessOptions,
): Required<Omit<Harness, "limits" | "heldWords">> {
  const { agentDir, lease, signedInAt } = options;
  return {
    id: "omp",
    name: "omp",
    root: join(agentDir, "sessions"),
    program: options.program,
    start: (chat) => {
      const beside = options.beside?.(chat);
      return ompProgram({
        chatCommand: options.chatCommand,
        folder: chat.folder,
        ...(options.homeDir === undefined ? {} : { homeDir: options.homeDir }),
        args: [...ompArguments(chat), ...(beside?.args ?? [])],
        env: { ...options.env, ...beside?.env },
        file: chat.goesOn === undefined || chat.goesOn === "newest" ? null : chat.goesOn,
      })();
    },
    problem: async () => options.problem,
    heldElsewhere: async ({ id, file }, how = {}) => {
      if (how.thorough !== true) {
        const held = await lease(id);
        return held === "active" ? "yes" : held === "inactive" ? "no" : "unknown";
      }
      const found = await findExternalOmp({
        sessionId: id,
        sessionFile: file,
        lease,
        ...(how.ownPid === undefined ? {} : { ownPid: how.ownPid }),
      });
      return found === "running" ? "yes" : found === "none" ? "no" : "unknown";
    },
    signedInAt: async (provider) => signedInAt(provider),
    setUpAt: async (folder) =>
      Math.max(await startFilesChangedAt(agentDir, folder), signedInAt() ?? 0),
  };
}
