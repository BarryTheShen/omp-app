import type { Dirent } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { scanRecordedOutcomes } from "./recorded-outcomes";
import { type SubagentScanCache, sharedSubagentScanCache } from "./subagent-cache";
import { readTranscriptFacts, type TranscriptFacts } from "./subagent-scanner";
import type {
  ParseWarning,
  RecordedWorkerStatus,
  SessionLeaseState,
  SubagentFinalStatus,
  SubagentTranscript,
} from "./types";
import { workerFailureReason } from "./worker-reason";

function isAdvisorTranscriptName(name: string): boolean {
  return name === "__advisor.jsonl" || (name.startsWith("__advisor.") && name.endsWith(".jsonl"));
}

function tombstoneName(transcriptName: string): string {
  return `${transcriptName}.tombstone`;
}

/** A file the collector walks as a transcript: a `.jsonl` that is neither a backup nor an advisor. */
export function isCollectedTranscriptName(name: string): boolean {
  return name.endsWith(".jsonl") && !name.includes(".bak") && !isAdvisorTranscriptName(name);
}

/** Whether a live omp holds one worker's own session. `free` means none does, so the worker cannot still be running. */
export type WorkerLeaseProbe = (
  sessionId: string,
  sessionFile: string,
) => Promise<SessionLeaseState>;

/**
 * A worker that records no end is `unknown`, because omp may still be running it. When no live omp holds the worker's
 * own session, nothing runs it: omp was stopped or killed before the worker could record an end, so it is stopped.
 */
async function settled(
  worker: SubagentTranscript,
  leaseOf: WorkerLeaseProbe,
): Promise<SubagentTranscript> {
  if (worker.status !== "unknown" || worker.id === undefined) return worker;
  if ((await leaseOf(worker.id, worker.sessionFile)) !== "free") return worker;
  return {
    ...worker,
    status: "stopped",
    endedAt: worker.endedAt ?? (await lastWrittenAt(endingFiles(worker.sessionFile))),
  };
}

/**
 * How a worker ended: its own records decide, and its abort marker decides when they say nothing. A transcript that
 * records no end is `unknown` here; `settled` may make it `stopped`.
 */
function finalStatusOf(facts: TranscriptFacts, aborted: boolean): SubagentFinalStatus {
  if (facts.sawSuccessfulYield) return "completed";
  if (facts.assistantStopReason === "error") return "failed";
  if (aborted || facts.assistantStopReason === "aborted") return "aborted";
  if (facts.endedNormally) return "stopped";
  return "unknown";
}

/** The files whose last write says when a worker ended: its transcript, and its abort marker. */
const endingFiles = (sessionFile: string): readonly string[] => [
  sessionFile,
  path.join(path.dirname(sessionFile), tombstoneName(path.basename(sessionFile))),
];

/** The newest modification time among the files that exist, as an ISO string; null when none does. */
async function lastWrittenAt(files: readonly string[]): Promise<string | null> {
  let newest = 0;
  for (const file of files) {
    try {
      newest = Math.max(newest, (await fs.stat(file)).mtimeMs);
    } catch {
      // A file that is not there, such as an abort marker, has no time to contribute.
    }
  }
  return newest === 0 ? null : new Date(newest).toISOString();
}

export interface SubagentCollection {
  readonly subagents: readonly SubagentTranscript[];
  readonly parseWarnings: readonly ParseWarning[];
}

interface WalkContext {
  readonly root: string;
  readonly parentKey: string | null;
  readonly output: SubagentTranscript[];
  readonly warnings: ParseWarning[];
  readonly cache: SubagentScanCache;
}

/** A path's real path, or undefined when it cannot be read. */
async function realpathOf(file: string): Promise<string | undefined> {
  try {
    return await fs.realpath(file);
  } catch {
    return undefined;
  }
}

/**
 * The outcomes a parent session records for its workers. The scan resumes where the cache's last scan of that parent
 * ended. A parent that is missing or unreadable records none.
 */
async function outcomesOf(
  parentFile: string,
  cache: SubagentScanCache,
): Promise<ReadonlyMap<string, RecordedWorkerStatus>> {
  const key = await realpathOf(parentFile);
  if (key === undefined) return new Map();
  const state = await scanRecordedOutcomes(parentFile, cache.parent(key), {
    onRead: (bytes) => cache.onRead?.(parentFile, bytes),
  });
  if (state === undefined) {
    cache.forgetParent(key);
    return new Map();
  }
  cache.putParent(key, state);
  return state.outcomes;
}

