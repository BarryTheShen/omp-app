/**
 * A pi chat's commands in the background, for the app's Jobs panel and for whether the chat is at rest. They are the plugin's
 * (`pi-background-tasks`), which answers what others ask it on pi's event bus, in a form of its own that has a version.
 */
import type { EventBus } from "@earendil-works/pi-coding-agent";
import type { JobDetail, JobList, JobRow } from "@omp-app/contracts/chat-host";

const HOST = "pi-background-tasks:host";
/** Its largest page of a list, and its most of a job's output, in bytes. */
const PAGE = 50;
const OUTPUT_BYTES = 64 * 1024;
/** How many jobs that have ended a list carries, as with omp. */
const RECENT = 10;
const NONE: JobList = { running: [], recent: [] };

/** A job as the plugin tells of it. */
export interface Task {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly cwd: string;
  readonly status: "running" | "completed" | "failed" | "killed";
  readonly startTime: number;
  readonly endTime?: number;
  readonly exitCode?: number | null;
  readonly pid?: number;
}

/** What it tells one who has said his name, and by which he asks for the rest. */
interface Lease {
  readonly activationId: string;
  readonly leaseId: string;
  readonly counts: { readonly running: number };
}

interface Answer {
  readonly request_id: string;
  readonly ok: boolean;
  readonly result: unknown;
  readonly error: { readonly message: string };
}

export class Jobs {
  readonly #events: EventBus;
  /** Requests of one lease are numbered. */
  #asked = 0;

  /** `changed` hears of each job that begins, writes or ends. */
  constructor(events: EventBus, changed: () => void) {
    this.#events = events;
    events.on(`${HOST}:changed:v1`, changed);
  }

  get running(): number {
    return this.#lease()?.counts.running ?? 0;
  }

  /** The commands, and `helpers`: the chat's, which are jobs too. */
  async list(helpers: JobList, recent = RECENT): Promise<JobList> {
    const commands = await this.#commands();
    return {
      running: [...commands.running, ...helpers.running],
      recent: [...commands.recent, ...helpers.recent]
        .sort((a, b) => (b.endTime ?? 0) - (a.endTime ?? 0))
        .slice(0, recent),
    };
  }

  /** None in a chat without the plugin. */
  async #commands(): Promise<JobList> {
    if (this.#lease() === null) return NONE;
    const rows: JobRow[] = [];
    let cursor: string | null | undefined;
    while (cursor !== null) {
      const page: {
        readonly tasks: readonly { readonly task: Task }[];
        readonly nextCursor: string | null;
      } = await this.#ask("list", { limit: PAGE, ...(cursor === undefined ? {} : { cursor }) });
      rows.push(...page.tasks.map(({ task }) => rowOf(task)));
      cursor = page.nextCursor;
    }
    return {
      running: rows.filter(({ status }) => status === "running"),
      recent: rows.filter(({ status }) => status !== "running"),
    };
  }

  /** Null for a job it does not know. */
  async inspect(taskId: string): Promise<JobDetail | null> {
    const found = await this.#ask<{ readonly task: { readonly task: Task } }>("detail", {
      taskId,
    }).catch(() => null);
    if (found === null) return null;
    const { id, command, cwd, status, pid, exitCode } = found.task.task;
    // A job that has written nothing has no output yet.
    const written = await this.#ask<{ readonly text: string; readonly truncated: boolean }>(
      "logs",
      { taskId, maxBytes: OUTPUT_BYTES, tail: true },
    ).catch(() => null);
    return {
      id,
      command,
      cwd,
      pids: status === "running" && pid !== undefined ? [pid] : [],
      ...(typeof exitCode === "number" ? { exitCode } : {}),
      ...(written === null ? {} : { output: written.text }),
      outputCut: written?.truncated ?? false,
    };
  }

  /** False for one that has ended, or that it does not know. */
  async cancel(taskId: string): Promise<boolean> {
    const stopped = await this.#ask<{ readonly alreadyTerminal: boolean }>("stop", {
      taskId,
    }).catch(() => null);
    return stopped?.alreadyTerminal === false;
  }

  /** Null once pi's session is over, and without the plugin. */
  #lease(): Lease | null {
    let lease: Lease | null = null;
    // Answered before the next line, or not at all; the same one again to one it knows.
    this.#send("subscribe", { clientId: "omp-app" }, ({ ok, result }) => {
      if (ok) lease = result as Lease;
    })();
    return lease;
  }

  #ask<Result>(operation: string, payload: object): Promise<Result> {
    const lease = this.#lease();
    if (lease === null) return Promise.reject(new Error("The chat's jobs are over."));
    const { activationId, leaseId } = lease;
    this.#asked += 1;
    const numbered = { ...payload, activationId, leaseId, sequence: this.#asked };
    return new Promise((resolve, reject) => {
      this.#send(operation, numbered, ({ ok, result, error }) => {
        if (ok) resolve(result as Result);
        else reject(new Error(error.message));
      });
    });
  }

  /** Asks, and gives what stops the waiting for an answer. */
  #send(operation: string, payload: object, take: (answer: Answer) => void): () => void {
    const request_id = crypto.randomUUID();
    const stop = this.#events.on(`${HOST}:response:v1`, (data) => {
      const answer = data as Answer;
      if (answer.request_id !== request_id) return;
      stop();
      take(answer);
    });
    const schema_version = "pi-background-tasks.host-request.v1";
    this.#events.emit(`${HOST}:request:v1`, { schema_version, request_id, operation, payload });
    return stop;
  }
}

export const rowOf = ({ id, name, status, startTime, endTime }: Task): JobRow => ({
  id,
  type: "bash",
  status: status === "killed" ? "cancelled" : status,
  label: name,
  startTime,
  ...(endTime === undefined ? {} : { endTime }),
  own: true,
});
