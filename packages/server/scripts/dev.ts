// First: omp's packages, which the files below use, read a `.env` as they load, and not that of the folder it stands in.
import "../src/omp-host/own-environment";

import { existsSync, readFileSync } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { arch, cpus, homedir, hostname, platform, release, totalmem, uptime } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  ACCESS_COMMAND_PATH,
  AccessCommand,
  AGENT_WAKE_PATH,
  AGENTS_SECTION,
  type AgentId,
  AgentsPort,
  AppFailure,
  CapabilityMap,
  chatSessionEventStream,
  FolderPath,
  HELPERS_SECTION,
  PERSISTENT_CHATS_SECTION,
  PersistentChatsPort,
  READ_CHATS_SECTION,
  RUNNING_HARNESSES_SECTION,
  RunningChatsPort,
  SessionFile,
  type SessionFileChanged,
  SessionFilePath,
  SessionFileStore as SessionFileStorePort,
  SIGN_INS_SECTION,
  splitAppNotice,
  streamKey,
  ThreadId,
  type UsageLimitsResult,
  WATCH_COMMAND_PATH,
  WORK_THREAD_ETAS_SECTION,
  WORK_THREAD_HOOK_PATH,
  WORK_THREAD_PLANS_SECTION,
  WORK_THREAD_QUESTION_CLOCKS_SECTION,
  WORK_THREAD_QUESTION_TYPES_SECTION,
  WORK_THREAD_SHARES_SECTION,
  type WorkThreadSummary,
  withAppNotice,
} from "@omp-app/contracts";
import {
  CHAT_HOST_FEATURES,
  CHAT_HOST_PROTOCOL_VERSION,
  type SummariseWhenQuietParams,
} from "@omp-app/contracts/chat-host";
import { BROWSER_DOOR_ENV } from "@omp-app/contracts/chat-host/args";
import serverPackage from "../package.json";
import { ChatBook } from "../src/agents/chat-book";
import { AgentsFence } from "../src/agents/fence";
import { CHATS_ARE_HELD, heldBack, lastGood } from "../src/agents/held-back";
import { AGENT_CPU_WEIGHT, AGENT_MEMORY_MAX, startOf } from "../src/agents/home";
import { askWithGh } from "../src/agents/issues";
import { type AgentsContext, type AgentsRuntime, createAgentsRuntime } from "../src/agents/runtime";
import { AgentStore } from "../src/agents/store";
import { whyNoWall } from "../src/agents/wall/check";
import { wallForGit } from "../src/agents/wall/git-reads";
import { isChanged } from "../src/agents/wall/places";
import { AlertReport, AlertWatch, REPORT_EVERY_MS } from "../src/alerts";
import { chatAnswersInOrder } from "../src/answer-order";
import { YOUR_YES_VARIABLE } from "../src/authority/note";
import { Quotes } from "../src/authority/quotes";
import { UsersWords } from "../src/authority/said";
import { YourYesList } from "../src/authority/your-yes";
import { BroadcastBook } from "../src/broadcasts/book";
import { answerAgentSends } from "../src/broadcasts/by-agent";
import { createBroadcasts } from "../src/broadcasts/runtime";
import { AppLine } from "../src/browser/app-line";
import { TabBars } from "../src/browser/bars";
import { BrowserDoor } from "../src/browser/door";
import { EDGE_RELAY_PORT, EdgeRelay } from "../src/browser/edge-relay";
import { readExtension } from "../src/browser/extension";
import { OwnTabs } from "../src/browser/own-tabs";
import {
  browserDownloads,
  findChrome,
  SERVER_BROWSER_PORT,
  ServerBrowser,
} from "../src/browser/server-browser";
import { ChatsInBrowser } from "../src/browser/uses";
import { UsesBook } from "../src/browser/uses-book";
import {
  type CapabilityProbeResult,
  capabilityProbeResultFromRaw,
  type PatientProbeOptions,
  probeCapabilitiesPatiently,
  probeGithubRefs,
  probeTimedOut,
} from "../src/capabilities";
import {
  listUsableModels,
  OMP_PROBLEM,
  type OmpProbe,
  probeOmpPatiently,
  unhealthyAfterFailedChecks,
} from "../src/capabilities/omp-version";
import { ChatHelpersBook } from "../src/chat-helpers";
import { ACCESS_SSH_CONFIG_ENV } from "../src/chat-program/access-note";
import { PERSONS_FOLDER_VARIABLE } from "../src/chat-program/persons-settings";
import { CHATS_VARIABLE } from "../src/chat-program/said-in";
import {
  createMachineNames,
  DeviceVersions,
  openDevicePairing,
  tailscaleWhois,
} from "../src/devices";
import { chatScopeOf } from "../src/devices/access/paths";
import { openDeviceAccess } from "../src/devices/access/routes";
import { readTailnetPaths } from "../src/devices/tailnet-paths";
import {
  FRAME_ANCESTORS_ENV,
  liteFrameAncestors,
  parseFrameAncestors,
} from "../src/frame-ancestors";
import { createGoOn } from "../src/go-on/runtime";
import { type Harness, Harnesses } from "../src/harness/harness";
import { hasOthersChats, NewerChat, newerHarness } from "../src/harness/newer-chat";
import { ompHarness } from "../src/harness/omp";
import { piCommand, piHarness } from "../src/harness/pi/harness";
import { Spending } from "../src/harness/spending";
import { openLaunchHistory } from "../src/launch-history";
import { carriersComputer } from "../src/launcher/relay-carrier";
import {
  buildDebugReport,
  chatLog,
  createNullLogger,
  debugReportFileName,
  type Logger,
  listProcesses,
  startStatsSampler,
} from "../src/logging";
import {
  createProviderAccountStore,
  lastSignIn,
  readSignInEnds,
  SignInReminders,
} from "../src/modules/A1/accounts";
import { AppLookStoreService } from "../src/modules/A1/app-look";
import { AttachmentStoreService } from "../src/modules/A1/attachments";
import { BackgroundJobStopStoreService } from "../src/modules/A1/background-jobs";
import { CheckpointStoreService } from "../src/modules/A1/checkpoints";
import {
  createConfigStoreWithOmpDefaults,
  type OmpDefaultsProbeResult,
  ompEnvironmentValues,
  ompEnvironmentVariableNames,
  probeOmpDefaults,
} from "../src/modules/A1/config";
import { createDraftStore } from "../src/modules/A1/drafts";
import { createExtensionCatalog } from "../src/modules/A1/extensions";
import { searchWorkspaceFiles } from "../src/modules/A1/file-search";
import { FileWatchRegistry, readKept, writeKept, writesDone } from "../src/modules/A1/fs";
import { type CommandSession, createOmpCommandGateway } from "../src/modules/A1/gateway";
import { readWorkspaceState } from "../src/modules/A1/git";
import { neverRunGitIn, wallGitIn } from "../src/modules/A1/git/trust";
import { createGithubRefs } from "../src/modules/A1/github-refs";
import { readHostMetadata } from "../src/modules/A1/host";
import { createMemoryStore } from "../src/modules/A1/memory";
import { ModelPreferenceStoreService } from "../src/modules/A1/model-preferences";
import { NewChatStoreService } from "../src/modules/A1/new-chats";
import { createPasteFileStore } from "../src/modules/A1/paste-files";
import { createSessionPinStore } from "../src/modules/A1/pins";
import { createPlanDocumentStore } from "../src/modules/A1/plans";
import { type A1PortContext, createA1PortRegistrations } from "../src/modules/A1/ports";
import { mapSession } from "../src/modules/A1/ports/session-file-store";
import { createRuleStore } from "../src/modules/A1/rules";
import { hideSecretsThrough, SecretStoreService } from "../src/modules/A1/secrets";
import { createSessionImportStore } from "../src/modules/A1/session-import";
import { createServerSessionFileStore } from "../src/modules/A1/sessions";
import { newestContinuableChat } from "../src/modules/A1/sessions/latest";
import { saidSince, statusAtEnd } from "../src/modules/A1/sessions/summary";
import { sessionDisplayTitle } from "../src/modules/A1/sessions/title-card";
import { SpeechRecordings, SpeechSettingsStore } from "../src/modules/A1/speech-to-text";
import { createUrlCatalog, type UrlCatalogResourceInput } from "../src/modules/A1/url-catalog";
import {
  createUsageLimitStore,
  LimitsByHarness,
  UsageReadings,
  UsageShares,
} from "../src/modules/A1/usage-limits";
import { createWorkspaceFiles } from "../src/modules/A1/workspace-files";
import { MomentLog } from "../src/moment-log";
import { Moments, momentsReport } from "../src/moments";
import { NetLog } from "../src/netlog";
import { chatHostCommand, chatHostProgram, ompCommand } from "../src/omp-host/chat-command";
import { OMPS_OWN } from "../src/omp-host/own-environment";
import { OMP_VERSION } from "../src/omp-host/version";
import { PersistentBook } from "../src/persistent/book";
import { createPersistentChats } from "../src/persistent/runtime";
import { createWakes } from "../src/persistent/wakes";
import { PicturesAhead } from "../src/pictures/ahead";
import {
  type A0PortContext,
  AppUpdater,
  createA0Runtime,
  createBrowserRuntime,
  createChatIndex,
  createChatSearchRegistration,
  createDevicesPortRegistration,
  createMomentsRegistration,
  createQuestionsRuntime,
  createRunningChatsRuntime,
  createSharesRuntime,
  createStatsRegistration,
  createStatusRuntime,
  createTasksRuntime,
  createTodosRuntime,
  createWorkThreadsRuntime,
  type IndexedChat,
  OmpStats,
  processChanges,
  readChatSearchConfig,
  runningChatTitle,
  TASKS_CHANGED,
  TaskQueue,
  tasksFile,
} from "../src/ports/A0";
import {
  createDeviceAccessPortRegistration,
  deviceAccessPublishers,
} from "../src/ports/A0/device-access";
import { createYourYesRegistration } from "../src/ports/A0/your-yes";
import {
  type ProbeCacheHit,
  type ProbeCacheIdentity,
  probeCacheIdentity,
  readProbeCache,
  writeProbeCache,
} from "../src/probe-cache";
import {
  adoptRunningHosts,
  chatEnvironment,
  hostsFolder,
  leaseProgram,
  limitAllChats,
  logOmpProcess,
  mcpProgram,
  OmpProcessRegistry,
  restartsWhenSettled,
  sessionLeaseProbe,
  spawnDetachedOmpProcess,
  spawnOmpProcess,
  systemdUserScopes,
} from "../src/process";
import { createPushRegistration, PushService } from "../src/push/service";
import { type JobNews, type Told, watchForPush } from "../src/push/triggers";
import { readWaitingQuestions } from "../src/questions/open-questions";
import { ReadChats } from "../src/read-chats";
import { createPortRegistry, type PortRegistry } from "../src/registry/ports";
import { parseRemoteOrigin, REMOTE_ORIGIN_ENV } from "../src/remote-origin";
import { EventReplayHub } from "../src/replay";
import { RestingLinks } from "../src/resting-links";
import { type AppServer, createAppServer } from "../src/server";
import { OpenLinks } from "../src/shown-check";
import { accessQuestions } from "../src/threads/access-question";
import { answerThreadCall, type ThreadRelay } from "../src/threads/agent";
import { startBriefings } from "../src/threads/briefing";
import { carryOverQuestions } from "../src/threads/carry-over";
import { startLateThreads, ThreadEtas } from "../src/threads/etas";
import { startIdleQuestionCloser } from "../src/threads/idle";
import { ThreadPlans } from "../src/threads/plans";
import { backMessage, PutAway } from "../src/threads/put-away";
import { QuestionClocks } from "../src/threads/question-clocks";
import { QuestionTypes } from "../src/threads/question-types";
import { SharedThreads } from "../src/threads/shared";
import { WorkThreadStore } from "../src/threads/store";
import { answerAgentCall, NOT_THIS_AGENTS_LIST } from "../src/todos/agent";
import { SiyuanMirror } from "../src/todos/siyuan-mirror";
import { TodoStore } from "../src/todos/store";
import { WakeUpBook } from "../src/wake-ups/book";
import { createWakeUps } from "../src/wake-ups/runtime";
import { asItGoes } from "../src/wake-ups/words";
import { createWatchesRuntime } from "../src/watches/runtime";