/**
 * A transcript's facts: from the cache while the file keeps the identity it was read with, else read on from where the
 * last read stopped. Throws when the file cannot be read.
 */
async function factsOf(
  cache: SubagentScanCache,
  realFile: string,
  sessionFile: string,
): Promise<TranscriptFacts> {
  const info = await fs.stat(sessionFile);
  const identity = { dev: info.dev, ino: info.ino, size: info.size, mtimeMs: info.mtimeMs };
  const known = cache.transcript(realFile, identity);
  if (known !== undefined) return known;
  const read = await readTranscriptFacts(sessionFile, cache.resume(realFile, identity), (bytes) =>
    cache.onRead?.(sessionFile, bytes),
  );
  cache.putTranscript(realFile, identity, read.facts, read.resume);
  return read.facts;
}

/** A folder of workers' transcripts: the workers of one parent. */
interface WorkerFolder {
  readonly root: string;
  /** Its real path: with a file's name, a transcript's key in the cache. */
  readonly realRoot: string;
  readonly parentKey: string | null;
  readonly files: ReadonlySet<string>;
  readonly folders: ReadonlySet<string>;
}

const unreadableFolder = (root: string): ParseWarning => ({
  code: "subagent_read_error",
  message: "Could not read the subagent folder",
  sessionFile: root,
});

const workerIdOf = (name: string): string => name.slice(0, -".jsonl".length);
const workerKeyOf = ({ parentKey }: WorkerFolder, name: string): string =>
  parentKey === null ? workerIdOf(name) : `${parentKey}/${workerIdOf(name)}`;

/** The folder's names; undefined when it is not there, cannot be read or holds no worker. */
async function workerFolder(
  root: string,
  parentKey: string | null,
  warnings: ParseWarning[],
): Promise<WorkerFolder | undefined> {
  let entries: Dirent[];
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch (error) {
    const code =
      typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
    if (code !== "ENOENT" && code !== "ENOTDIR") warnings.push(unreadableFolder(root));
    return undefined;
  }
  const files = entries
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();
  if (!files.some(isCollectedTranscriptName)) return undefined;
  const realRoot = await realpathOf(root);
  if (realRoot === undefined) {
    warnings.push(unreadableFolder(root));
    return undefined;
  }
  const folders = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name);
  return { root, realRoot, parentKey, files: new Set(files), folders: new Set(folders) };
}

/** One worker as its transcript, its abort marker and its parent's records tell it; undefined for a file with no header. */
async function workerIn(
  folder: WorkerFolder,
  name: string,
  outcomes: ReadonlyMap<string, RecordedWorkerStatus>,
  cache: SubagentScanCache,
  warnings: ParseWarning[],
): Promise<SubagentTranscript | undefined> {
  const agentId = workerIdOf(name);
  const sessionFile = path.join(folder.root, name);
  let facts: TranscriptFacts;
  try {
    facts = await factsOf(cache, path.join(folder.realRoot, name), sessionFile);
  } catch {
    warnings.push({
      code: "subagent_read_error",
      message: "Could not read the subagent's transcript",
      sessionFile,
    });
    return undefined;
  }
  const parseWarnings: ParseWarning[] = facts.warnings.map((item) => ({ ...item, sessionFile }));
  warnings.push(...parseWarnings);
  if (facts.header === undefined) return undefined;
  const aborted = folder.files.has(tombstoneName(name));
  const recordedStatus = outcomes.get(agentId);
  const status = finalStatusOf(facts, aborted);
  const endedAt =
    status === "unknown" && recordedStatus === undefined
      ? null
      : await lastWrittenAt(endingFiles(sessionFile));
  const reason =
    status === "failed" ? workerFailureReason(facts.assistantError ?? undefined) : undefined;
  return {
    key: workerKeyOf(folder, name),
    agentId,
    parent: folder.parentKey,
    sessionFile,
    path: sessionFile,
    id: facts.header.id,
    header: facts.header,
    entryCount: facts.entryCount,
    leafId: facts.leafId,
    aborted,
    status,
    endedAt,
    agent: facts.agent,
    ...(reason === undefined ? {} : { reason }),
    ...(recordedStatus === undefined ? {} : { recordedStatus }),
    parseWarnings,
  };
}

