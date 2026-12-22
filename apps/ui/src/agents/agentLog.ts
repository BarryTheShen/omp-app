import type { SessionEntry } from "@oh-my-pi/pi-wire";
import type { AppClient } from "@omp-app/client";
import {
  type EntryId,
  SessionFilePath,
  SessionFileStore,
  type SubagentReadResult,
} from "@omp-app/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { OlderLoad } from "../chat/store";
import { readStep } from "../chat/wholeStep";
import { timedWait, useWaitProbe } from "../perf/waits";
import type { ReadEntry, ReadStep } from "../vendor/collab-web/lib/whole";

/** How often a running subagent's transcript is read again. */
const POLL_MS = 1200;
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

/** The part of a log held: its file, where the part starts and ends, and its entries. */
interface LogPosition {
  readonly file: string;
  readonly start: number;
  readonly nextByte: number;
  readonly entries: readonly SessionEntry[];
}

/** One page of a subagent's transcript: what was written from `fromByte` on, or the part before `before`. */
function readPage(
  client: AppClient,
  file: string,
  read: { readonly fromByte: number } | { readonly before?: number },
): Promise<SubagentReadResult> {
  const light = client.hasCapability("host.window-light");
  return client.port(SessionFileStore).readSubagent({
    sessionFile: SessionFilePath.parse(file),
    ...("fromByte" in read ? read : { ...read, maxBytes: light ? LIGHT_PAGE_BYTES : PAGE_BYTES }),
    ...(light ? { light: true } : {}),
  });
}

/**
 * A subagent's transcript, newest part first, for the web's Agent Hub and the iPhone app's agent view: it opens on the
 * last part of the file, follows what is written after (again every {@link POLL_MS} while it runs, and once more when it
 * has stopped), and reads older parts as the reader comes near the top. One read at a time, in order. A file that was
 * replaced opens again on its newest part.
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
  const queue = useRef<Promise<void>>(Promise.resolve());
  useWaitProbe(
    client,
    "agent: what it did",
    file !== undefined && !shown.loaded && error === null,
    "agents",
  );
  const publish = useCallback((): void => {
    const at = read.current;
    if (at !== null)
      setShown({ entries: at.entries, hasOlder: at.start > 0, olderLoad: "idle", loaded: true });
  }, []);

  useEffect(() => {
    if (file === undefined) return;
    let stopped = false;
    const open = async (): Promise<void> => {
      const page = await readPage(client, file, {});
      if (stopped) return;
      read.current = {
        file,
        start: page.fromByte,
        nextByte: page.nextByte,
        entries: page.entries as unknown as readonly SessionEntry[],
      };
      setError(null);
      publish();
    };
    const follow = async (): Promise<void> => {
      for (;;) {
        const at: LogPosition | null = read.current;
        if (at === null || at.file !== file) return open();
        const next = await readPage(client, file, { fromByte: at.nextByte });
        if (stopped) return;
        if (next.reset) return open();
        const fresh = next.entries as unknown as readonly SessionEntry[];
        read.current = {
          ...at,
          nextByte: next.nextByte,
          entries: fresh.length > 0 ? [...at.entries, ...fresh] : at.entries,
        };
        if (fresh.length > 0) publish();
        setError(null);
        // What was written since comes in pages: the last one brings no more bytes.
        if (next.nextByte <= next.fromByte) return;
      }
    };
    const run = (): void => {
      queue.current = queue.current
        .then(() => (stopped ? undefined : follow()))
        .catch((failure: unknown) => {
          if (!stopped) setError(failure instanceof Error ? failure.message : String(failure));
        });
    };
    run();
    if (!running) {
      return () => {
        stopped = true;
      };
    }
    const timer = setInterval(run, POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [client, file, running, publish]);

  const loadOlder = useCallback((): void => {
    if (file === undefined || read.current === null || read.current.start === 0) return;
    setShown((now) => ({ ...now, olderLoad: "loading" }));
    queue.current = queue.current
      .then(async () => {
        const at = read.current;
        if (at === null || at.file !== file || at.start === 0) return;
        const page = await readPage(client, file, { before: at.start });
        const latest = read.current;
        if (latest === null || latest.file !== file) return;
        read.current = {
          ...latest,
          start: page.fromByte,
          entries: [...(page.entries as unknown as readonly SessionEntry[]), ...latest.entries],
        };
        publish();
      })
      .catch(() => setShown((now) => ({ ...now, olderLoad: "failed" })));
  }, [client, file, publish]);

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
