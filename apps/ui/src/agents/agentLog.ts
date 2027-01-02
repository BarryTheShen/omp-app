import type { SessionEntry } from "@oh-my-pi/pi-wire";
import type { AppClient } from "@omp-app/client";
import { type EntryId, SessionFilePath, SessionFileStore } from "@omp-app/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OlderLoad } from "../chat/store";
import { readStep } from "../chat/wholeStep";
import { timedWait, useWaitProbe } from "../perf/waits";
import type { ReadEntry, ReadStep } from "../vendor/collab-web/lib/whole";
import { AgentLogReader, type LogPosition } from "./agentLogReader";
import { keptLogs } from "./keptLogs";
import { PAGE_BYTES, readPage } from "./logPage";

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

interface Shown {
  readonly entries: readonly SessionEntry[];
  readonly hasOlder: boolean;
  readonly olderLoad: OlderLoad;
  readonly loaded: boolean;
}
const shownOf = ({ entries, start }: LogPosition): Shown => ({
  entries,
  hasOlder: start > 0,
  olderLoad: "idle",
  loaded: true,
});

/**
 * A subagent's transcript, newest part first, for the web's view of a helper and the iPhone app's agent view: it opens on the
 * last part of the file, as it was read ahead where its row showed before (`keptLogs.ts`), follows what is written after
 * (while it runs, and once more when it has stopped), and reads older parts as the reader comes near the top
 * (`AgentLogReader`).
 */
export function useAgentLog(
  client: AppClient,
  file: string | undefined,
  running: boolean,
): AgentLogRead {
  const logs = keptLogs(client);
  const [ahead] = useState(() => (file === undefined ? null : logs.get(file)));
  const [shown, setShown] = useState<Shown>(
    ahead === null
      ? { entries: [], hasOlder: false, olderLoad: "idle", loaded: false }
      : shownOf(ahead),
  );
  const [error, setError] = useState<string | null>(null);
  /** Where the lines read start (older reads end there) and end (new ones start there); null before the first read. */
  const read = useRef(ahead);
  const reader = useRef<AgentLogReader | null>(null);
  useWaitProbe(
    client,
    "agent: what it did",
    file !== undefined && !shown.loaded && error === null,
    "agents",
  );
  useEffect(() => {
    if (file === undefined) return;
    if (read.current?.file !== file) {
      const kept = logs.get(file);
      if (kept !== null) {
        read.current = kept;
        setShown(shownOf(kept));
      }
    }
    const reading = new AgentLogReader(
      {
        file,
        page: (page) =>
          "fromByte" in page || page.before !== undefined
            ? readPage(client, file, page)
            : logs.newest(file),
        held: read,
        shown: (log) => setShown(shownOf(log)),
        failed: (why) =>
          setError(why === null ? null : why instanceof Error ? why.message : String(why)),
        older: (olderLoad) => setShown((now) => ({ ...now, olderLoad })),
      },
      running,
    );
    reader.current = reading;
    return () => {
      reading.stop();
      if (read.current?.file === file) logs.keep(read.current);
    };
  }, [client, logs, file, running]);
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