export interface CompositionServerOptions {
  readonly port?: number;
  /** The new UI's built folder, served at the root (default: `apps/ui/dist` of this checkout). */
  readonly uiRoot?: string;
  /**
   * Test seam: a program that stands in for omp's command line in omp's own commands (`--version`, `models`, `usage`,
   * `config`; a wrapper script or a missing program in some e2e specs). Without it they run `ompCommand()`, the same
   * command line as the chats.
   */
  readonly ompBin?: string;
  readonly ompArgs?: readonly string[];
  /** Test seam: the harnesses beside omp, in place of pi. */
  readonly harnesses?: (server: {
    readonly appDataDir: string;
    readonly homeDir: string;
  }) => readonly Harness[];
  /**
   * The chat host compiled to one program (`scripts/build-chat-host.ts`: the app's entry with omp's command line, built
   * from the pinned package), which runs every chat. Default: `OMP_APP_CHAT_HOST_BIN`; without either, the chat host's
   * entry from source (`src/chat-host/main.ts`) on the Bun running this server.
   */
  readonly chatHostBinary?: string;
  /** Test seam: a program every chat runs through, given the chat's whole command as its arguments (`chatHostCommand()`). */
  readonly chatWrapper?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homeDir?: string;
  readonly agentDir?: string;
  readonly appDataDir?: string;
  /**
   * Keep a new chat ready in the folders new chats were opened in last (#2760). The installed app turns it on; tests leave
   * it off unless `OMP_APP_NEW_CHATS_READY=1` (a spare is one more omp per folder).
   */
  readonly newChatsReady?: boolean;
  /** The version shown to the browser; the installed app passes its release version. */
  readonly serverVersion?: string;
  /** How GitHub is asked for the apps' newest releases; the tests' servers ask nobody. */
  readonly askReleases?: (url: string, init?: RequestInit) => Promise<Response>;
  /**
   * The launch token, the secret in the app's link. The installed command passes the one it keeps across restarts
   * (`src/launch-token.ts`); without one, every start makes a new one.
   */
  readonly token?: string;
  /** How long a chat's omp process lives after the last tab leaves it; the default is 2 minutes. */
  readonly idleCloseMs?: number;
  /** Test seam: when a persistent agent summarises itself; without it one that holds much, after nearly an hour of quiet. */
  readonly quietSummary?: SummariseWhenQuietParams;
  /** Test/embedding override for the process launch directory surfaced to the browser. */
  readonly cwd?: string;
  /** The debug log; without one nothing is written (tests and embeddings). */
  readonly logger?: Logger;
  /** How often the memory and process figures are logged; the default is 30 seconds. */
  readonly statsIntervalMs?: number;
  /**
   * Starts omp's statistics page `STATS_EARLY_MS` after the server listens, as the app's own launch does, where omp has a
   * statistics database already (`hasOmpStats`).
   */
  readonly earlyStats?: boolean;
  /** Test seam for short capability-probe deadlines; normal launches use the production defaults. */
  readonly capabilityProbeSettings?: Pick<
    PatientProbeOptions,
    "timeoutMs" | "deadlineMs" | "patient"
  >;
  /** Test and embedding override for how watched files are opened and recorded; the default watches the real files. */
  readonly fileWatch?: FileWatchRegistry;
  /** Test seam for the lease probe the chat session port's `open` asks before it starts omp for a chat; the default reads omp's lease sockets. */
  readonly leaseProbe?: (sessionId: string) => Promise<"active" | "inactive" | "unknown">;
}

export interface CompositionServer extends AppServer {
  readonly processRegistry: OmpProcessRegistry;
  readonly health: OmpProbe["health"];
  /** The HTTPS address the app can also be opened at (`OMP_APP_REMOTE_ORIGIN`), when one is set. */
  readonly remoteUrl: string | undefined;
}

function environmentWithOverrides(
  overrides: Readonly<Record<string, string | undefined>> | undefined,
): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const [key, value] of Object.entries(Bun.env)) {
    if (value !== undefined) environment[key] = value;
  }
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (value === undefined) delete environment[key];
    else environment[key] = value;
  }
  return environment;
}

/**
 * How long after it listens the server starts omp's statistics page when it does early: after the devices' reconnection
 * burst, so omp's first reading of every chat runs while nobody waits for it, before the dashboard is first opened.
 */
const STATS_EARLY_MS = 20_000;
/** The longest a stop waits for what is still being written: a disk that answers no more must not hold a restart up. */
const WRITES_WITHIN_MS = 5_000;

/**
 * Whether omp has read statistics on this computer before: its database (`stats.db`, in omp's folder, or under
 * `XDG_DATA_HOME` when that is set). Only then does the server start omp's statistics page early. In a fresh home the
 * page creates the database just as a new chat's omp starts, and that omp imports its history from a database it finds
 * (omp's `#kickModelPerfBackfill`): the likely reason the desktop check's first turn never reached the model when the page
 * started there 20 s in. A fresh home starts the page when it is first asked for, as before.
 */
function hasOmpStats(homeDir: string, env: Record<string, string>): boolean {
  const places = [join(homeDir, ".omp", "stats.db")];
  if (env.XDG_DATA_HOME !== undefined) places.push(join(env.XDG_DATA_HOME, "omp", "stats.db"));
  return places.some((place) => existsSync(place));
}

