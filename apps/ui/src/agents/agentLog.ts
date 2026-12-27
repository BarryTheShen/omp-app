import type { AppClient } from "@omp-app/client";
import {
  type EntryId,
  SessionFilePath,
  SessionFileStore,
  type SubagentReadResult,
} from "@omp-app/contracts";
import type { SessionEntry } from "@omp-app/contracts/chat";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OlderLoad } from "../chat/store";
import { readStep } from "../chat/wholeStep";
import { timedWait, useWaitProbe } from "../perf/waits";
import type { ReadEntry, ReadStep } from "../vendor/collab-web/lib/whole";
import { AgentLogReader, type LogPage, type LogPosition } from "./agentLogReader";

/**
 * How much of a log's file one read takes when it opens, and again each time older lines are wanted: its newest part
 * first. A phone tester's log runs to megabytes; read whole, it came as one 4 MB message that froze the desktop window
 * for a second as it opened, and the iPhone app downloaded 1.7 MB for one agent (2026-12-22).
 */
const PAGE_BYTES = 256 * 1024;
/** The same as light (`lightEntry`): of a megabyte of the file, some 50 KB come. */
const LIGHT_PAGE_BYTES = 1024 * 1024;

/** What a log shows: the entries read, whether older ones are left, and the read of them. */
export interface AgentLogRead {
  readonly entries: readonly SessionEntry[];
  readonly hasOlder: boolean;
  readonly olderLoad: OlderLoad;
  readonly error: string | null;
  /** Whether its first part has been read and shown. */
  readonly loaded: boolean;
  /** Reads the next older part (the transcript asks near its top, and its Try again). */
  readonly loadOlder: () => void;
  /** Reads a saved entry, or a step, whole: for a part that came cut and is opened. */
  readonly wholeEntry: ReadEntry;
  readonly wholeStep: ReadStep;
}

/** One page of a subagent's transcript: what was written from `fromByte` on, or the part before `before`. */
function readPage(client: AppClient, file: string, read: LogPage): Promise<SubagentReadResult> {
  const light = client.hasCapability("host.window-light");
  return client.port(SessionFileStore).readSubagent({
    sessionFile: SessionFilePath.parse(file),
    ...("fromByte" in read ? read : { ...read, maxBytes: light ? LIGHT_PAGE_BYTES : PAGE_BYTES }),
    ...(light ? { light: true } : {}),
  });
}

/** The first part of a log, with what the subagent was told in it, for a log whose newest part alone was read. */
export async function readBrief(client: AppClient, file: string): Promise<readonly SessionEntry[]> {
  const { entries } = await timedWait(
    client,
    "agent: its brief",
    readPage(client, file, { before: PAGE_BYTES }),
    "agents",
  );
  return entries as unknown as readonly SessionEntry[];
}

/**
 * A subagent's transcript, newest part first, for the web's view of a helper and the iPhone app's agent view: it opens on the
 * last part of the file, follows what is written after (while it runs, and once more when it has stopped), and reads
 * older parts as the reader comes near the top (`AgentLogReader`).
 */
export function useAgentLog(
  client: AppClient,
  file: string | undefined,
  running: boolean,
): AgentLogRead {
  const [shown, setShown] = useState<{
    readonly entries: readonly SessionEntry[];
    readonly hasOlder: boolean;
    readonly olderLoad: OlderLoad;
    readonly loaded: boolean;
  }>({ entries: [], hasOlder: false, olderLoad: "idle", loaded: false });
  const [error, setError] = useState<string | null>(null);
  /** Where the lines read start (older reads end there) and end (new ones start there); null before the first read. */
  const read = useRef<LogPosition | null>(null);
  const reader = useRef<AgentLogReader | null>(null);
  useWaitProbe(
    client,
    "agent: what it did",
    file !== undefined && !shown.loaded && error === null,
    "agents",
  );
  useEffect(() => {
    if (file === undefined) return;
    const reading = new AgentLogReader(
      {
        file,
        page: (page) => readPage(client, file, page),
        held: read,
        shown: ({ entries, start }) =>
          setShown({ entries, hasOlder: start > 0, olderLoad: "idle", loaded: true }),
        failed: (why) =>
          setError(why === null ? null : why instanceof Error ? why.message : String(why)),
        older: (olderLoad) => setShown((now) => ({ ...now, olderLoad })),
      },
      running,
    );
    reader.current = reading;
    return () => reading.stop();
  }, [client, file, running]);
  const loadOlder = useCallback(() => reader.current?.loadOlder(), []);

  const whole = useMemo(() => {
    /** Each entry read whole once; a read that failed is asked again. */
    const reads = new Map<string, ReturnType<ReadEntry>>();
    const wholeEntry: ReadEntry = (entryId) => {
      const known = reads.get(entryId);
      if (known !== undefined) return known;
      if (file === undefined) return Promise.resolve(undefined);
      const entry = client
        .port(SessionFileStore)
        .readEntryOutput({
          sessionFile: SessionFilePath.parse(file),
          entryId: entryId as EntryId,
        })
        .then((answer) => answer.entry as Record<string, unknown>);
      entry.catch(() => reads.delete(entryId));
      reads.set(entryId, entry);
      return timedWait(client, "agent: an opened step", entry, "agents");
    };
    return { wholeEntry, wholeStep: readStep(() => read.current?.entries ?? [], wholeEntry) };
  }, [client, file]);

  return { ...shown, error, loadOlder, ...whole };
}
