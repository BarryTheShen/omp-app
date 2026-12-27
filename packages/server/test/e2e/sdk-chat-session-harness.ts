/**
 * The server's chat session port on real chat hosts (SDK plan H5.3), for the port's live tests: the port's runtime over a
 * process registry that starts the chat host on the fake model, and the replay hub the browser reads. Chats the runtime
 * has opened resume by their thread id.
 */
import {
  CapabilityMap,
  type ChatSessionEvent,
  FolderPath,
  RequestId,
  type SessionFilePath,
  type ThreadId,
} from "@omp-app/contracts";
import { CHAT_HOST_CHAT_ARG } from "@omp-app/contracts/chat-host";
import type { Harness } from "../../src/harness/harness";
import { ompArguments, ompHarness, ompProgram } from "../../src/harness/omp";
import { newestCopy } from "../../src/modules/A1/sessions/continuation";
import { ChatSessionPortRuntime } from "../../src/ports/A0/chat-session";
import type { A0PortContext } from "../../src/ports/A0/context";
import {
  leaseProgram,
  OmpProcessRegistry,
  type OmpProcessRegistryOptions,
  sessionLeaseProbe,
  spawnOmpProcess,
} from "../../src/process";
import type { PortHandlerContext } from "../../src/registry/ports";
import { EventReplayHub } from "../../src/replay";
import { ompStandIn } from "../../src/test-fixtures/harnesses";
import { type ChatOptions, chatHostChats } from "./sdk-chat-host-harness";

/** A port call from one browser connection. */
export function call(connectionId = "connection-1"): PortHandlerContext {
  return {
    connectionId,
    signal: new AbortController().signal,
    requestId: RequestId.parse(`request-${connectionId}`),
    portContext: undefined,
  };
}

export interface PortSetup {
  readonly runtime: ChatSessionPortRuntime;
  readonly replay: EventReplayHub;
  readonly registry: OmpProcessRegistry;
  readonly folder: FolderPath;
  /** The session files of the chats a test opened, by thread id: what `resolveThread` finds. */
  readonly files: Map<ThreadId, SessionFilePath>;
  /** The chats' home and environment, for another omp a test starts on the same chats. */
  readonly home: string;
  readonly env: Readonly<Record<string, string>>;
}

/** Starts port runtimes for one test file; call `stopAll` in its `afterEach`. */
export function chatSessionPorts() {
  const chats = chatHostChats();
  const runtimes: ChatSessionPortRuntime[] = [];
  return {
    async start(
      command: readonly string[],
      options: Pick<ChatOptions, "agentFiles" | "nativeDiscovery" | "config"> & {
        /** Whether another omp has a chat open, as the server finds it; none has any when unset. */
        readonly heldElsewhere?: Harness["heldElsewhere"];
        /** Read omp's own leases as the app does (`scripts/dev.ts`), for a test that runs another omp on the chats. */
        readonly realLeases?: boolean;
        /** The registry's wait for a stop reaches its limit at once, so a delete is refused while its stop goes on. */
        readonly stopLimitAtOnce?: boolean;
        /** Keep a new chat ready in the folder, as the installed app does (#2760). */
        readonly newChatsReady?: boolean;
      } = {},
    ): Promise<PortSetup> {
      const { home, agentDir, folder, env } = await chats.prepare(options);
      const chatCommand = [...command, CHAT_HOST_CHAT_ARG];
      const { heldElsewhere } = ompHarness({
        agentDir,
        env,
        chatCommand,
        program: { version: "0.0.0", methods: [], features: [] },
        problem: null,
        lease: sessionLeaseProbe(leaseProgram({ program: command, env, cwd: folder })),
        signedInAt: () => null,
      });
      const registry = new OmpProcessRegistry({
        createProcess: (chat) =>
          spawnOmpProcess({
            threadId: chat.threadId,
            folder: chat.folder,
            program: ompProgram({
              chatCommand,
              folder: chat.folder,
              homeDir: home,
              args: ["--model", "fake/fake-model", ...ompArguments(chat)],
              env,
            }),
          }),
        ...(options.stopLimitAtOnce === true ? { timer: stopLimitAtOnce() } : {}),
      });
      const replay = new EventReplayHub(4096);
      const files = new Map<ThreadId, SessionFilePath>();
      const context: A0PortContext = {
        processRegistry: registry,
        ...(options.newChatsReady === true ? { newChatsReady: true } : {}),
        replay,
        capabilities: CapabilityMap.parse({}),
        serverInfo: {
          instanceId: "chat-session-port-test",
          serverVersion: "0.0.0",
          launchFolder: FolderPath.parse(folder),
          omp: null,
        },
        health: { status: "ok" },
        resolveThread: async (threadId) => {
          const sessionFile = files.get(threadId);
          return sessionFile === undefined
            ? undefined
            : { threadId, folderPath: FolderPath.parse(folder), sessionFile };
        },
        newestCopy,
        latestThread: async () => undefined,
        harnesses: ompStandIn(
          options.heldElsewhere !== undefined
            ? { heldElsewhere: options.heldElsewhere }
            : options.realLeases === true
              ? { heldElsewhere }
              : {},
        ),
      };
      const runtime = new ChatSessionPortRuntime(context);
      runtimes.push(runtime);
      return { runtime, replay, registry, folder: FolderPath.parse(folder), files, home, env };
    },

    async stopAll(): Promise<void> {
      await Promise.all(runtimes.splice(0).map((runtime) => runtime.dispose()));
      await chats.stopAll();
    },
  };
}

/**
 * A registry timer whose stop limit (ten seconds) runs out at once; its other timers never fire, so nothing is closed
 * for being idle.
 */
function stopLimitAtOnce(): NonNullable<OmpProcessRegistryOptions["timer"]> {
  return {
    setTimeout: (handler, delayMs) => {
      if (delayMs === 10 * 1000) handler();
      return 0;
    },
    clearTimeout: () => undefined,
  };
}

/** A chat's stream as the replay hub keeps it, from its first event. */
export function streamOf(setup: PortSetup, threadId: ThreadId): ChatSessionEvent[] {
  const { stream } = setup.runtime.subscribe({ threadId });
  const replayed = setup.replay.replay(stream, 0);
  if ("error" in replayed) throw new Error(replayed.error.message);
  return replayed.frames.map((frame) => frame.payload as ChatSessionEvent);
}

/** Reads until `read` finds something. */
export async function until<T>(read: () => T | undefined, timeoutMs = 30_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = read();
    if (found !== undefined) return found;
    if (Date.now() > deadline) throw new Error("timed out");
    await Bun.sleep(50);
  }
}