async function walkSubagentDirectory(context: WalkContext): Promise<void> {
  const { root, parentKey, output, warnings, cache } = context;
  const folder = await workerFolder(root, parentKey, warnings);
  if (folder === undefined) return;
  const outcomes = await outcomesOf(`${root}.jsonl`, cache);
  for (const name of folder.files) {
    if (!isCollectedTranscriptName(name)) continue;
    const worker = await workerIn(folder, name, outcomes, cache, warnings);
    if (worker !== undefined) output.push(worker);
    if (folder.folders.has(workerIdOf(name)))
      await walkSubagentDirectory({
        ...context,
        root: path.join(root, workerIdOf(name)),
        parentKey: workerKeyOf(folder, name),
      });
  }
}

/** A transcript that is there, and when it was written last. */
interface WrittenWorker {
  readonly folder: WorkerFolder;
  readonly name: string;
  readonly at: number;
}

/** Every worker below `root`, by its files' names and times alone. */
async function workersBelow(root: string, parentKey: string | null): Promise<WrittenWorker[]> {
  const folder = await workerFolder(root, parentKey, []);
  if (folder === undefined) return [];
  const found = await Promise.all(
    [...folder.files].filter(isCollectedTranscriptName).map(async (name) => {
      const id = workerIdOf(name);
      const [info, below] = await Promise.all([
        fs.stat(path.join(root, name)).catch(() => undefined),
        folder.folders.has(id)
          ? workersBelow(path.join(root, id), workerKeyOf(folder, name))
          : undefined,
      ]);
      return [
        ...(info === undefined ? [] : [{ folder, name, at: info.mtimeMs }]),
        ...(below ?? []),
      ];
    }),
  );
  return found.flat();
}

/**
 * The `newest` workers of a chat, by when their transcripts were last written, the latest first, and how many it has:
 * only those are read, however many hundred there are.
 */
export async function newestSubagentTranscripts(
  sessionFile: string,
  newest: number,
  leaseOf?: WorkerLeaseProbe,
  cache: SubagentScanCache = sharedSubagentScanCache,
): Promise<{ readonly subagents: readonly SubagentTranscript[]; readonly total: number }> {
  if (!sessionFile.endsWith(".jsonl")) return { subagents: [], total: 0 };
  await cache.ready();
  const all = await workersBelow(sessionFile.slice(0, -".jsonl".length), null);
  const latest = all.sort((a, b) => b.at - a.at).slice(0, newest);
  const outcomes = new Map(
    await Promise.all(
      [...new Set(latest.map(({ folder }) => folder))].map(
        async (folder) => [folder, await outcomesOf(`${folder.root}.jsonl`, cache)] as const,
      ),
    ),
  );
  const read = await Promise.all(
    latest.map(async ({ folder, name }) => {
      const worker = await workerIn(folder, name, outcomes.get(folder) ?? new Map(), cache, []);
      return worker === undefined || leaseOf === undefined ? worker : settled(worker, leaseOf);
    }),
  );
  return { subagents: read.filter((worker) => worker !== undefined), total: all.length };
}

/**
 * Discover nested `<session-stem>/<AgentId>.jsonl` transcripts. Advisor files,
 * backups and symlinked directories are excluded exactly as omp's collector
 * does; tombstones remain visible as `aborted` metadata.
 * With `leaseOf`, a worker that records no end is stopped once no live omp holds its own session.
 * `cache` keeps each transcript's facts and each parent's outcomes between calls; without one, the process's shared
 * in-memory cache is used.
 */
export async function collectSubagentTranscripts(
  sessionFile: string,
  leaseOf?: WorkerLeaseProbe,
  cache: SubagentScanCache = sharedSubagentScanCache,
): Promise<SubagentCollection> {
  if (!sessionFile.endsWith(".jsonl")) return { subagents: [], parseWarnings: [] };
  await cache.ready();
  const output: SubagentTranscript[] = [];
  const warnings: ParseWarning[] = [];
  await walkSubagentDirectory({
    root: sessionFile.slice(0, -".jsonl".length),
    parentKey: null,
    output,
    warnings,
    cache,
  });
  // All of them at once, so omp is asked in one question: one after the other, nine that recorded no end took a chat of
  // 314 workers 0.8 s at each opening (2026-12-24).
  const subagents =
    leaseOf === undefined
      ? output
      : await Promise.all(output.map((worker) => settled(worker, leaseOf)));
  return { subagents, parseWarnings: warnings };
}
