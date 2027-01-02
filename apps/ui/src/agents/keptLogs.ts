import type { AppClient } from "@omp-app/client";
import type { SubagentReadResult } from "@omp-app/contracts";
import { useCallback, useEffect, useRef } from "react";
import { entriesOf, type LogPosition } from "./agentLogReader";
import { readPage } from "./logPage";

/** How many logs are kept, those used last. One is some 50 KB. */
const LOGS_KEPT = 16;
/** One read back far up is not kept: it would be megabytes, and it opens on its newest part anyway. */
const ENTRIES_KEPT = 1_000;
/** Older than this, a log is read anew: one that is still written may have grown by megabytes. */
const GOOD_FOR_MS = 5 * 60_000;
/** One read this lately is not read ahead again. */
const FRESH_MS = 30_000;
/** So many are read ahead at once. */
const LANES = 3;
/** The pointer rests on a row this long before its log is read: passing over a list of hundreds reads none. */
const REST_MS = 120;

/**
 * The newest part of subagents' logs, read ahead as their rows show under a chat and kept as they are left: one that is
 * opened is there at once, and is read on from there. Each opening took a round trip before, half a second on a far
 * line (Jan 2).
 */
export class KeptLogs {
  readonly #client: AppClient;
  /** By file, the one used last at the end. */
  readonly #kept = new Map<string, { readonly at: number; readonly log: LogPosition }>();
  readonly #reading = new Map<string, Promise<SubagentReadResult>>();
  readonly #due = new Set<string>();
  #lanes = 0;

  constructor(client: AppClient) {
    this.#client = client;
  }

  /** The log as it was read last, if that is not long ago. */
  get(file: string): LogPosition | null {
    const kept = this.#kept.get(file);
    return kept !== undefined && Date.now() - kept.at < GOOD_FOR_MS ? kept.log : null;
  }

  keep(log: LogPosition): void {
    if (log.entries.length > ENTRIES_KEPT) return;
    this.#kept.delete(log.file);
    this.#kept.set(log.file, { at: Date.now(), log });
    for (const [oldest] of this.#kept) {
      if (this.#kept.size <= LOGS_KEPT) break;
      this.#kept.delete(oldest);
    }
  }

  /** The log's newest part; a read of it that is under way is joined. */
  newest(file: string): Promise<SubagentReadResult> {
    const underWay = this.#reading.get(file);
    if (underWay !== undefined) return underWay;
    const read = readPage(this.#client, file, {}).finally(() => this.#reading.delete(file));
    this.#reading.set(file, read);
    return read;
  }

  /** Reads these ahead, in their order. */
  ahead(files: Iterable<string>): void {
    for (const file of files)
      if (Date.now() - (this.#kept.get(file)?.at ?? 0) > FRESH_MS) this.#due.add(file);
    while (this.#lanes < LANES && this.#due.size > 0) void this.#lane();
  }

  async #lane(): Promise<void> {
    this.#lanes += 1;
    for (const file of this.#due) {
      this.#due.delete(file);
      try {
        const page = await this.newest(file);
        const { fromByte: start, nextByte } = page;
        this.keep({ file, start, nextByte, entries: entriesOf(page) });
      } catch {
        // Its view reads it, and says what is wrong.
      }
    }
    this.#lanes -= 1;
  }
}

const logs = new WeakMap<AppClient, KeptLogs>();

export function keptLogs(client: AppClient): KeptLogs {
  const known = logs.get(client) ?? new KeptLogs(client);
  logs.set(client, known);
  return known;
}

/** Reads the logs of the subagents whose rows show ahead, while somebody can see the rows. */
export function useLogsAhead(
  client: AppClient,
  rows: readonly { readonly sessionFile?: string }[],
  watched = true,
): void {
  const files = rows.flatMap(({ sessionFile }) => sessionFile ?? []).join("\n");
  useEffect(() => {
    if (watched && files !== "") keptLogs(client).ahead(files.split("\n"));
  }, [client, files, watched]);
}

/** Reads a log ahead once the pointer rests on its row: call it with the log's file, and with null as the pointer leaves. */
export function useLogAtRest(client: AppClient): (file: string | null) => void {
  const resting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(resting.current), []);
  return useCallback(
    (file) => {
      clearTimeout(resting.current);
      if (file !== null)
        resting.current = setTimeout(() => keptLogs(client).ahead([file]), REST_MS);
    },
    [client],
  );
}
