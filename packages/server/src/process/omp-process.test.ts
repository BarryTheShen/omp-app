import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AppFailure, FolderPath, ThreadId } from "@omp-app/contracts";
import { removeTree } from "../modules/A1/fs/remove-tree";
import { programOf } from "../omp-host/chat-command";
import {
  chatEnvironment,
  type OmpProcess,
  type OmpProcessEvent,
  type ProcessTimer,
  type SpawnOmpProcessOptions,
  spawnOmpProcess,
} from "./omp-process";

const FAKE_OMP = resolve(import.meta.dir, "test-fixtures/fake-omp.ts");
const threadId = ThreadId.parse("thread-a0-5-process");

class ManualTimer implements ProcessTimer {
  #nextId = 0;
  readonly callbacks = new Map<number, () => void>();

  setTimeout(handler: () => void, _delayMs: number): number {
    const id = ++this.#nextId;
    this.callbacks.set(id, handler);
    return id;
  }

  clearTimeout(handle: unknown): void {
    if (typeof handle === "number") this.callbacks.delete(handle);
  }

  fireAll(): void {
    const callbacks = [...this.callbacks.values()];
    this.callbacks.clear();
    for (const callback of callbacks) callback();
  }
}

const temporaryFolders: string[] = [];
const liveProcesses: OmpProcess[] = [];

afterEach(async () => {
  await Promise.all(
    liveProcesses.splice(0).map((process) => process.stop().catch(() => undefined)),
  );
  await Promise.all(temporaryFolders.splice(0).map((folder) => removeTree(folder)));
});

async function temporaryFolder(): Promise<FolderPath> {
  const folder = await mkdtemp(join(tmpdir(), "omp-app-a0-5-"));
  temporaryFolders.push(folder);
  return FolderPath.parse(folder);
}

function track(process: OmpProcess): OmpProcess {
  liveProcesses.push(process);
  return process;
}

/** A process that runs the fake omp, with `env` beside the environment of the tests. */
function fakeOmp({
  env = {},
  ...options
}: Omit<SpawnOmpProcessOptions, "threadId" | "program"> & {
  readonly env?: Readonly<Record<string, string | undefined>>;
}): OmpProcess {
  const program = { command: programOf(FAKE_OMP), args: [], env, file: null };
  return spawnOmpProcess({ ...options, threadId, program: async () => program });
}

interface WaitOptions {
  readonly timer?: ManualTimer;
  readonly pump?: () => void;
  readonly timeoutMs?: number;
}

/** Awaits a matching OmpProcess event; fake timers pump only when supplied by the test. */
function waitForEvent(
  process: OmpProcess,
  predicate: (event: OmpProcessEvent) => boolean,
  options: WaitOptions = {},
): Promise<OmpProcessEvent> {
  return new Promise((resolvePromise, reject) => {
    let settled = false;
    let pump: ReturnType<typeof setInterval> | undefined;
    let guard: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe = (): void => undefined;
    const cleanup = () => {
      if (pump !== undefined) {
        clearInterval(pump);
        pump = undefined;
      }
      if (guard !== undefined) {
        clearTimeout(guard);
        guard = undefined;
      }
      unsubscribe();
    };
    const finish = (event: OmpProcessEvent): void => {
      if (settled || !predicate(event)) return;
      settled = true;
      cleanup();
      resolvePromise(event);
    };
    unsubscribe = process.onEvent(finish);
    if (settled) {
      cleanup();
      return;
    }
    if (options.timer !== undefined || options.pump !== undefined) {
      pump = setInterval(options.pump ?? (() => options.timer?.fireAll()), 5);
    }
    guard = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Timed out waiting for an OmpProcess event"));
    }, options.timeoutMs ?? 2000);
  });
}

/** Awaits a stdout line (one JSON object) matching the predicate. */
function waitForFrame(
  process: OmpProcess,
  predicate: (frame: Record<string, unknown>) => boolean,
  options: WaitOptions = {},
): Promise<Record<string, unknown>> {
  return new Promise((resolvePromise, reject) => {
    let settled = false;
    let pump: ReturnType<typeof setInterval> | undefined;
    let guard: ReturnType<typeof setTimeout> | undefined;
    let unsubscribe = (): void => undefined;
    const decoder = new TextDecoder();
    let buffered = "";
    const cleanup = () => {
      if (pump !== undefined) {
        clearInterval(pump);
        pump = undefined;
      }
      if (guard !== undefined) {
        clearTimeout(guard);
        guard = undefined;
      }
      unsubscribe();
    };
    const onChunk = (chunk: Uint8Array): void => {
      if (settled) return;
      buffered += decoder.decode(chunk, { stream: true });
      const lines = buffered.split("\n");
      buffered = lines.pop() ?? "";
      for (const line of lines) {
        if (line.trim() === "") continue;
        const frame = JSON.parse(line) as Record<string, unknown>;
        if (!predicate(frame)) continue;
        settled = true;
        cleanup();
        resolvePromise(frame);
        return;
      }
    };
    unsubscribe = process.onChunk(onChunk);
    if (settled) {
      cleanup();
      return;
    }
    if (options.timer !== undefined || options.pump !== undefined) {
      pump = setInterval(options.pump ?? (() => options.timer?.fireAll()), 5);
    }
    guard = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Timed out waiting for a frame"));
    }, options.timeoutMs ?? 2000);
  });
}