/** Builds the complete app composition without starting a server until all registrations exist. */
export async function createCompositionServer(
  options: CompositionServerOptions = {},
): Promise<CompositionServer> {
  const baseEnv = environmentWithOverrides(options.env);
  const homeDir = resolve(options.homeDir ?? baseEnv.HOME ?? homedir());
  const agentDir = resolve(
    options.agentDir ?? baseEnv.PI_CODING_AGENT_DIR ?? join(homeDir, ".omp", "agent"),
  );
  const appDataDir = resolve(
    options.appDataDir ?? baseEnv.OMP_APP_DATA_DIR ?? join(agentDir, "app"),
  );
  const env: Record<string, string> = {
    ...baseEnv,
    HOME: homeDir,
    PI_CODING_AGENT_DIR: agentDir,
    OMP_APP_DATA_DIR: appDataDir,
  };
  const launchFolder = resolve(options.cwd ?? process.cwd());
  const logger = options.logger ?? createNullLogger();
  const serverVersion = options.serverVersion ?? String(serverPackage.version);
  // A bad value stops the start before anything runs: the app must never listen for an address it cannot check.
  const remote = parseRemoteOrigin(env[REMOTE_ORIGIN_ENV]);
  // The pages that may frame the lite view (#2843), beside the browser extensions' and VS Code's panels; a bad one stops the start the same way.
  const frameAncestors = parseFrameAncestors(env[FRAME_ANCESTORS_ENV]);
  // omp's own command line, built by the app (#2586): it answers omp's commands, runs every chat on the chat host's own
  // protocol (SDK plan H5.4a) and the check of what a chat answers (H5.6a). Never an omp installed on the computer.
  const chatHostBinary = options.chatHostBinary ?? env.OMP_APP_CHAT_HOST_BIN;
  const chats = chatHostCommand({ binary: chatHostBinary, wrapper: options.chatWrapper });
  // D2: chats in hosts that outlive the server, when `OMP_APP_DETACHED_HOSTS=1` (off by default). Each app data folder
  // (each server, real or a test's) has its own folder of host sockets.
  const detachedHosts = env.OMP_APP_DETACHED_HOSTS === "1";
  const newChatsReady = options.newChatsReady ?? env.OMP_APP_NEW_CHATS_READY === "1";
  const systemdScope = detachedHosts && systemdUserScopes(env);
  if (systemdScope)
    void limitAllChats().then((limited) => {
      if (!limited) logger.warn("chats.no_memory_limit");
    });
  // A given program is started as `ompCommand` starts any: a `.ts`/`.js` script under Bun on Windows (`programOf`).
  const ompCmd = ompCommand({ binary: options.ompBin ?? chatHostBinary });
  // Which chats a live omp holds (omp's leases, in omp's daemon since 19.5.0), asked of the chat host program.
  const leaseProbe =
    options.leaseProbe ??
    sessionLeaseProbe(
      leaseProgram({
        program: chatHostProgram({ binary: chatHostBinary }),
        env,
        cwd: launchFolder,
      }),
    );
  logger.info("start", {
    version: serverVersion,
    pid: process.pid,
    platform: platform(),
    os_release: release(),
    arch: arch(),
    bun: process.versions.bun,
    cpus: cpus().length,
    mem_total_mb: Math.round(totalmem() / 1_048_576),
    folder: launchFolder,
    home: homeDir,
    agent_dir: agentDir,
    app_data_dir: appDataDir,
    omp_bin: ompCmd.join(" "),
    log_file: logger.path,
  });
  // The omp release that versions before the chat host downloaded into the app's data folder (about 257 MB) is never run
  // again, so it goes.
  const oldOmpDownload = join(appDataDir, "omp");
  if (existsSync(oldOmpDownload)) {
    try {
      await rm(oldOmpDownload, { recursive: true, force: true });
      logger.info("omp.old_download_removed", { path: oldOmpDownload });
    } catch (error) {
      logger.warn("omp.old_download_kept", {
        path: oldOmpDownload,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }
  const probeStarted = performance.now();
  const probe: OmpProbe = await probeOmpPatiently(ompCmd, env, launchFolder, {
    // A busy computer can need longer than a quiet one: it is asked once more, patiently.
    onRetry: (waitedMs) => logger.warn("omp.probe_retry", { waited_ms: waitedMs }),
  });
  const ompProbeMs = Math.round(performance.now() - probeStarted);
  const defaultsProbe = {
    command: ompCmd,
    launchDirectory: launchFolder,
    pathEnvironment: env.PATH ?? "",
  };
  let cacheStatus: "hit" | "miss" = "miss";
  let cacheIdentity: ProbeCacheIdentity | undefined;
  let cacheHit: ProbeCacheHit | undefined;
  let defaultsResult: OmpDefaultsProbeResult;
  let capabilityResult: CapabilityProbeResult | undefined;
  let health = probe.health;
  if (probe.health.status === "ok" && probe.version !== null) {
    try {
      cacheIdentity = await probeCacheIdentity(ompCmd, probe.version, env);
      cacheHit = await readProbeCache(appDataDir, cacheIdentity);
    } catch {
      cacheIdentity = undefined;
      cacheHit = undefined;
    }
    if (cacheHit !== undefined) {
      cacheStatus = "hit";
      defaultsResult = cacheHit.defaults;
      logger.info("omp.defaults_probe", { ms: 0, cache: cacheStatus });
      const capabilityStarted = performance.now();
      const githubAvailable = await probeGithubRefs({ env });
      capabilityResult = capabilityProbeResultFromRaw(cacheHit.raw, { githubAvailable });
      logger.info("capabilities.probe", {
        available: Object.values(capabilityResult.capabilities).filter(
          (capability) => capability?.state === "available",
        ).length,
        unavailable: Object.values(capabilityResult.capabilities).filter(
          (capability) => capability?.state !== "available",
        ).length,
        timed_out: false,
        ms: Math.round(performance.now() - capabilityStarted),
        cache: cacheStatus,
      });
    } else {
      const capabilityStarted = performance.now();
      const capabilityPromise = probeCapabilitiesPatiently({
        cwd: FolderPath.parse(appDataDir),
        chatCommand: chats,
        env,
        ...options.capabilityProbeSettings,
        onRetry: (waitedMs) => logger.warn("capabilities.probe_retry", { waited_ms: waitedMs }),
      });
      const defaultsStarted = performance.now();
      const defaultsPromise = probeOmpDefaults(defaultsProbe);
      try {
        capabilityResult = await capabilityPromise;
      } catch (error) {
        health = await unhealthyAfterFailedChecks(ompCmd, env, launchFolder);
        logger.error("capabilities.probe_failed", {
          message: error instanceof Error ? error.message : String(error),
          ms: Math.round(performance.now() - capabilityStarted),
          no_model: health.code === "no_model",
          cache: cacheStatus,
        });
      }
      defaultsResult = await defaultsPromise;
      logger.info("omp.defaults_probe", {
        ms: Math.round(performance.now() - defaultsStarted),
        cache: cacheStatus,
      });
      if (capabilityResult !== undefined) {
        logger.info("capabilities.probe", {
          available: Object.values(capabilityResult.capabilities).filter(
            (capability) => capability?.state === "available",
          ).length,
          unavailable: Object.values(capabilityResult.capabilities).filter(
            (capability) => capability?.state !== "available",
          ).length,
          timed_out: probeTimedOut(capabilityResult),
          ms: Math.round(performance.now() - capabilityStarted),
          cache: cacheStatus,
        });
      }
    }
  } else {
    const defaultsStarted = performance.now();
    defaultsResult = await probeOmpDefaults(defaultsProbe);
    logger.info("omp.defaults_probe", {
      ms: Math.round(performance.now() - defaultsStarted),
      cache: cacheStatus,
    });
  }
  logger.info("omp.probe", {
    status: probe.health.status,
    version: probe.version,
    detail: probe.health.detail,
    ms: ompProbeMs,
    cache: cacheStatus,
  });
  let capabilities = CapabilityMap.parse({});
  if (capabilityResult !== undefined) {
    if (probeTimedOut(capabilityResult)) {
      health = { status: "unhealthy", detail: OMP_PROBLEM.checksTimedOut };
      logger.error("capabilities.probe_failed", {
        message: "the capability probe ran out of time twice",
        cache: cacheStatus,
      });
    } else {
      capabilities = capabilityResult.capabilities;
    }
  }
  if (
    cacheIdentity !== undefined &&
    capabilityResult !== undefined &&
    health.status === "ok" &&
    !probeTimedOut(capabilityResult) &&
    "defaults" in defaultsResult.loaded
  ) {
    await writeProbeCache(
      appDataDir,
      cacheIdentity,
      capabilityResult.raw,
      defaultsResult.loaded.defaults,
      defaultsResult.loaded.registryKeys,
    ).catch((error: unknown) =>
      logger.warn("omp.probe_cache_write_failed", {
        message: error instanceof Error ? error.message : String(error),
      }),
    );
  }
  const instanceId = crypto.randomUUID();
  const omp = health.status === "ok" && probe.version !== null ? { version: probe.version } : null;
  /** pi, where its program is. */
  const withPi = (): readonly Harness[] => {
    const command = piCommand(chatHostBinary);
    if (command === null) return [];
    const log = chatLog(logger, "pi");
    const onProblem = (reason: string): void => log.warn("harness.does_not_start", { reason });
    return [piHarness({ appDataDir, homeDir, command, onProblem })];
  };
  const harnesses = new Harnesses(
    ompHarness({
      agentDir,
      env,
      homeDir,
      chatCommand: chats,
      program: {
        version: OMP_VERSION,
        methods: (capabilityResult?.evidence ?? [])
          .filter((each) => each.status === "available")
          .map((each) => each.command),
        features: CHAT_HOST_FEATURES,
      },
      problem:
        health.status === "ok" ? null : (health.detail ?? "The chat's program is unavailable"),
      lease: leaseProbe,
      signedInAt: (provider) => lastSignIn(providerAccountStore.dbPath, provider),
      beside: ({ folder }) => {
        const agent = agentStore.ofFolder(folder);
        const own = agent === undefined ? null : startOf(agent, agentStore.madeOf(agent.id));
        return {
          args: [...(options.ompArgs ?? []), ...(own?.args ?? [])],
          env: own?.env ?? {},
        };
      },
    }),
    options.harnesses?.({ appDataDir, homeDir }) ?? withPi(),
    OMPS_OWN,
    () => ({
      [YOUR_YES_VARIABLE]: JSON.stringify(yourYes.lines),
      [PERSONS_FOLDER_VARIABLE]: agentDir,
      [CHATS_VARIABLE]: JSON.stringify(
        [harnesses.omp, ...harnesses.others].map(({ root }) => root),
      ),
    }),
  );
  // What a chat may hold that its session file does not: an unsent draft, a message queued for it, a usage mark or budget.
  // Set once those stores exist; until then (the hosts an earlier server left are taken over first) a chat counts as
  // holding something, so no chat is stopped early on a guess.
  let holdsBesidesFile: (threadId: ThreadId) => boolean = () => true;
  // The agents, each with the folder its chats start in: only the server starts chats there.
  const browserPort = Number(env.OMP_APP_BROWSER_PORT ?? SERVER_BROWSER_PORT);
  // The app's own browser, made below: where another program has its port, it listens on another.
  let ownBrowser: ServerBrowser | null = null;
  // The chats' door to the person's own browser. Chats that outlive this server know its address: it keeps its port.
  const doorFile = join(appDataDir, "browser-door.json");
  const doorSaved = await Bun.file(doorFile)
    .json()
    .catch(() => null);
  const doorPort = Number(doorSaved?.port) || 0;
  const barSecret: string = doorSaved?.secret ?? crypto.randomUUID();
  const browserDoor = new BrowserDoor({
    port: doorPort,
    logger,
    // The person's browser is signed in to the app as them: a chat that drove its page would write as them.
    ownOrigins: () => [
      `http://127.0.0.1:${appPort}`,
      `http://localhost:${appPort}`,
      ...(remote?.origin ? [remote.origin] : []),
    ],
  });
  if (browserDoor.port !== doorPort || doorSaved?.secret === undefined)
    await Bun.write(doorFile, JSON.stringify({ port: browserDoor.port, secret: barSecret }));
  Bun.env[BROWSER_DOOR_ENV] = browserDoor.address;
  // Who may use it; made below, once there are chats to ask in.
  let browserUses: ChatsInBrowser | null = null;
  const agentStore = await AgentStore.open(join(appDataDir, "agents"), {
    appPorts: () => [
      EDGE_RELAY_PORT,
      browserDoor.port,
      browserPort,
      ownBrowser?.port ?? 0,
      options.port ?? 0,
    ],
    onUnreadable: (folder, reason) => logger.warn("agents.unreadable", { folder, reason }),
  });
  const agentChats = await ChatBook.open(join(agentStore.folder, "chats.txt"), (problem) =>
    logger.warn("agents.chat_book", { problem }),
  );
  const spending = new Spending();
  const sessionsRoot = harnesses.omp.root;
  const fence = new AgentsFence({
    store: agentStore,
    book: agentChats,
    home: homeDir,
    sessionsRoot,
  });
  neverRunGitIn(agentStore.folder);
  /** The person's folders that agents may change. */
  const changedByAgents = () => agentStore.list().flatMap(({ can }) => can.writes);
  // The person's MCP servers, for the chats whose harness runs none itself.
  const mcpServers = mcpProgram({
    program: chatHostProgram({ binary: chatHostBinary }),
    env: chatEnvironment(env),
    cwd: launchFolder,
    // As omp's behind an agent's wall.
    withheld: (folder) => agentStore.ofFolder(folder) !== undefined,
  });
  // The agents at work, once they are made: chats of the server before ask for them as soon as they are taken over.
  const agentsThere = Promise.withResolvers<AgentsRuntime>();
  // The saved secrets, asked for by the same chats before they can be read.
  const secretsThere = Promise.withResolvers<SecretStoreService>();
  // Why agents' chats run without their wall here; null: they are behind one.
  const noWall = detachedHosts
    ? await whyNoWall()
    : "The app keeps an agent in only where chats run beside the server (OMP_APP_DETACHED_HOSTS=1), and here they are part of it.";
  if (noWall !== null) logger.info("agents.no_wall", { reason: noWall });
  else wallGitIn((folder, gitEnv) => wallForGit(folder, changedByAgents(), homeDir, gitEnv));
  const processRegistry = new OmpProcessRegistry({
    ...(options.idleCloseMs === undefined ? {} : { idleCloseMs: options.idleCloseMs }),
    // A chat that never got a message has no session file yet (omp writes it after the first reply), and holds nothing
    // else a person would miss. The chat kept ready in each folder (`provisional-…`) is not one a person left. The
    // runtime does not exist yet: it is asked when needed.
    isUnused: (threadId) => {
      if (threadId.startsWith("provisional-") || a0Runtime.signsIn(threadId)) return false;
      const file = a0Runtime.sessionFileOf(threadId);
      return file !== undefined && !existsSync(file) && !holdsBesidesFile(threadId);
    },
    createProcess: (chat) => {
      const { threadId, folder, goesOn } = chat;
      const file = goesOn === "newest" ? undefined : goesOn;
      const agent = fence.starting(folder, file, chat.harness);
      if (agent === undefined) agentStore.stays.clear(folder);
      const start = { threadId, folder, program: () => harnesses.start(chat) };
      const log = chatLog(logger, chat.harness);
      if (!detachedHosts) return logOmpProcess(spawnOmpProcess(start), log);
      return logOmpProcess(
        spawnDetachedOmpProcess({
          ...start,
          hostsDir: hostsFolder(appDataDir, env, chat.harness),
          systemdScope,
          ...(agent === undefined
            ? {}
            : { memoryMax: AGENT_MEMORY_MAX, cpuWeight: AGENT_CPU_WEIGHT }),
          ...(agent === undefined || noWall !== null
            ? {}
            : { wall: agentStore.wallOf(agent, { home: homeDir, agentDir }) }),
        }),
        log,
      );
    },
  });
  const replay = new EventReplayHub();

  const newerHarnessOf = (threadId: ThreadId): Promise<string | null> =>
    newerHarness(
      join(appDataDir, "chats"),
      harnesses.others.map(({ id }) => id),
      threadId,
    );
  const resolveThread: A0PortContext["resolveThread"] = async (threadId, _signal) => {
    // Looked for first: for an id that is nowhere the store reads the head of every chat's file.
    const newer = await newerHarnessOf(threadId);
    if (newer !== null) throw new NewerChat(newer);
    const file = await sessionFileStore.resolveThread(threadId);
    if (file === undefined) return undefined;
    return {
      threadId,
      folderPath: FolderPath.parse(file.cwd),
      sessionFile: SessionFilePath.parse(file.sessionFile),
    };
  };
  const latestThread: A0PortContext["latestThread"] = async (folderPath, harness, _signal) => {
    const listed = await sessionFileStore.listSessions({
      folder: folderPath,
      harnesses: harness !== undefined,
    });
    const newest = newestContinuableChat(
      listed.sessions.filter((chat) => chat.harness === harness),
    );
    if (newest === undefined) return undefined;
    return {
      threadId: ThreadId.parse(newest.id),
      sessionFile: SessionFilePath.parse(newest.sessionFile),
    };
  };
  let launchToken = "";
  const fileWatch = options.fileWatch ?? new FileWatchRegistry();
  const usageLimitStore = createUsageLimitStore({ env, command: ompCmd });
  // The limits of each other harness's accounts beside omp's. The server reads them itself, so every page follows them and
  // the usage pause judges them (#2781).
  const limitsByHarness = new LimitsByHarness(
    usageLimitStore,
    new Map(
      [...harnesses.limits()].map(([id, { name, program }]) => [
        id,
        createUsageLimitStore({ env, command: program, name }),
      ]),
    ),
  );
  limitsByHarness.watch((harness) =>
    processRegistry.held().some(({ threadId }) => processRegistry.harnessOf(threadId) === harness),
  );
  // Each window's readings over the last day, kept on disk, for its pace on the dashboard (#2836).
  const usageReadings = await UsageReadings.open(join(appDataDir, "usage-readings.json"), {
    logger,
  });
  // Each chat's part of its provider's 5-hour window (#14), from its replies and these reads. This listener comes before
  // the usage pause's, so a read reaches the parts before the pause judges the chats' budgets by them.
  const usageShares = await UsageShares.open(join(appDataDir, "usage-shares.json"), { logger });
  // The chats' helpers of the last day, for the chat list: their hosts say who works, and forget those that ended.
  const helpers = await ChatHelpersBook.open(join(appDataDir, "helpers.json"), { logger });
  let limits: UsageLimitsResult | undefined;
  usageLimitStore.subscribe((result) => {
    limits = lastGood(limits, result);
  });
  limitsByHarness.subscribe((result, harness) => {
    usageReadings.add(result);
    usageShares.onReading(result, (meter) => limitsByHarness.covers(harness, meter));
  });
  // The to-do list for you and your chats' agents (D7), kept in the app's data folder.
  const todoStore = await TodoStore.open(appDataDir, {
    onUnreadable: (movedTo, reason) => logger.warn("todos.unreadable", { movedTo, reason }),
  });
  // Device pairing: each device has a key of its own; the address a new device opens is known once the server listens.
  const devices = await openDevicePairing({ appDataDir, logger });
  // Workbench's threads (one per piece of work), kept in the app's data folder.
  const workThreadStore = await WorkThreadStore.open(appDataDir);
  // What the user wrote themselves, on their devices: one chat can quote it to another, and none can make it up.
  const usersWords = new UsersWords({ appDataDir, seal: devices.seal, logger });
  devices.seal.whenNew(() => {
    for (const { id } of workThreadStore.list())
      usersWords.asFound(id, workThreadStore.read(id)?.entries ?? []);
  });
  const deviceOf = (connectionId: string) => devices.connections.deviceOf(connectionId);
  /** Whether what comes over this connection is the user's own word. */
  const fromUser = (connectionId: string) => devices.seal.counts(deviceOf(connectionId));
  // What needs the user's own yes, told to each chat as it starts (`createProcess` above).
  const yourYes = await YourYesList.open({ appDataDir, seal: devices.seal, logger });
  const broadcastBook = await BroadcastBook.open({ appDataDir, seal: devices.seal, logger });
  const quotes = await Quotes.open({
    store: workThreadStore,
    words: {
      holds: (thread, entry) => usersWords.holds(thread, entry),
      // What the user sent to all counts as said in each chat that has it.
      inChat: async (chat) => {
        const typed = await usersWords.inChat(chat);
        const toAll = broadcastBook.saidIn(chat);
        return { newest: (fits) => typed.newest(fits) ?? toAll.newest(fits) };
      },
    },
    titleOf: (threadId) => chatTitle(threadId),
  });
  /** Whether a thread is one of this agent's: it quotes from no other. */
  const isAgentsThread = (agent: AgentId, thread: WorkThreadSummary): boolean =>
    sharedThreads.chatsOf(thread).some((each) => agentChats.agentOf(each) === agent);
  const wakes = createWakes({
    isPersistent: (threadId) => persistentBook.has(threadId),
    words: usersWords,
    threads: workThreadStore,
    chatsOf: (thread) => sharedThreads.chatsOf(thread),
  });
  // One message to all agents and chats: the chats are told here what they have not read yet.
  const broadcasts = createBroadcasts({
    book: broadcastBook,
    agentOf: (threadId) => agentChats.agentOf(threadId),
    isPersistent: (threadId) => persistentBook.has(threadId),
    tellAtWork: () => a0Runtime.tellAtWork(),
    counts: fromUser,
    publish: (stream, payload) => replay.publish(stream, payload),
  });
  // The person's persistent agents: chats of theirs that go on for good, marked in the chat list or by themselves.
  const persistentBook = await PersistentBook.open({ appDataDir, logger });
  persistentBook.subscribe((threadId) => a0Runtime.persistentChanged(threadId));
  /** A chat's row; null while its first reply runs and it has no file; undefined: there is no such chat. */
  const rowOf = async (threadId: ThreadId): Promise<SessionFile | null | undefined> => {
    const file = await sessionRowOf(threadId).catch((error: unknown) => {
      if (error instanceof AppFailure && error.appError.code === "not_found") return undefined;
      throw error;
    });
    if (file === undefined) return processRegistry.has(threadId) ? null : undefined;
    return SessionFile.safeParse(mapSession({ ...file, subagents: [] })).data;
  };
  const persistent = createPersistentChats({
    book: persistentBook,
    rowOf,
    harnessOf: (file) => harnesses.idOf(file),
    onRowChange: (listener) =>
      replay.subscribe(streamKey(SessionFileStorePort.name, "changed"), ({ payload }) => {
        const { id, kind } = payload as SessionFileChanged;
        listener(id, kind === "removed");
      }),
    isJob: (threadId) => agentChats.agentOf(threadId) !== undefined,
    counts: fromUser,
    ...(options.quietSummary === undefined ? {} : { quietSummary: options.quietSummary }),
    tellAtWork: () => a0Runtime.tellAtWork(),
    publish: (stream, payload) => replay.publish(stream, payload),
  });
  const threadEtas = await ThreadEtas.open(workThreadStore);
  const sharedThreads = await SharedThreads.open(workThreadStore);
  const putAway = await PutAway.open(workThreadStore);
  const questionTypes = await QuestionTypes.open(workThreadStore, putAway);
  const questionClocks = await QuestionClocks.open(workThreadStore, putAway);
  const threadPlans = await ThreadPlans.open(workThreadStore, Date.now, (problem) =>
    logger.warn("threads.plans_unreadable", { problem }),
  );
  /** A chat's name as the chat list shows it, for the changes its agent makes to the to-do list. */
  const chatTitle = (threadId: ThreadId): Promise<string | null> =>
    runningChatTitle(threadId, {
      sessionFileOf: (id) => a0Runtime.sessionFileOf(id),
      readFile: (sessionFile) => sessionFileStore.readSessionRow(sessionFile),
      findById: (id) => sessionFileStore.findSession(id),
      display: sessionDisplayTitle,
    }).catch(() => null);
  // The network log beside the server's log (`netlog/`): each link's round trips, calls and bytes, for measuring the
  // owner's real links. Only in a run that keeps a log.
  const netLog =
    options.logger === undefined
      ? undefined
      : new NetLog({ dir: join(dirname(logger.path), "netlog"), paths: readTailnetPaths });
  const resting = new RestingLinks();
  const links = new OpenLinks();
  const readChats = new ReadChats(replay, (threadId) => processRegistry.busyOf(threadId) === true);
  processRegistry.onBusyChange((threadId, busy) => {
    if (busy) readChats.works(threadId);
  });
  // What the person could notice in their apps, with what each app did around it and whose it was, beside the network log.
  const moments =
    options.logger === undefined
      ? undefined
      : new Moments({ dir: join(dirname(logger.path), "moments"), server: serverVersion });
  // The slow-load and lost-send alarm over what devices and the server time: every alert goes to the log; the main chat
  // gets one report of what is new every hour, none when nothing is.
  const alertReport = new AlertReport();
  const alerts = new AlertWatch({
    logged: (alert) => {
      logger?.warn("alert", { ...alert });
      alertReport.add(alert);
    },
    timed: (device, open) => alertReport.opened(device, open),
  });
  const alertReportTimer = setInterval(() => {
    const words = [
      ...(moments === undefined ? [] : [momentsReport(moments.take())]),
      alertReport.take(REPORT_EVERY_MS),
    ].filter((each) => each !== null);
    const main = workThreadStore.mainChat();
    if (words.length === 0 || main === null) return;
    void threadRelay
      .news(main, withAppNotice("slow", words.join("\n")))
      .catch((error: unknown) => logger?.warn("alert.not_told", { error: String(error) }));
  }, REPORT_EVERY_MS);
  alertReportTimer.unref?.();
  // One chat's agent opens a thread for another; their posts in it reach each other as notices, now or once free.
  const threadRelay: ThreadRelay = {
    tell: (threadId, text, id) => taskQueue.tell(threadId, text, id === undefined ? {} : { id }),
    news: async (threadId, text, id) => {
      const notice = splitAppNotice(text);
      const waits = notice !== null && persistentBook.sleeps(threadId);
      if (waits) persistentBook.keepNews(threadId, notice);
      else await threadRelay.tell(threadId, text, id);
      return waits;
    },
    known: async (threadId) =>
      a0Runtime.sessionFileOf(threadId) !== undefined ||
      (await sessionFileStore.findSession(threadId)) !== undefined,
    titleOf: chatTitle,
  };
  // Times at which a chat of the person's is told something, set by them or by the chat itself.
  const wakeUps = createWakeUps({
    book: await WakeUpBook.open({ appDataDir, logger }),
    // (Not said to be gone while its file cannot be read: that fails, and is tried again.)
    known: async (threadId) =>
      processRegistry.has(threadId) ||
      (await newerHarnessOf(threadId)) !== null ||
      (await sessionFileStore.resolveThread(threadId)) !== undefined,
    titleOf: chatTitle,
    isJob: (threadId) => agentChats.agentOf(threadId) !== undefined,
    tell: (threadId, text, extras) => taskQueue.tell(threadId, text, extras),
    waits: (threadId, words) => taskQueue.noticeWaits(threadId, words),
    takeBack: (threadId, words) => taskQueue.takeBackNotice(threadId, words),
    counts: fromUser,
    publish: (stream, payload) => replay.publish(stream, payload),
    onProblem: (problem) => logger.warn("wake_ups.not_rung", { problem }),
  });
  const a0Context: A0PortContext = {
    processRegistry,
    newChatsReady,
    // A chat kept ready starts the programs its folder names, with nobody there to have asked for it.
    noChatAhead: (folder) =>
      agentStore.ofFolder(folder) !== undefined || isChanged(folder, changedByAgents()),
    harnesses,
    startsChangedAt: () => yourYes.changedAt,
    alerts,
    ...(netLog === undefined ? {} : { netLog }),
    ...(moments === undefined ? {} : { moments }),
    appHeard: (connectionId, app) => deviceVersions.heard(connectionId, app),
    resting,
    links,
    readChats,
    usageResumeFile: join(appDataDir, "usage-resume.json"),
    signInResumeFile: join(appDataDir, "sign-in-resume.json"),
    waitingMessagesDir: join(appDataDir, "waiting-messages"),
    takenSendsFile: join(appDataDir, "taken-sends.json"),
    cutOffBy: async (sessionFile, at) => {
      const booted = Date.now() - uptime() * 1_000;
      // Written on since the computer was started, by a version from before these notes: this one is from long ago.
      const old = at < booted && (await stat(sessionFile)).mtimeMs > booted;
      if (at < booted && !old) return "the computer was started again";
      // A host that outlives the server finishes its reply, and then hands the chat back.
      const finished = (detachedHosts || old) && (await statusAtEnd(sessionFile)) === "complete";
      return finished ? null : "the app had ended with it";
    },
    saidSince,
    updateHoldFile: join(appDataDir, "update-hold.json"),
    ompUpdates: {
      status: join(appDataDir, "omp-update.json"),
      settings: join(appDataDir, "omp-update-settings.json"),
      request: join(appDataDir, "omp-update-request.json"),
    },
    appUpdates: new AppUpdater({
      dir: join(appDataDir, "updates"),
      installed: serverVersion,
      ompStatus: join(appDataDir, "omp-update.json"),
      othersChats: () => hasOthersChats(join(appDataDir, "chats")),
      ...(options.askReleases === undefined ? {} : { fetch: options.askReleases }),
    }),
    usagePauseFile: join(appDataDir, "usage-pause.json"),
    usagePauseExtrasFile: join(appDataDir, "usage-pause-extras.json"),
    usageShares,
    helpers,
    usageLimits: limitsByHarness,
    usagePace: () => usageReadings.pace(),
    admitChat: (folder, chat) =>
      fence.admit(folder, chat, (threadId) => sessionFileStore.named(threadId)),
    isAgentsChat: (threadId) => agentChats.agentOf(threadId) !== undefined,
    persistent: persistent.marks,
    wakeUps: wakeUps.ofChat,
    toTell: {
      waiting: (threadId) => [
        ...persistentBook.toTell.waiting(threadId),
        ...broadcasts.toTell.waiting(threadId),
      ],
      told: (threadId, id) => {
        persistentBook.toTell.told(threadId, id);
        broadcasts.toTell.told(threadId, id);
      },
    },
    said: {
      sent: (threadId, text, connection) => {
        browserUses?.heard(threadId);
        usersWords.sent(threadId, text, deviceOf(connection));
      },
      moved: (from, to, same) => {
        if (same) browserUses?.moved(from, to);
        else browserUses?.left(from, to);
        void usersWords.moved(from, to);
      },
    },
    todos: {
      agentCall: async (chat, call, name) => {
        // Asked for by whatever runs behind an agent's wall, whether or not the chat has the tool.
        const agent = chat.folder === null ? undefined : agentStore.ofFolder(chat.folder);
        return agent?.can.tools.includes("shared_todos") === false
          ? NOT_THIS_AGENTS_LIST
          : answerAgentCall(
              todoStore,
              { ...chat, title: await chatTitle(chat.threadId) },
              call,
              name,
            );
      },
    },
    threads: {
      agentCall: async (chat, call, id) => {
        // Chats an earlier server left running call as soon as they are taken over, before the queue of messages is made.
        await agentsThere.promise;
        const agent = chat.folder === null ? undefined : agentStore.ofFolder(chat.folder);
        return answerThreadCall(
          workThreadStore,
          { ...chat, title: await chatTitle(chat.threadId) },
          call,
          {
            relay: threadRelay,
            call: id,
            etas: threadEtas,
            shared: sharedThreads,
            types: questionTypes,
            clocks: questionClocks,
            plans: threadPlans,
            quotes,
            takesRequests: () => persistentBook.takesRequests(),
            mayWake: wakes(chat.threadId),
            agents: {
              list: async () => (await agentsThere.promise).taking(),
              hand: async (to, given) => (await agentsThere.promise).hand(to, given),
            },
            chatFile,
            ...(agent === undefined
              ? {}
              : {
                  own: (thread) => isAgentsThread(agent.id, thread),
                  pictureFor: (file) => agentStore.pictureFor(agent.id, file),
                }),
          },
        );
      },
    },
    agentNotes: {
      agentCall: async (chat, call, id) => (await agentsThere.promise).notesCall(chat, call, id),
    },
    broadcasts: answerAgentSends({
      book: broadcastBook,
      agentOf: (threadId) => {
        const agent = agentChats.agentOf(threadId);
        return agent === undefined ? undefined : agentStore.get(agent);
      },
      mayTellAll: (threadId) => persistentBook.mayTellAll(threadId),
      titleOf: chatTitle,
      quotes,
      sees: isAgentsThread,
      tellAtWork: () => a0Runtime.tellAtWork(),
      note: async (threadId, text) => {
        const thread = (await agentsThere.promise).jobs.threadOf(threadId);
        if (thread !== null)
          await workThreadStore.post(thread, { type: "update", text }, { kind: "app" });
      },
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }),
    secretsFor: async (folder, known, signal) => {
      // An agent's chat has none of the person's, as omp's behind an agent's wall.
      if (agentStore.ofFolder(folder) !== undefined)
        throw new Error("An agent's chat has no saved secrets.");
      return (await secretsThere.promise).forChat(folder, known, signal);
    },
    mcpServers,
    browserFor: async (folder, chat) => {
      // The person's browser is signed in as them, and the app's holds what they signed in to there.
      if (agentStore.ofFolder(folder) !== undefined)
        throw new Error("An agent's chat has no browser.");
      return browserRuntime.forChat(chat);
    },
    replay,
    resolveThread,
    newestCopy: (sessionFile, threadId) => sessionFileStore.newestCopy(sessionFile, threadId),
    sessionFileGone: (sessionFile) => sessionFileStore.isGone(sessionFile),
    latestThread,
    capabilities,
    usableModels: () => listUsableModels(ompCmd, env, launchFolder),
    serverInfo: {
      instanceId,
      serverVersion,
      launchFolder: FolderPath.parse(launchFolder),
      omp,
      ...(options.logger === undefined ? {} : { logFile: logger.path }),
    },
    health,
    fileWatch,
    logger,
    ...(options.logger === undefined
      ? {}
      : {
          debugReport: async () => {
            const now = new Date();
            await logger.flush();
            return {
              fileName: debugReportFileName(now),
              text: buildDebugReport({
                directory: dirname(logger.path),
                version: serverVersion,
                now,
                omp: { path: ompCmd.join(" "), version: probe.version },
                processes: await listProcesses(process.pid, hostsFolder(appDataDir, env)),
                secrets: [launchToken],
              }),
            };
          },
        }),
  };
  const a0Runtime = createA0Runtime(a0Context);
  // D2: the hosts an earlier server left running are taken over before any browser is taken, so a chat that kept running
  // through the restart goes on here. A host on another omp or an older build of the app is restarted on this one between
  // turns (`restartsWhenSettled`); one on another protocol finishes its turn and hands its chat back.
  const closing = new AbortController();
  const takeOver = async (harness?: Harness): Promise<void> => {
    const log = chatLog(logger, harness?.id);
    const found = await adoptRunningHosts({
      hostsDir: hostsFolder(appDataDir, env, harness?.id),
      protocol: CHAT_HOST_PROTOCOL_VERSION,
      closing: closing.signal,
      adopt: (process, hello) => {
        fence.found(hello.session);
        a0Runtime.adopt(logOmpProcess(process, log), hello, {
          restartWhenSettled: restartsWhenSettled(hello, (harness ?? harnesses.omp).program),
        });
      },
      handingBack: (threadId) => a0Runtime.handingBack(threadId),
      onFailed: (threadId, error) =>
        log.warn("omp.host_adopt_failed", {
          threadId,
          error: error instanceof Error ? error.message : String(error),
        }),
    });
    if (found.adopted + found.handedBack + found.silent > 0)
      log.info("omp.hosts_found", { ...found });
  };
  if (detachedHosts)
    await Promise.all([takeOver(), ...harnesses.others.map((harness) => takeOver(harness))]);
  // Set below, with agent access: what a deleted chat asked for and was given on other computers ends with it.
  let chatDeleted: (threadId: ThreadId) => void = () => undefined;
  const sessionFileStore = createServerSessionFileStore({
    sessionsRoot,
    others: harnesses.others,
    fenced: (bucket, chat) => fence.chat(bucket, chat),
    home: homeDir,
    appDataDir,
    chats: processRegistry,
    // A chat that is open outside the app: the store refuses to delete it, and lists it as held.
    leaseProbe: async (id, file) => {
      const chat = { id: id as ThreadId, file: file as SessionFilePath };
      const held = await harnesses.of(file).heldElsewhere(chat);
      return held === "unknown" ? held : held === "yes";
    },
    views: a0Runtime.views,
    firstPromptOf: (threadId) => a0Runtime.firstPromptOf(threadId),
    deleted: (id) => {
      const threadId = ThreadId.parse(id);
      a0Runtime.forgetWaiting(threadId);
      browserUses?.forgotten(threadId);
      chatDeleted(threadId);
      return usersWords.forgotten(threadId);
    },
  });
  void a0Runtime.goOnWithWaiting();
  // The questions chats asked with ask_async before Workbench, carried into threads once, in the background.
  void (async () => {
    const old = await readWaitingQuestions(appDataDir);
    if (old === null) return;
    const made = await carryOverQuestions(workThreadStore, old.chats, chatTitle, old.file);
    logger.info("threads.questions_carried_over", { threads: made });
  })().catch((error: unknown) =>
    logger.warn("threads.carry_over_failed", {
      error: error instanceof Error ? error.message : String(error),
    }),
  );
  const resolveSession = async (threadId: ThreadId): Promise<CommandSession> => {
    const session = a0Runtime.commandSessionFor(threadId);
    if (session === undefined) {
      throw new AppFailure({
        code: "not_found",
        message: `The chat ${threadId} is not open`,
        retryable: false,
      });
    }
    return session;
  };
  const configStore = await createConfigStoreWithOmpDefaults(
    {
      env,
      homeDir,
      agentDir,
      appDataDir,
      environmentValues: (projectDir) =>
        ompEnvironmentValues({ processEnv: env, homeDir, agentDir, projectDir }),
      watchRegistry: fileWatch,
      environmentVariables: ompEnvironmentVariableNames,
    },
    {
      command: ompCmd,
      launchDirectory: launchFolder,
      pathEnvironment: env.PATH ?? "",
    },
    defaultsResult,
  );
  const draftStore = createDraftStore({
    env,
    homeDir,
    appDataDir,
    watchRegistry: fileWatch,
    onError: (error) => logger.warn("drafts.error", { detail: error.appError.message }),
  });
  const checkpointStore = new CheckpointStoreService({
    appDataDir,
    onError: (error) => logger.warn("checkpoints.error", { detail: error.appError.message }),
  });
  const attachmentStore = new AttachmentStoreService({
    appDataDir,
    referencedAttachments: () => draftStore.referencedAttachments(),
  });
  const sessionImportStore = createSessionImportStore();
  await attachmentStore.cleanup({ orphanAgeMs: 24 * 60 * 60 * 1000 });
  const ompCommandGateway = createOmpCommandGateway({ resolveSession });
  const backgroundJobStopStore = new BackgroundJobStopStoreService({
    env,
    homeDir,
    appDataDir,
    onError: (error) => logger.warn("background-job-stops.error", { detail: String(error) }),
  });
  const sessionPinStore = createSessionPinStore({
    env,
    homeDir,
    agentDir,
    watchRegistry: fileWatch,
  });
  const modelPreferenceStore = new ModelPreferenceStoreService({ appDataDir });
  const appLookStore = new AppLookStoreService({ appDataDir });
  const newChatStore = new NewChatStoreService(appDataDir);
  const speechSettings = new SpeechSettingsStore({ appDataDir });
  const speechRecordings = new SpeechRecordings({ settings: speechSettings, appDataDir, logger });
  // Pieces a restart left untranscribed go back into the queue; old recordings are swept.
  void speechRecordings
    .start()
    .catch((error) => logger.error("speech.start_failed", { error: String(error) }));
  const secretStore = new SecretStoreService({
    agentDir,
    hideSecrets: hideSecretsThrough(configStore),
    watchRegistry: fileWatch,
    onError: (error) =>
      logger.warn("secrets.error", {
        detail: error instanceof Error ? error.message : String(error),
      }),
  });
  secretsThere.resolve(secretStore);
  const providerAccountStore = createProviderAccountStore({ env, homeDir, agentDir });
  const extensionCatalog = createExtensionCatalog({
    env,
    homeDir,
    agentDir,
    watchRegistry: fileWatch,
  });
  const memoryStore = createMemoryStore({ gateway: ompCommandGateway });
  const ruleStore = createRuleStore({
    env,
    homeDir,
    agentDir,
    watchRegistry: fileWatch,
    onError: (error) => logger.warn("rules.error", { detail: error.appError.message }),
  });
  const githubRefs = createGithubRefs({ env });
  const planDocumentStore = createPlanDocumentStore({ appDataDir });
  const urlCatalog = createUrlCatalog({
    loadResources: async (): Promise<readonly UrlCatalogResourceInput[]> => {
      const [rules, extensions] = await Promise.all([
        ruleStore.list({ scope: "global", folder: null }),
        extensionCatalog.list({ folder: null }),
      ]);
      return [
        ...rules.rules.map((rule) => ({
          scheme: "rule" as const,
          value: rule.id,
          label: rule.name,
          kind: "rule" as const,
          source: "omp" as const,
        })),
        ...extensions.extensions
          .filter(
            (extension) => extension.source === "skill" || extension.capabilities.includes("skill"),
          )
          .map((skill) => ({
            scheme: "skill" as const,
            value: skill.id,
            label: skill.name,
            ...(skill.description === undefined ? {} : { description: skill.description }),
            kind: "skill" as const,
            source: "omp" as const,
          })),
      ];
    },
    subscribeInvalidation: (invalidate) => {
      const unsubscribeRules = ruleStore.subscribe({ scope: "global", folder: null }, () =>
        invalidate(),
      );
      const unsubscribeExtensions = extensionCatalog.subscribe(null, () => invalidate());
      return () => {
        unsubscribeRules();
        unsubscribeExtensions();
      };
    },
  });
  const publish = replay.publish.bind(replay);
  const watchStreamActivity = replay.registerStreamActivity.bind(replay);
  const pasteFileStore = createPasteFileStore();
  // The Files panel (#2782): its uploads and trash under app data; the log names each change's device, known once
  // device pairing below is open (a handler runs only after that).
  const workspaceFiles = createWorkspaceFiles({
    appDataDir,
    env,
    fileWatch,
    logger,
    deviceOf: (connectionId) => devices.connections.deviceOf(connectionId),
  });
  const a1Context: A1PortContext = {
    mcpChanged: mcpServers.changed,
    mcpServersOf: (threadId) => {
      const folder = processRegistry.folderOf(threadId);
      if (folder === undefined || processRegistry.harnessOf(threadId) === undefined)
        return undefined;
      return mcpServers.now(folder).then((now) => now ?? { version: "", servers: [], tools: [] });
    },
    sessionFileStore,
    processBusy: processRegistry,
    processPause: processRegistry,
    processTitles: processRegistry,
    processContinue: a0Runtime.continuing,
    processUsagePause: a0Runtime.usagePauses,
    helperEnds: (sessionFile) => helpers.endsOf(sessionFile),
    configStore,
    checkpointStore,
    draftStore,
    ompCommandGateway,
    backgroundJobStopStore,
    sessionPinStore,
    modelPreferenceStore,
    appLookStore,
    newChatStore,
    speechSettings,
    speechRecordings,
    secretStore,
    providerAccountStore,
    usageLimitStore,
    limitsByHarness,
    usageReadings,
    agentDir,
    extensionCatalog,
    memoryStore,
    ruleStore,
    sessionImportStore,
    attachmentStore,
    pasteFileStore,
    workspaceFiles,
    githubRefs,
    urlCatalog,
    planDocumentStore,
    readWorkspaceState,
    searchWorkspaceFiles,
    readHostMetadata,
    publish,
    watchStreamActivity,
    openSessionFile: (threadId) => a0Runtime.sessionFileOf(threadId),
    logger,
  };
  const uiRoot = options.uiRoot ?? resolve(import.meta.dir, "../../..", "apps/ui/dist");
  const appUpdatesDir = join(appDataDir, "app-updates");
  const deviceVersions = new DeviceVersions({
    file: join(appDataDir, "device-versions.json"),
    release: serverVersion,
    uiRoot,
    updatesDir: appUpdatesDir,
    deviceOf: (connectionId) => devices.connections.deviceOf(connectionId),
    ...(options.askReleases === undefined ? {} : { fetch: options.askReleases }),
  });
  // Agent access to enrolled machines (#20): off unless `OMP_APP_DEVICE_ACCESS=1` and the app has its https address,
  // which machines enroll with and sign into their answers. What a chat waits for there (its access, a folder) reaches it
  // as a notice through the queue of messages for chats, set up below.
  let accessNotice: (threadId: string, text: string) => void = () => undefined;
  /** The notifications, which a request for a computer goes out with too: its person may be anywhere. */
  const accessNews = new Set<(news: JobNews) => void>();
  const deviceAccess =
    env.OMP_APP_DEVICE_ACCESS === "1" && remote !== undefined
      ? await openDeviceAccess({
          appDataDir,
          env,
          serverOrigin: remote.origin,
          desk: devices.desk,
          proxyCommand: [env.OMP_APP_BIN ?? Bun.which("omp-app") ?? "omp-app", "device-ssh"],
          // The chat's name, as the chat list shows it, for the computer's person to recognise it.
          chatName: (threadId) => chatTitle(ThreadId.parse(threadId)),
          // The chat a chat process belongs to, by the systemd scope its process runs in (`/proc/<pid>/cgroup`).
          threadOfScope: (scopeId) =>
            processRegistry.list().find((entry) => {
              if (entry.pid === undefined) return false;
              try {
                return chatScopeOf(readFileSync(`/proc/${entry.pid}/cgroup`, "utf8")) === scopeId;
              } catch {
                return false;
              }
            })?.threadId ?? null,
          onMachinesChanged: (machines) =>
            deviceAccessPublishers(publish).machinesChanged(machines),
          onActivity: (activity) => deviceAccessPublishers(publish).activity(activity),
          onWorkChanged: (work) => deviceAccessPublishers(publish).workChanged(work),
          onAsked: ({ threadId, chat, alias, waits }) => {
            const says = `Asks for access to ${alias}`;
            const news = { title: chat, says, chat: ThreadId.parse(threadId), done: false };
            for (const tell of accessNews) tell({ ...news, still: waits });
          },
          questions: accessQuestions(workThreadStore, sharedThreads, questionTypes),
          notify: (threadId, text) => accessNotice(threadId, text),
          // A chat at work hears it at its next step, any other with its next turn: an end is no reason to begin one.
          news: (threadId, text) => {
            const chat = ThreadId.safeParse(threadId).data;
            if (chat === undefined) return;
            persistentBook.keepNews(chat, { source: "agent-access", text });
            a0Runtime.tellAtWork();
          },
          logger,
        }).catch((error: unknown) => {
          // Another server of this account runs agent access in the same runtime folder: it keeps it, and this one
          // runs without (a second server must not take or remove the first one's socket and ssh files).
          logger?.warn("device_access.unavailable", {
            reason: error instanceof Error ? error.message : String(error),
          });
          return undefined;
        })
      : undefined;
  chatDeleted = (threadId) =>
    void deviceAccess?.asks
      .chatGone(threadId)
      .catch((error: unknown) =>
        logger.warn("device_access.chat_gone_failed", { error: String(error) }),
      );
  // Chats started from now on are told which computers they reach and how (the chat host reads this file).
  if (deviceAccess !== undefined) Bun.env[ACCESS_SSH_CONFIG_ENV] = deviceAccess.files.configPath;
  let appAddress = "";
  let appPort: number | undefined;
  // omp's statistics page, run when the dashboard first opens it (#2836 D6).
  const ompStats = new OmpStats({
    command: ompCmd,
    env,
    folder: join(appDataDir, "stats-bin"),
    logger,
  });
  // Pages and services of this machine opened to the paired devices (#2788).
  const shares = createSharesRuntime({
    pairing: devices,
    publish,
    chats: () =>
      processRegistry
        .list()
        .flatMap((entry) =>
          entry.pid === undefined ? [] : [{ pid: entry.pid, threadId: entry.threadId }],
        ),
    appPort: () => appPort,
    // Where shares open: the address this names, else the machine's Tailscale address when it has one.
    ...(env.OMP_APP_SHARE_ADDRESS === undefined
      ? {}
      : { address: () => env.OMP_APP_SHARE_ADDRESS ?? null }),
    stats: ompStats,
    // Whether a chat's service is shared by itself (the Ports panel).
    settingsFile: join(appDataDir, "shares-settings.json"),
    keptFile: join(appDataDir, "shares.json"),
    logger,
  });
  // The to-do list's port: the pages' changes, and `changed` to every device after anyone's; its copy in SiYuan, when set.
  const siyuanCopy = await SiyuanMirror.open(appDataDir, todoStore, {
    onProblem: (problem) => logger.warn("todos.siyuan_copy", { problem }),
  });
  const todos = createTodosRuntime({ store: todoStore, mirror: siyuanCopy, publish });
  // The status hub (A0.status): what panels show of the app and of each chat, sent only when it changes, and read only
  // while a page follows it. The running list is read on its port's own `changed` event (the changes of a turn's end
  // coalesced: read at the bare busy signal, the list still said running), the to-dos on their store's; a chat's jobs
  // and subagents come from its host, each second while followed.
  const runningChanged = streamKey(RunningChatsPort.name, "changed");
  const status = createStatusRuntime({
    sections: [
      {
        name: "running",
        scope: "app",
        read: () =>
          Promise.resolve(
            runningChats.registration.handlers.list?.({}, undefined as never) as Promise<unknown>,
          ),
        watch: (_threadId, changed) => replay.subscribe(runningChanged, () => changed()),
      },
      ...(harnesses.others.length === 0
        ? []
        : [
            {
              name: RUNNING_HARNESSES_SECTION,
              scope: "app" as const,
              read: async () => runningChats.harnesses(),
              watch: (_threadId: string | null, changed: () => void) =>
                replay.subscribe(runningChanged, () => changed()),
            },
          ]),
      {
        name: READ_CHATS_SECTION,
        scope: "app",
        read: async () => readChats.list(),
        watch: (_threadId, changed) => readChats.subscribe(changed),
      },
      {
        name: "todos",
        scope: "app",
        read: async () => todoStore.board(),
        watch: (_threadId, changed) => todoStore.subscribe(() => changed()),
      },
      {
        name: AGENTS_SECTION,
        scope: "app",
        read: async () => agents.list(),
        watch: (_threadId, changed) =>
          replay.subscribe(streamKey(AgentsPort.name, "changed"), () => changed()),
      },
      {
        name: PERSISTENT_CHATS_SECTION,
        scope: "app",
        read: persistent.list,
        watch: (_threadId, changed) =>
          replay.subscribe(streamKey(PersistentChatsPort.name, "changed"), () => changed()),
      },
      {
        name: HELPERS_SECTION,
        scope: "app",
        read: async () => helpers.list(),
        watch: (_threadId, changed) => helpers.subscribe(changed),
      },
      ...(["app", "threads"] as const).map((scope) => ({
        name: WORK_THREAD_ETAS_SECTION,
        scope,
        read: async () => threadEtas.all(),
        watch: (_threadId: string | null, changed: () => void) => threadEtas.subscribe(changed),
      })),
      {
        name: WORK_THREAD_SHARES_SECTION,
        scope: "threads",
        read: async () => sharedThreads.all(),
        watch: (_threadId, changed) => sharedThreads.subscribe(changed),
      },
      {
        name: WORK_THREAD_QUESTION_TYPES_SECTION,
        scope: "threads",
        read: async () => questionTypes.all(),
        watch: (_threadId, changed) => questionTypes.subscribe(changed),
      },
      {
        name: WORK_THREAD_QUESTION_CLOCKS_SECTION,
        scope: "threads",
        read: async () => questionClocks.all(),
        watch: (_threadId, changed) => questionClocks.subscribe(changed),
      },
      {
        name: WORK_THREAD_PLANS_SECTION,
        scope: "threads",
        read: async () => threadPlans.all(),
        watch: (_threadId, changed) => threadPlans.subscribe(changed),
      },
      {
        // When the providers' sign-ins end, for the chats on them and Settings. omp's file is read again now and then:
        // a sign-in in one chat takes the warning out of all the others.
        name: SIGN_INS_SECTION,
        scope: "threads",
        read: async () => readSignInEnds(providerAccountStore.dbPath),
        everyMs: 15_000,
      },
      {
        name: "jobs",
        scope: "chat",
        read: async (threadId) =>
          (await a0Runtime.hostRead(ThreadId.parse(threadId), "get_jobs", {}))?.jobs ?? null,
      },
      {
        name: "subagents",
        scope: "chat",
        read: async (threadId) =>
          (await a0Runtime.hostRead(ThreadId.parse(threadId), "get_subagents", {}))?.subagents ??
          null,
      },
      {
        // The Usage panels' numbers of the chat (omp's /session figures and the last reply's speed), as they read them.
        name: "stats",
        scope: "chat",
        read: async (threadId) => {
          const id = ThreadId.parse(threadId);
          const [stats, state] = await Promise.all([
            a0Runtime.hostRead(id, "get_session_stats", {}),
            a0Runtime.hostRead(id, "get_state", {}),
          ]);
          return stats === undefined || state === undefined
            ? null
            : { stats, tokensPerSecond: state.tokensPerSecond };
        },
      },
    ],
    publish,
    latestSeq: (stream) => replay.latestSeq(stream),
    registerStreamActivity: (prefix, listener) => replay.registerStreamActivity(prefix, listener),
    failed: (section, scope, error) =>
      logger.warn("status.read_failed", {
        section,
        scope,
        error: error instanceof Error ? error.message : String(error),
      }),
  });
  // The queue of messages for chats (#14), kept in the app's data folder: each goes when its chat is free.
  const taskQueue = new TaskQueue({
    now: Date.now,
    ...tasksFile(join(appDataDir, "tasks.json")),
    deliver: (target, text, steer, images, sendId, since) =>
      a0Runtime.tasks.deliver(target, asItGoes(text, Date.now()), {
        steer,
        images,
        sendId,
        ...(since !== undefined && { since }),
      }),
    resetOf: (threadId) => a0Runtime.tasks.resetOf(threadId),
    changed: () => {
      publish(TASKS_CHANGED, { at: Date.now() });
      wakeUps.queueChanged();
    },
    logger,
  });
  a0Runtime.tasks.onTurnEnd((threadId) => taskQueue.onTurnEnd(threadId));
  // What rang before the server stopped waits in the queue: it is known before anything rings again.
  const queueRead = taskQueue.restore();
  void queueRead.then(wakeUps.look);
  const chatNotice = (source: string, label: string, threadId: ThreadId, text: string) =>
    void taskQueue
      .add({
        text: withAppNotice(source, text),
        target: { kind: "chat", threadId },
        label,
        when: { kind: "free" },
      })
      .catch((error: unknown) =>
        logger.warn("chat_notice.failed", { source, error: String(error) }),
      );
  accessNotice = (threadId, text) => {
    const parsed = ThreadId.safeParse(threadId);
    if (parsed.success) chatNotice("agent-access", "Agent access", parsed.data, text);
  };
  // What ran out while the server was down is told now that chats can hear it.
  void queueRead.then(() => deviceAccess?.asks.start());
  // A chat with no session file yet still holds what a person put beside it: stopping its omp early would lose it.
  holdsBesidesFile = (threadId) =>
    draftStore.hasThreadDraft(threadId) ||
    taskQueue.hasWaitingFor(threadId) ||
    a0Runtime.usagePauses.isSetFor(threadId);
  const tasks = createTasksRuntime({ queue: taskQueue, publish });
  // Workbench's port: what the person writes and answers in a thread reaches its chat at once, also during a turn; a
  // chat that cannot take it now (held, paused, mid-compaction) gets it from the task queue once it is free.
  const sessionRowOf = async (threadId: ThreadId) => {
    const known = a0Runtime.sessionFileOf(threadId);
    if (known !== undefined) return sessionFileStore.readSessionRow(known);
    return threadId.startsWith("provisional-") ? undefined : sessionFileStore.findSession(threadId);
  };
  const chatFile = async (threadId: ThreadId): Promise<string | undefined> =>
    a0Runtime.sessionFileOf(threadId) ??
    (await sessionFileStore.findSession(threadId))?.sessionFile;
  /** Which entries of threads are the user's own word. */
  const said: AgentsContext["said"] = {
    posted: (thread, entry, connection) => usersWords.posted(thread, entry, deviceOf(connection)),
    holds: (thread, entry) => usersWords.holds(thread, entry),
  };
  const workThreads = createWorkThreadsRuntime({
    store: workThreadStore,
    etas: threadEtas,
    away: putAway,
    types: questionTypes,
    clocks: questionClocks,
    plans: threadPlans,
    shared: sharedThreads,
    quotes,
    said,
    publish,
    titleOf: chatTitle,
    // Where each chat's threads' file links start: its session's working folder.
    folderOf: async (threadId) => {
      const folder = FolderPath.safeParse((await sessionRowOf(threadId))?.cwd);
      return folder.success ? folder.data : null;
    },
    harnessOf: async (threadId) => (await sessionRowOf(threadId))?.harness,
    lastActiveOf: async (threadId) => {
      const file = await sessionRowOf(threadId);
      return file === undefined ? null : Date.parse(file.updatedAt);
    },
    tell: (threadId, text, extras) => taskQueue.tell(threadId, text, extras),
    waitsForChat: (thread) => agents.waitsForChat(thread),
    sleeps: (threadId) => persistentBook.sleeps(threadId),
    chatFile,
    pictureFor: async (threadId, file) => {
      const agent = agentChats.agentOf(threadId);
      return agent === undefined ? file : agentStore.pictureFor(agent, file);
    },
    start: async (folder, text, images) => {
      const target = { kind: "new", folder } as const;
      const delivery = await a0Runtime.tasks.deliver(target, text, { steer: true, images });
      if (delivery.outcome === "sent") return delivery.threadId;
      if (delivery.outcome === "gone") throw new Error(delivery.problem);
      // It starts later, from the queue: its words name where the images are kept.
      await taskQueue.add({ text, target, label: "Workbench", when: { kind: "free" } });
      return null;
    },
  });
  void queueRead
    .then(workThreads.tellUntold)
    .catch((error: unknown) => logger.warn("threads.left_not_told", { error: String(error) }));
  // A chat gone on with in a new one, of another program.
  const goOn = createGoOn({
    rowOf,
    harnessOf: (file) => harnesses.idOf(file),
    isJob: (threadId) => agentChats.agentOf(threadId) !== undefined,
    nameOf: (id) => (id === undefined ? harnesses.omp.name : (harnesses.named(id)?.name ?? id)),
    chats: {
      read: a0Runtime.hostRead,
      sumUp: a0Runtime.goOn.sumUp,
      takeWaiting: a0Runtime.goOn.takeWaiting,
      start: (folder, harness, text) =>
        a0Runtime.tasks.deliver({ kind: "new", folder, harness }, text, { steer: true }),
      name: a0Runtime.jobChats.name,
      tell: (threadId, text, images) => taskQueue.tell(threadId, text, { images }),
      leave: (threadId, notice) => {
        persistentBook.keepNews(threadId, notice);
        a0Runtime.goOn.tell(threadId);
      },
    },
    queue: taskQueue,
    threads: workThreads,
    wakeUps,
    keepNamed: (from, to) => usersWords.goneOnWith(from, to),
    keepPersistent: (from, to) => {
      if (persistentBook.has(from)) persistentBook.set(to, true, null);
    },
    requests: {
      comeTo: (threadId) => persistentBook.takesRequests() === threadId,
      goOver: (from, to) => {
        if (persistentBook.takesRequests() === from) persistentBook.takeRequests(to, true);
      },
    },
    mayTellAll: (threadId) => persistentBook.mayTellAll(threadId),
    counts: fromUser,
    logger,
  });
  // Ends an agent's chat when nobody looks at it: one it finished with, or (`stopped`) one with work left running in it.
  const endAgentChat = async (threadId: ThreadId, stopped: boolean): Promise<boolean> => {
    if (processRegistry.watched(threadId)) return false;
    await (stopped
      ? processRegistry.stop(threadId)
      : processRegistry.stopIfUnwatched(threadId, "stopped"));
    return !processRegistry.has(threadId);
  };
  /** The provider of the model a new chat takes when nobody picks one; null when omp's settings name none. */
  const defaultProvider = async (): Promise<string | null> => {
    const roles = await configStore.read({ key: "modelRoles", folder: null }).catch(() => null);
    if (roles === null || roles.secret) return null;
    const model = (roles.value as { readonly default?: unknown } | null)?.default;
    return typeof model === "string" && model.includes("/") ? (model.split("/")[0] ?? null) : null;
  };
  // The agents at work: what wakes one gives it a job, a Workbench thread and a fresh chat in the agent's own folder.
  const agents = createAgentsRuntime({
    counts: fromUser,
    said,
    quotes,
    toAll: broadcasts.atStart,
    store: agentStore,
    threads: workThreadStore,
    chats: {
      start: (folder, text, images) =>
        a0Runtime.tasks.deliver({ kind: "new", folder }, text, { steer: true, images }),
      isOf: (threadId, agent) => agentChats.agentOf(threadId) === agent,
      tell: (threadId, text) => taskQueue.tell(threadId, text),
      name: (threadId, name) => a0Runtime.jobChats.name(threadId, name),
      // A message on its way to it counts as work left.
      settled: async (threadId) =>
        !taskQueue.hasWaitingFor(threadId) && (await a0Runtime.jobChats.settled(threadId)),
      refused: (threadId) => processRegistry.refusedOf(threadId),
      folderOf: (agent) => fence.chatsOf(agent),
      socketsOf: (threadId) => processRegistry.socketsOf(threadId),
      pauseAt: (threadId, percent) => a0Runtime.jobChats.pauseAt(threadId, percent),
      stop: async (threadId) => {
        taskQueue.withdraw(threadId);
        await a0Runtime.jobChats.stopTurn(threadId);
        await endAgentChat(threadId, true);
      },
      leave: endAgentChat,
      onTurnEnd: (listener) => a0Runtime.tasks.onTurnEnd(listener),
    },
    // Before the server's first reading of its own (minutes after a start) they are read for the job.
    heldBack: async (agent) =>
      (await a0Runtime.tasks.held())
        ? CHATS_ARE_HELD
        : heldBack(
            limits ?? (await usageLimitStore.read()),
            agent.model?.split("/")[0] ?? (await defaultProvider()),
            Date.now(),
          ),
    open: noWall,
    github: askWithGh(),
    publish,
    logger,
  });
  agentsThere.resolve(agents);
  // The chats that run, from every folder, and an event each time that changes (D1). An agent's chat that asked in its
  // job's thread waits for you as one with a question of omp's does.
  const listedChats = () =>
    processRegistry.held().filter(({ threadId }) => !a0Runtime.isApart(threadId));
  const runningChats = createRunningChatsRuntime({
    held: listedChats,
    waitingFor: (threadId) => a0Runtime.waiting.waitingFor(threadId) || agents.jobs.asks(threadId),
    titleOf: (threadId) =>
      runningChatTitle(threadId, {
        sessionFileOf: (id) => a0Runtime.sessionFileOf(id),
        readFile: (sessionFile) => sessionFileStore.readSessionRow(sessionFile),
        findById: (id) => sessionFileStore.findSession(id),
        display: sessionDisplayTitle,
      }),
    sessionFileOf: (threadId) => a0Runtime.sessionFileOf(threadId),
    harnessOf: (threadId) => processRegistry.harnessOf(threadId),
    changes: [
      ...processChanges(processRegistry),
      (listener) => a0Runtime.waiting.onWaitingChange(listener),
      (listener) => agents.onJob(listener),
    ],
    publish,
    views: {
      viewsOf: (threadId, connectionId) => a0Runtime.views.viewsOf(threadId, connectionId),
      watcherCount: (threadId) => a0Runtime.views.watcherCount(threadId),
    },
    busyOf: (threadId) => processRegistry.busyOf(threadId),
    abortTurn: (threadId, call) => a0Runtime.abortTurn(threadId, call),
    cancelContinue: (threadId) => a0Runtime.cancelContinue(threadId),
    stopChat: (threadId, ownViews) => processRegistry.stop(threadId, ownViews),
  });
  const stopAgentsLimits = usageLimitStore.subscribe(() => void agents.jobs.fill());
  agents
    .start()
    .catch((error: unknown) => logger.warn("agents.not_started", { error: String(error) }));
  // The daily briefing at 09:00, the server's time, over every chat's threads, for the dashboard.
  const stopBriefings = startBriefings({
    store: workThreadStore,
    titleOf: chatTitle,
    setAside: () => workThreads.setAside(),
    away: putAway,
    types: questionTypes,
    onWritten: () => workThreads.refreshed(),
    onProblem: (problem) => logger.warn("threads.briefing_failed", { problem }),
  });
  // Quick questions (threads of kind Question) close by themselves an hour after the last word, once nothing waits on you.
  const stopIdleCloser = startIdleQuestionCloser({
    store: workThreadStore,
    atWork: (thread) => agents.jobs.needs(thread),
    onClosed: (thread) => queueRead.then(() => workThreads.closedByItself(thread)),
    onProblem: (problem) => logger.warn("threads.idle_close_failed", { problem }),
  });
  // A thread past the time its chat gave: the chat says where it stands before you have to ask.
  const stopLateThreads = startLateThreads({
    etas: threadEtas,
    tell: (threadId, text) => taskQueue.tell(threadId, text),
    isHeld: (thread) => threadPlans.heldBack(thread) !== null,
    onProblem: (problem) => logger.warn("threads.late_notice_failed", { problem }),
  });
  // Programs that look after something for hours or days: started again when they should run and do not.
  const watches = createWatchesRuntime({
    appDataDir,
    systemd: systemdScope,
    env,
    threads: workThreadStore,
    tellChat: (threadId, text) => taskQueue.tell(threadId, text),
    publish,
    logger,
  });
  await watches.watches
    .start()
    .catch((error: unknown) => logger.warn("watches.not_started", { error: String(error) }));
  // omp's questions that stop a chat until you answer, in every chat, for the dashboard and Workbench, and `changed`
  // to every device.
  const questions = createQuestionsRuntime({
    waiting: a0Runtime.waiting,
    titleOf: chatTitle,
    publish,
  });
  // The browsers chats use (Browser and relay control, B1-B7): the app's own (a Chrome on this machine with its own
  // profile, shown in the Browser panel; none when no Chrome is found) or the user's Edge through omp's relay, run here
  // while chosen. Chosen in the panel: omp's `browser.cdpUrl` or `browser.relay`, every folder.
  const chrome = findChrome(env);
  const appLine = new AppLine(() => edgeRelay.side());
  const ownTabs = new OwnTabs(appLine);
  const bars = new TabBars({
    line: appLine,
    secret: barSecret,
    pressed: (chat, press) => uses[press](chat),
    used: (tab) => uses.usedByPerson(tab),
    navigated: (tab) => uses.navigated(tab),
    opened: (chat, url) => uses.opensPage(chat, url),
    said: () => uses.listed(),
    changed: () => browserDoor.changed(),
    logger,
  });
  /** The other computer the person's browser is on, by the name of its carrier. */
  const browsersComputer = (): string | null => {
    const device = edgeRelay.who()?.device;
    const carrier = devices.store.list().find(({ id }) => id === device);
    return carrier === undefined ? null : carriersComputer(carrier.name);
  };
  const uses: ChatsInBrowser = new ChatsInBrowser({
    book: await UsesBook.open(appDataDir, logger),
    bars,
    tabs: ownTabs,
    where: () => {
      const browser = edgeRelay.who();
      const computer = browsersComputer();
      return browser && (computer === null ? browser.name : `${browser.name} on ${computer}`);
    },
    awake: () => (edgeRelay.awake ? browsersComputer() : null),
    busy: (chat) => processRegistry.busyOf(chat) === true,
    doing: a0Runtime.own.doing,
    titleOf: async (chat) => (await chatTitle(chat)) ?? "New chat",
    ask: a0Runtime.own.ask,
    tell: (chat, text) => chatNotice("browser", "Your browser", chat, text),
    changed: () => browserDoor.changed(),
    unlink: (chats, why) => browserDoor.end(chats, why),
    olderChats: a0Runtime.own.olderPrograms,
    logger,
  });
  browserUses = uses;
  a0Runtime.tasks.onTurnEnd((threadId) => uses.rested(threadId));
  const edgeRelay = new EdgeRelay({
    port: EDGE_RELAY_PORT,
    door: browserDoor,
    uses,
    cut: () => appLine.close(),
    olderChats: a0Runtime.own.olderPrograms,
    logger,
  });
  uses.onChange(() => edgeRelay.keepAwake(uses.needsComputer()));
  uses.start();
  if (chrome !== null)
    ownBrowser = new ServerBrowser({
      chrome,
      profileDir: join(appDataDir, "server-browser", "profile"),
      downloadsDir: browserDownloads(homeDir, env),
      port: browserPort,
      noSandbox: env.OMP_APP_BROWSER_NO_SANDBOX === "1",
      fontsDir: env.OMP_APP_FONTS,
      logger,
    });
  const browserRuntime = createBrowserRuntime({
    browser: ownBrowser,
    // Its extension's connection comes from the browser's computer through a carrier, at `/browser-relay` (below).
    edge: edgeRelay,
    chats: uses,
    ownTabs,
    extension: async (have) =>
      have === OMP_VERSION ? null : readExtension(chatHostProgram({ binary: chatHostBinary })),
    // Whether "Your own browser" was chosen in the panel: kept across restarts in the app's data folder. A file from when
    // the choice had an end (`until`) is a choice still on.
    edgeChoice: {
      read: async () => {
        const saved = await Bun.file(join(appDataDir, "browser-edge.json"))
          .json()
          .catch(() => null);
        return saved !== null && (saved.chosen === true || typeof saved.until === "number");
      },
      write: async (chosen) => {
        const file = join(appDataDir, "browser-edge.json");
        if (!chosen) await rm(file, { force: true });
        else await Bun.write(file, JSON.stringify({ chosen: true }));
      },
    },
    settings: {
      read: async (key) => {
        // A key no layer sets (no default either, as `browser.cdpUrl`) is "not found" to the store: here it is unset.
        const entry = await configStore.read({ key, folder: null }).catch((error: unknown) => {
          if (error instanceof AppFailure && error.appError.code === "not_found") return null;
          throw error;
        });
        return entry !== null &&
          !entry.secret &&
          entry.source === "global" &&
          (typeof entry.value === "string" || typeof entry.value === "boolean")
          ? entry.value
          : null;
      },
      write: async (key, value) => {
        const { revision } = await configStore.list({ prefix: key, folder: null });
        if (value === null)
          await configStore.unset({
            key,
            layer: "global",
            folder: null,
            expectedRevision: revision,
          });
        else
          await configStore.write({
            key,
            layer: "global",
            value: { secret: false, value },
            folder: null,
            expectedRevision: revision,
          });
      },
    },
    publish,
    publishLive: replay.publishLive.bind(replay),
    watchStreams: watchStreamActivity,
    logger,
  });
  // Search chats by meaning (Settings → App → Search by meaning): its settings and key in the app's data folder, and its
  // index of every top-level chat's talk (`chat-index.dat`), brought up to date in the background while it is on.
  const chatSearchFiles = {
    settings: join(appDataDir, "search-settings.json"),
    key: join(appDataDir, "search-key"),
  };
  const chatIndex = createChatIndex({
    path: join(appDataDir, "chat-index.dat"),
    before: join(appDataDir, "chat-index.sqlite"),
    chats: async () =>
      (await sessionFileStore.listSessions({ harnesses: true })).sessions.map(
        (session): IndexedChat => ({
          threadId: session.id as IndexedChat["threadId"],
          sessionFile: session.sessionFile as IndexedChat["sessionFile"],
          // The title the chat list shows: omp's title without its card, or the first message of an untitled chat.
          title:
            (session.title === undefined ? null : sessionDisplayTitle(session.title)) ??
            session.firstPrompt ??
            "",
          folder: session.cwd as IndexedChat["folder"],
          sizeBytes: session.sizeBytes,
        }),
      ),
    config: () => readChatSearchConfig(chatSearchFiles),
    changed: () => chatSearch.changed(),
    logger,
  });
  const chatSearch = createChatSearchRegistration({
    files: chatSearchFiles,
    index: chatIndex,
    harnessOf: (file) => harnesses.idOf(file),
    publish,
    logger,
  });
  chatIndex.start();
  // A chat's new talk is searchable a few seconds after its turn ends.
  a0Runtime.tasks.onTurnEnd(() => chatIndex.nudge());
  // The app's own notifications (Web Push): a tap opens the app, also the iPhone's Home Screen app.
  const push = new PushService({
    file: join(appDataDir, "push.json"),
    log: (kind, fields) => logger.info(kind, fields),
  });
  devices.store.onRemoved((deviceId) => {
    workspaceFiles.downloads.forget(deviceId);
    push
      .forget(deviceId)
      .catch((error: unknown) => logger.warn("push.forget_failed", { message: String(error) }));
  });
  questionClocks.start((clock) => workThreads.goAhead(clock));
  // Pushed too: a question the person put away whose time came. It counts as waiting again on every device.
  putAway.start((back) => {
    workThreads.cameBack(back.map((each) => each.thread));
    push
      .send({ ...backMessage(workThreadStore, back), path: "/", tag: "questions-back" })
      .catch((error: unknown) => logger.warn("push.back_failed", { message: String(error) }));
  });
  // Pushed too: a provider's sign-in that ends in three days, and in one.
  const signInReminders = await SignInReminders.open({
    file: join(appDataDir, "sign-ins.json"),
    read: () => readSignInEnds(providerAccountStore.dbPath),
    send: async (message) => {
      const { sent, failed } = await push.send(message);
      if (sent === 0 && failed > 0) throw new Error("no device was reached");
    },
  });
  signInReminders.start((error) => logger.warn("push.sign_in_failed", { message: String(error) }));
  // What was told of and what is still to be, for the next server: it would tell of a waiting chat again, and not of one
  // that asked, or whose turn ended, in between.
  const toldFile = join(appDataDir, "push-told.json");
  const toldBefore = await readKept<Told>(toldFile, { waiting: [], working: [] }, (saved) => {
    const { waiting, working = [] } = saved as { waiting: unknown[]; working?: unknown[] };
    return { waiting: waiting.map(String), working: working.map(String) };
  }).catch((): Told => ({ waiting: [], working: [] }));
  let toldNow = toldBefore;
  let toldKept: Promise<unknown> = Promise.resolve();
  // Pushed: a chat that starts waiting for you, or a turn that ends, while no page shows that chat.
  const stopPushes = watchForPush({
    told: {
      before: toldBefore,
      stands: async (threadId) => {
        const state = await a0Runtime.hostRead(threadId, "get_state", {});
        if (state !== undefined) return state.isSettled ? "ended" : "works";
        // No host of it here: it handed its chat back when its turn was over, or was cut off in it.
        const file = await sessionFileStore.findSession(threadId);
        if (file === undefined) return "cut";
        if (file.liveness.lease === "held") return "works";
        // Read now: a listed row may still say how the chat stood when it was last listed.
        const status = await statusAtEnd(file.sessionFile);
        return status === "complete" || status === "error" ? "ended" : "cut";
      },
      keep: (told) => {
        toldNow = told;
        toldKept = toldKept
          // One write for the changes of a moment, the newest.
          .then(() => (toldNow === told ? writeKept(toldFile, told) : undefined))
          .catch((error: unknown) => logger.warn("push.told_not_kept", { message: String(error) }));
      },
    },
    send: (message, only) => push.send(message, only),
    running: listedChats,
    onBusyChange: (listener) => processRegistry.onBusyChange(() => listener()),
    waitingFor: (threadId) => a0Runtime.waiting.waitingFor(threadId),
    onWaitingChange: (listener) => a0Runtime.waiting.onWaitingChange(listener),
    onTurnEnd: (listener) => a0Runtime.tasks.onTurnEnd(listener),
    ofAgent: (threadId) => agentChats.agentOf(threadId) !== undefined,
    onNews: (listener) => {
      const stop = agents.onNews(listener);
      accessNews.add(listener);
      return () => {
        stop();
        accessNews.delete(listener);
      };
    },
    // An app that goes on behind others, or whose link is gone without a word, shows the chat to nobody.
    watchers: (threadId) =>
      a0Runtime.views.watcherCount(threadId, (id) => resting.has(id) || links.silent(id)),
    newest: (threadId) => replay.latestSeq(chatSessionEventStream(threadId)),
    shown: (threadId) => links.shownOf(threadId),
    titleOf: (threadId) =>
      runningChatTitle(threadId, {
        sessionFileOf: (id) => a0Runtime.sessionFileOf(id),
        readFile: (sessionFile) => sessionFileStore.readSessionRow(sessionFile),
        findById: (id) => sessionFileStore.findSession(id),
        display: sessionDisplayTitle,
      }),
    // omp's `completion.notify` (on unless set off), as the desktop window reads it.
    completionOn: async () => {
      const entry = await configStore
        .read({ key: "completion.notify", folder: null })
        .catch(() => null);
      return entry === null || entry.secret || entry.value !== "off";
    },
  });
  const pictures = new PicturesAhead();
  const registry: PortRegistry = createPortRegistry([
    ...a0Runtime.registrations,
    createDevicesPortRegistration({
      pairing: devices,
      versions: deviceVersions,
      publish,
      address: () => appAddress,
      logger,
    }),
    ...(deviceAccess === undefined
      ? []
      : [createDeviceAccessPortRegistration({ access: deviceAccess, publish, logger })]),
    shares.registration,
    runningChats.registration,
    todos.registration,
    status.registration,
    tasks.registration,
    workThreads.registration,
    agents.registration,
    broadcasts.registration,
    persistent.registration,
    wakeUps.registration,
    goOn,
    watches.registration,
    createYourYesRegistration({ list: yourYes, counts: fromUser, publish }),
    questions.registration,
    // omp's statistics in brief for the dashboard, read from the page the shares run (#2836 D6).
    createStatsRegistration({
      stats: ompStats,
      others: (file) => (harnesses.idOf(file) === undefined ? undefined : spending.of(file)),
    }),
    pictures.registration,
    // How smoothly the person's apps ran for them, from the lines `moments` writes.
    ...(options.logger === undefined
      ? []
      : [
          createMomentsRegistration(
            new MomentLog({ dir: join(dirname(options.logger.path), "moments") }),
          ),
        ]),
    createPushRegistration(push, (connectionId) => devices.connections.deviceOf(connectionId)),
    browserRuntime.registration,
    chatSearch,
    ...createA1PortRegistrations(a1Context),
  ]);
  const launchHistory = openLaunchHistory(appDataDir, logger);
  const server = createAppServer({
    ...(options.token === undefined ? {} : { token: options.token }),
    port: options.port,
    instanceId,
    serverVersion,
    omp,
    capabilities,
    harnesses: [
      { id: harnesses.omp.id, name: harnesses.omp.name, version: omp?.version ?? null },
      ...harnesses.others.map(({ id, name, program }) => ({
        id,
        name,
        version: program.version,
        methods: [...program.methods],
        features: [...program.features],
      })),
    ],
    replay,
    uiRoot,
    uiFilesDir: join(appDataDir, "ui-files"),
    registry,
    logger,
    ...(netLog === undefined ? {} : { netLog }),
    resting,
    links,
    answerOrder: chatAnswersInOrder((threadId) => a0Runtime.sessionFileOf(threadId)),
    harnessOf: (args) => harnesses.asksOf(args, (threadId) => a0Runtime.sessionFileOf(threadId)),
    filled: (args) => pictures.filled(args),
    timed: (kind, ms) => alerts.calls("server", [{ kind, n: 1, totalMs: ms, maxMs: ms }]),
    greeted: (connectionId, client) => deviceVersions.heard(connectionId, client.version),
    earlierLaunchTokens: launchHistory.earlier,
    ...(remote === undefined ? {} : { remote }),
    ...(frameAncestors.length === 0 ? {} : { frameAncestors }),
    devices,
    appUpdates: { dir: appUpdatesDir },
    downloads: workspaceFiles.downloads,
    ...(deviceAccess === undefined ? {} : { deviceAccess }),
    commandHooks: new Map<string, (args: unknown) => Promise<unknown>>([
      // `omp-app thread`: a job ends and ticks its thread's step, posts to it or closes it.
      [WORK_THREAD_HOOK_PATH, (args) => workThreads.hook(args)],
      // `omp-app agent wake`: a program found something for an agent.
      [AGENT_WAKE_PATH, (args) => agents.wake(args)],
      // `omp-app watch`: what must go on after a turn, or over a restart.
      [WATCH_COMMAND_PATH, (args) => watches.command(args)],
      // `omp-app access`: a chat asks for a whole job on a linked computer, looks at what it has, or is done.
      [
        ACCESS_COMMAND_PATH,
        async (args) => {
          if (deviceAccess === undefined)
            throw new Error("agent access is not set up on this app's server.");
          const { data, error } = AccessCommand.safeParse(args);
          if (data === undefined) throw new Error(error.issues[0]?.message ?? "bad request");
          return deviceAccess.asks.command(data);
        },
      ],
    ]),
    browserRelay: edgeRelay,
    machineOf: createMachineNames({ whois: tailscaleWhois, hostname }),
  });
  appAddress = remote?.origin ?? server.url;
  appPort = server.port;
  await launchHistory.remember(server.token);
  launchToken = server.token;
  logger.addSecret(server.token);
  logger.info("listening", {
    port: server.port,
    health: health.status,
    detail: health.detail,
    remote: remote?.origin ?? "none",
    frame_ancestors: liteFrameAncestors(frameAncestors).join(" "),
  });
  const stats = startStatsSampler({
    logger,
    processes: () => processRegistry.list(),
    ...(options.statsIntervalMs === undefined ? {} : { intervalMs: options.statsIntervalMs }),
  });
  const statsEarly =
    options.earlyStats && hasOmpStats(homeDir, env)
      ? setTimeout(() => {
          ompStats
            .start()
            .catch((error: unknown) => logger.warn("stats.early_failed", { error: String(error) }));
        }, STATS_EARLY_MS)
      : undefined;
  return {
    ...server,
    processRegistry,
    health,
    remoteUrl: remote?.origin,
    async stop() {
      clearTimeout(statsEarly);
      closing.abort();
      // Before the chats are let go: they still wait.
      stopPushes();
      try {
        stats.stop();
        wakeUps.close();
        taskQueue.close();
        // Before the connections close: the views they let go must not push chats past the cap on unwatched chats, or the
        // idle rule would stop hosts this server is about to hand over to the next one (D2).
        processRegistry.beginShutdown();
        logger.info("stop");
        await server.stop();
      } finally {
        try {
          try {
            // The new chats kept ready stop with their hosts: a later server could resume nothing in them, and one that
            // found them would keep each for an hour. Every chat's host is then let go to the next server (D2).
            await a0Runtime.dispose();
          } finally {
            await processRegistry.closeAll();
          }
        } finally {
          mcpServers.close();
          await helpers.close();
          await sessionFileStore.close();
          urlCatalog.dispose();
          extensionCatalog.dispose();
          ruleStore.dispose();
          attachmentStore.dispose();
          configStore.dispose();
          draftStore.dispose();
          sessionPinStore.dispose();
          memoryStore.dispose();
          devices.desk.dispose();
          deviceAccess?.stop();
          shares.stop();
          ompStats.stop();
          limitsByHarness.dispose();
          runningChats.stop();
          todos.stop();
          status.stop();
          stopBriefings();
          stopIdleCloser();
          stopLateThreads();
          stopAgentsLimits();
          agents.close();
          await watches.watches.close();
          threadEtas.close();
          sharedThreads.close();
          questionTypes.close();
          questionClocks.close();
          threadPlans.close();
          putAway.close();
          signInReminders.stop();
          workThreads.stop();
          await workThreadStore.settled();
          await toldKept;
          siyuanCopy.stop();
          chatIndex.stop();
          speechRecordings.stop();
          questions.stop();
          uses.close();
          bars.close();
          appLine.close();
          await browserRuntime.stop();
          browserDoor.stop();
          await writesDone(WRITES_WITHIN_MS);
        }
      }
    },
  };
}

if (import.meta.main) {
  const server = await createCompositionServer();
  console.log(`${server.url}/#token=${encodeURIComponent(server.token)}`);
  const stop = () => void server.stop();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
