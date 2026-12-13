import { CHAT_HOST_LEASES_ARG } from "@omp-app/contracts/chat-host/args";

/**
 * Whether a live omp holds a chat's ownership lease. omp takes the lease when it first writes a chat and keeps it until
 * it exits. A second omp that writes the same file forks the chat into a copy, so the app looks at the lease before its
 * own write. `unknown` when omp could not tell.
 */
export type SessionLease = "active" | "inactive" | "unknown";

/** What omp reports for a batch of chats: those a live omp holds, and those it could not tell about. */
export interface LeaseReport {
  readonly held: readonly string[];
  readonly unknown: readonly string[];
}

/** Asks omp about a batch of chats; undefined when no answer came. */
export type LeaseLookup = (ids: readonly string[]) => Promise<LeaseReport | undefined>;

/** omp's own lookup waits up to 10 s for its daemon (19.5.1 `session/lease-client.ts`), after the program starts. */
export const LEASE_ANSWER_TIMEOUT_MS = 15_000;
/** The lookup program ends after this long without a question, and starts again on the next one. */
export const LEASE_PROGRAM_IDLE_MS = 5 * 60_000;

/** One answer line of the chat host's leases mode, or undefined when it is not one. */
export function parseLeaseReport(line: string): LeaseReport | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const { held, unknown } = value as { held?: unknown; unknown?: unknown };
  const strings = (list: unknown): list is string[] =>
    Array.isArray(list) && list.every((item) => typeof item === "string");
  return strings(held) && strings(unknown) ? { held, unknown } : undefined;
}

export interface LeaseProgramOptions {
  /** The chat host program, before its first argument (`chatHostProgram()`). */
  readonly program: readonly string[];
  /** The chats' environment: omp reads its folders (and so its daemon and sessions) from it. */
  readonly env: Record<string, string>;
  readonly cwd: string;
  readonly timeoutMs?: number;
  readonly idleMs?: number;
}

interface LeaseProgram {
  readonly process: Bun.Subprocess<"pipe", "pipe", "ignore">;
  /** The answers awaited, in the order asked: the program answers in that order. */
  readonly waiting: ((report: LeaseReport | undefined) => void)[];
}

/**
 * Since omp 19.5.0 its session leases live in its daemon, which only omp's own code asks: the chat host program in its
 * leases mode (`chat-host/leases.ts`). It starts on the first question, stays up while questions come, and ends after
 * `idleMs` without one. A program that ends, fails to start or does not answer in `timeoutMs` answers undefined (and a
 * late one is stopped); the next question starts a new one.
 */
export function leaseProgram(options: LeaseProgramOptions): LeaseLookup {
  const timeoutMs = options.timeoutMs ?? LEASE_ANSWER_TIMEOUT_MS;
  const idleMs = options.idleMs ?? LEASE_PROGRAM_IDLE_MS;
  let current: LeaseProgram | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;

  const stop = (program: LeaseProgram): void => {
    if (current === program) current = undefined;
    try {
      program.process.kill();
    } catch {
      // It has already ended.
    }
    for (const answer of program.waiting.splice(0)) answer(undefined);
  };

  const start = (): LeaseProgram | undefined => {
    let child: LeaseProgram["process"];
    try {
      child = Bun.spawn([...options.program, CHAT_HOST_LEASES_ARG], {
        cwd: options.cwd,
        env: options.env,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "ignore",
      });
    } catch {
      return undefined;
    }
    // The server's (or a test's) end ends it: its stdin closes. It never holds the process open.
    child.unref();
    const program: LeaseProgram = { process: child, waiting: [] };
    void (async () => {
      const decoder = new TextDecoder();
      let buffered = "";
      for await (const chunk of child.stdout) {
        buffered += decoder.decode(chunk, { stream: true });
        for (let end = buffered.indexOf("\n"); end >= 0; end = buffered.indexOf("\n")) {
          const line = buffered.slice(0, end);
          buffered = buffered.slice(end + 1);
          if (line.trim().length > 0) program.waiting.shift()?.(parseLeaseReport(line));
        }
      }
    })()
      .catch(() => undefined)
      .finally(() => stop(program));
    return program;
  };

  return async (ids) => {
    if (ids.length === 0) return { held: [], unknown: [] };
    clearTimeout(idle);
    current ??= start();
    const program = current;
    if (program === undefined) return undefined;
    const answered = new Promise<LeaseReport | undefined>((resolve) =>
      program.waiting.push(resolve),
    );
    try {
      program.process.stdin.write(`${JSON.stringify(ids)}\n`);
      program.process.stdin.flush();
    } catch {
      stop(program);
      return undefined;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => {
        stop(program);
        resolve(undefined);
      }, timeoutMs);
    });
    const report = await Promise.race([answered, late]);
    clearTimeout(timer);
    if (current === program && program.waiting.length === 0) {
      clearTimeout(idle);
      idle = setTimeout(() => {
        if (current === program && program.waiting.length === 0) {
          current = undefined;
          program.process.stdin.end();
        }
      }, idleMs);
      idle.unref();
    }
    return report;
  };
}

export type SessionLeaseProbeFunction = (sessionId: string) => Promise<SessionLease>;

/** How long a probe waits for more chats to ask about in the same question: a listing's page reads its files first. */
export const LEASE_BATCH_MS = 10;

/**
 * Creates the lease probe the session store and the chats take: `active` while another omp holds the chat, so a delete
 * refuses it, a listing shows it held and an open refuses to start a second omp on it; `inactive` when none does;
 * `unknown` when omp gave no answer. The chats asked within `LEASE_BATCH_MS` of the first (a listing's page) go to omp
 * in one question.
 */
export function sessionLeaseProbe(lookup: LeaseLookup): SessionLeaseProbeFunction {
  let batch:
    | { readonly ids: Set<string>; readonly report: Promise<LeaseReport | undefined> }
    | undefined;
  return async (sessionId) => {
    if (batch === undefined) {
      const ids = new Set<string>();
      const report = new Promise<LeaseReport | undefined>((resolve) => {
        setTimeout(() => {
          batch = undefined;
          resolve(lookup([...ids]));
        }, LEASE_BATCH_MS);
      });
      batch = { ids, report };
    }
    batch.ids.add(sessionId);
    const report = await batch.report;
    if (report === undefined || report.unknown.includes(sessionId)) return "unknown";
    return report.held.includes(sessionId) ? "active" : "inactive";
  };
}