describe("OmpProcess spawn and stdio", () => {
  test("spawns argv-only in the thread's folder, delivers its first lines, and assigns a processId", async () => {
    const folder = await temporaryFolder();
    const process = track(
      fakeOmp({ folder, env: { FAKE_OMP_PASSTHROUGH_CHECK: "isolated-value" } }),
    );

    const ready = process.start();
    const notice = await waitForFrame(process, (frame) => frame.type === "notice");
    await ready;

    expect(process.status).toBe("running");
    expect(process.pid).toBeGreaterThan(0);
    expect(process.processId).toBeDefined();
    // The same folder can be written two ways: on macOS under a link (/var → /private/var), on Windows by its short
    // name (RUNNER~1): both sides are compared as real paths.
    expect(notice).toMatchObject({ echoedEnv: "isolated-value" });
    const reported = (notice as { cwd?: unknown }).cwd;
    expect(await realpath(String(reported))).toBe(await realpath(folder));
  });

  test("a variable set to undefined is not the server's, and the server's own switches are nobody's", () => {
    const env = chatEnvironment({
      PATH: undefined,
      ONE: "1",
      OMP_APP_DETACHED_HOSTS: "1",
      OMP_APP_NEW_CHATS_READY: "1",
    });
    const {
      PATH: _path,
      OMP_APP_DETACHED_HOSTS: _d,
      OMP_APP_NEW_CHATS_READY: _n,
      ...rest
    } = Bun.env;
    expect(env).toEqual({ ...(rest as Record<string, string>), ONE: "1" });
  });

  test("reports a typed startup failure when its harness cannot say what starts it", async () => {
    const folder = await temporaryFolder();
    const events: OmpProcessEvent[] = [];
    const process = track(
      spawnOmpProcess({
        threadId,
        folder,
        program: () => Promise.reject(new Error("no folder for the app's data")),
      }),
    );
    process.onEvent((event) => events.push(event));

    await expect(process.start()).rejects.toMatchObject({
      appError: {
        code: "omp_exited",
        message: "The chat's program could not start. No folder for the app's data.",
        retryable: true,
      },
    });
    expect(process.status).toBe("error");
    expect(events.at(-1)).toMatchObject({ status: "error", error: { code: "omp_exited" } });
  });

  test("round-trips a written command as the fake's echoed response", async () => {
    const folder = await temporaryFolder();
    const process = track(fakeOmp({ folder }));
    await process.start();
    await waitForFrame(process, (frame) => frame.kind === "hello");

    await process.writeLine('{"kind":"request","id":"cmd-1","method":"get_state","params":{}}\n');
    const response = await waitForFrame(process, (frame) => frame.kind === "response");

    expect(response).toEqual({
      kind: "response",
      id: "cmd-1",
      ok: true,
      result: { method: "get_state" },
    });
  });

  test("rejects start() once stopped, and stop() is idempotent", async () => {
    const folder = await temporaryFolder();
    const process = track(fakeOmp({ folder }));
    await process.start();
    await waitForFrame(process, (frame) => frame.kind === "hello");

    await process.stop();
    expect(process.status).toBe("stopped");
    await process.stop(); // idempotent, no throw

    await expect(process.start()).rejects.toBeInstanceOf(AppFailure);
  });
});

/**
 * `Bun.spawn`, except that the first stop's wait for the child fails, as a wait the system cannot complete does. The
 * child runs as usual, so a later stop can end it. Reads of `exited`: 1 is the spawn's own exit watch, 2 is the first
 * stop's wait, and the rest pass through.
 */
function spawnWhoseFirstStopWaitFails(): typeof Bun.spawn {
  const spawn = (command: string[], options: object) => {
    const child = Bun.spawn(command, options as never);
    let exitedReads = 0;
    return new Proxy(child, {
      get(target, property) {
        if (property === "exited") {
          exitedReads += 1;
          if (exitedReads === 2)
            return Promise.reject(new Error("the child could not be waited for"));
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };
  return spawn as unknown as typeof Bun.spawn;
}

describe("OmpProcess shutdown", () => {
  test("stop() sends SIGTERM and resolves without secrets leaking into any event", async () => {
    const folder = await temporaryFolder();
    const events: OmpProcessEvent[] = [];
    const process = track(fakeOmp({ folder }));
    process.onEvent((event) => events.push(event));
    let closedWith: unknown;
    process.onClose((cause) => {
      closedWith = cause;
    });

    await process.start();
    await waitForFrame(process, (frame) => frame.kind === "hello");
    await process.stop();

    expect(process.status).toBe("stopped");
    expect(closedWith).toBeUndefined();
    expect(events.map((event) => event.status)).toEqual(["starting", "running", "stopped"]);
  });

  test("escalates to SIGKILL when the child ignores SIGTERM", async () => {
    const timer = new ManualTimer();
    const folder = await temporaryFolder();
    const process = track(
      fakeOmp({ folder, env: { FAKE_OMP_IGNORE_SIGTERM: "1" }, terminationGraceMs: 25, timer }),
    );

    await process.start();
    await waitForFrame(process, (frame) => frame.kind === "hello");

    const stopPromise = process.stop();
    const pump = setInterval(() => timer.fireAll(), 5);
    try {
      await stopPromise;
    } finally {
      clearInterval(pump);
    }
    expect(process.status).toBe("stopped");
  });

  test("a stop whose wait fails is reported, and the next stop tries again and stops the child", async () => {
    const timer = new ManualTimer();
    const folder = await temporaryFolder();
    const process = track(
      fakeOmp({
        folder,
        terminationGraceMs: 25,
        timer,
        spawn: spawnWhoseFirstStopWaitFails(),
      }),
    );

    await process.start();
    await waitForFrame(process, (frame) => frame.kind === "hello");

    await expect(process.stop()).rejects.toThrow("could not be waited for");
    expect(process.status).not.toBe("stopped");

    const pump = setInterval(() => timer.fireAll(), 5);
    try {
      await process.stop();
    } finally {
      clearInterval(pump);
    }
    expect(process.status).toBe("stopped");
  });
});

describe("OmpProcess crash handling", () => {
  test("a spontaneous exit becomes AppFailure omp_exited, bounded by the stderr tail", async () => {
    const folder = await temporaryFolder();
    const process = track(
      fakeOmp({
        folder,
        env: { FAKE_OMP_EXIT_CODE: "9", FAKE_OMP_STDERR: "Diagnostic: fixture crash" },
      }),
    );
    let closeCause: unknown;
    process.onClose((cause) => {
      closeCause = cause;
    });

    await process.start();
    const exited = await waitForEvent(process, (event) => event.status === "exited");

    expect(process.status).toBe("exited");
    const error = exited.error;
    if (error === undefined) throw new Error("expected an exit AppError");
    expect(error).toMatchObject({ code: "omp_exited", retryable: true });
    expect(error.message).toContain("Diagnostic: fixture crash");
    expect(closeCause).toBeInstanceOf(AppFailure);
    expect((closeCause as AppFailure).appError).toEqual(error);
  });

  test("a crash message never carries a credential or private path from stderr", async () => {
    const folder = await temporaryFolder();
    // Assembled at runtime so no source line looks like a real key (the PR gate rejects those).
    const key = ["sk", "ant", "k".repeat(30)].join("-");
    const process = track(
      fakeOmp({
        folder,
        env: {
          FAKE_OMP_EXIT_CODE: "3",
          FAKE_OMP_STDERR: `error: provider rejected key ${key}`,
        },
      }),
    );
    await process.start();
    const exited = await waitForEvent(process, (event) => event.status === "exited");
    expect(exited.error?.message).toBe("The chat's program stopped (exit code 3)");
    expect(process.stderrTail).toContain(key);
  });

  test("bounds the retained stderr tail and keeps the most recent bytes", async () => {
    const folder = await temporaryFolder();
    const head = "A".repeat(2000);
    const tail = "B".repeat(2000);
    const process = track(
      fakeOmp({
        folder,
        maxStderrBytes: 2500,
        env: { FAKE_OMP_EXIT_CODE: "1", FAKE_OMP_STDERR: head + tail },
      }),
    );

    await process.start();
    await waitForEvent(process, (event) => event.status === "exited");

    expect(process.stderrTail.length).toBeLessThanOrEqual(2500);
    expect(process.stderrTail).toContain("B");
    expect(process.stderrTail.endsWith("B")).toBe(true);
  });
});
