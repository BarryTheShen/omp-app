import { createHash } from "node:crypto";
import { type Dirent, type Stats, statSync } from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  AppFailure,
  lightEntry,
  SESSION_DELETE_OTHER_VIEW,
  SESSION_DELETE_RUNNING_TURN,
  type SessionDeleteRefusal,
  type SessionEntryOutputArgs,
  type SessionEntryOutputResult,
  type SessionEntryWindow,
  type SessionEntryWindowArgs,
  undrawnEntry,
} from "@omp-app/contracts";
import { headerTimestamp, lastMessageTimestamp, TAIL_CAP_BYTES } from "./activity";
import {
  type ContinuationLink,
  continuationLink,
  generatedFileName,
  heldByCopy,
  newestCopy,
  type SessionCopy,
} from "./continuation";
import { detectSessionLiveness } from "./liveness";
import { defaultSessionsRoot, sessionBucketName, sessionBucketPath } from "./paths";
import { LISTING_READ_LIMITS, REFRESH_READ_LIMITS, ReadBudget } from "./read-budget";
import { createSubagentScanCache, type SubagentScanCache } from "./subagent-cache";
import {
  readSubagentBefore,
  readSubagentPage,
  type SubagentPage,
  subagentTranscriptPath,
} from "./subagent-read";
import {
  collectSubagentTranscripts,
  newestSubagentTranscripts,
  type WorkerLeaseProbe,
} from "./subagents";
import {
  promptLine,
  readSessionHeader,
  type SessionSummary,
  summarizeSessionFile,
} from "./summary";
import {
  type FileIdentity,
  identityOf,
  type StoredSummary,
  SUMMARY_CACHE_FILE,
  SummaryCache,
  type SummaryCacheEntry,
  sameIdentity,
  storedSummaryOf,
  summaryOf,
} from "./summary-cache";
import { type ResumeState, readSummary, resumeSummary, type SummaryRead } from "./summary-resume";
import { sessionDisplayTitle } from "./title-card";
import type {
  FencedChat,
  ListFoldersArgs,
  ListSessionsArgs,
  ListSubagentsArgs,
  ParseWarning,
  ReadSessionArgs,
  RunningChat,
  SessionFile,
  SessionFileStoreOptions,
  SessionFolder,
  SessionFoldersResult,
  SessionLeaseState,
  SessionListResult,
  SessionTurn,
  SubagentListResult,
} from "./types";
import {
  leaveOutUnread,
  readEntryOutput as readOutputFromFile,
  readResultOutput,
  readEntryWindow as readWindowFromFile,
} from "./window";

export interface SessionReadOutcome {
  readonly file?: SessionFile;
  readonly parseWarnings: readonly ParseWarning[];
  readonly missing: boolean;
}

/** What a delete removed: the chat's id and the path of its session file. */
export interface SessionDeletion {
  readonly id: string;
  readonly sessionFile: string;
  /** The artifacts directory that could not be removed: it stays, and the delete still succeeded. */
  readonly artifactsKept?: string;
}

/**
 * What the store reports from its background work. `refreshed`: a chat whose cached facts were stale has been read again, so
 * its listing entry is current. `failed`: a background read or write did not succeed; the cache then drops the facts it could
 * not check, or is rewritten.
 */
export type SessionBackgroundEvent =
  | {
      readonly kind: "refreshed";
      readonly sessionFile: string;
      readonly id: string;
      readonly cwd: string;
    }
  | { readonly kind: "failed"; readonly sessionFile?: string; readonly message: string };

function appFailure(
  code: "invalid_args" | "not_found" | "permission" | "internal" | "conflict" | "unavailable",
  message: string,
  retryable: boolean,
  cause?: unknown,
): AppFailure {
  const appError = { code, message, retryable } as const;
  return cause === undefined ? new AppFailure(appError) : new AppFailure(appError, { cause });
}

function fileErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  const value = error.code;
  return typeof value === "string" ? value : undefined;
}

function isMissing(error: unknown): boolean {
  const code = fileErrorCode(error);
  return code === "ENOENT" || code === "ENOTDIR";
}

function normalizeSessionFile(value: string): string {
  return path.resolve(value);
}

/** True when `child` is inside `parent`, compared as resolved paths; `parent` itself is not inside it. */
function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative !== "" && relative.split(path.sep)[0] !== ".." && !path.isAbsolute(relative);
}

/** The refusal for a path the caller made up, or one that the folder's listing does not return. */
function notListed(): AppFailure {
  return appFailure("not_found", "This chat is not in the list", false);
}

function parseCursor(cursor: string | undefined): number {
  if (cursor === undefined || cursor === "") return 0;
  if (!/^\d+$/.test(cursor)) throw appFailure("invalid_args", "Invalid session-list cursor", false);
  const offset = Number(cursor);
  if (!Number.isSafeInteger(offset))
    throw appFailure("invalid_args", "Invalid session-list cursor", false);
  return offset;
}

function parseLimit(limit: number | undefined): number | undefined {
  if (limit === undefined) return undefined;
  if (!Number.isSafeInteger(limit) || limit < 1) {
    throw appFailure("invalid_args", "Session-list limit must be a positive integer", false);
  }
  return limit;
}

function warningForReadFailure(sessionFile: string, error: unknown): ParseWarning {
  const code = fileErrorCode(error);
  return {
    code: "read_error",
    message:
      code === "EACCES"
        ? "Could not read the chat's file. Permission was denied"
        : "Could not read the chat's file",
    sessionFile,
  };
}

function serverOwnsSession(
  options: SessionFileStoreOptions,
  sessionId: string,
  sessionFile: string,
): boolean {
  if (options.serverOwnsSession?.(sessionId, sessionFile)) return true;
  const ids =
    typeof options.serverSessionIds === "function"
      ? options.serverSessionIds()
      : options.serverSessionIds;
  return ids?.has(sessionId) ?? false;
}

/**
 * The refusal of a delete for a chat omp still holds. A chat the server keeps only for omp's idle time, which no other view
 * holds, has an omp still on its way out: the person is asked to try again. A chat another view holds open is refused in
 * words that say so. A lease another process holds is refused as a chat omp has open. `ownViews` are the views of the
 * connection asking the delete: they are not another view.
 */
function heldFailure(
  options: SessionFileStoreOptions,
  sessionId: string,
  serverProcess: boolean,
  ownViews = 0,
): AppFailure {
  if (serverProcess && !watchedByOthers(options, sessionId, ownViews)) {
    return appFailure("conflict", "The chat is still being finished. Try again soon.", true);
  }
  return appFailure(
    "conflict",
    serverProcess
      ? SESSION_DELETE_OTHER_VIEW
      : "This chat is open outside the app, for example in a terminal. Close it there before you delete it.",
    true,
  );
}

/** Whether a view other than the connection's own holds the chat open. */
function watchedByOthers(
  options: SessionFileStoreOptions,
  sessionId: string,
  ownViews: number,
): boolean {
  if (options.views !== undefined) return options.views.watcherCount(sessionId) > ownViews;
  return options.serverWatches?.(sessionId) !== false;
}

/** The chat's turn state when this server runs omp for it; absent otherwise (a chat open in another omp has none). */
function turnFields(
  options: SessionFileStoreOptions,
  sessionId: string,
): { readonly turn?: SessionTurn } {
  const turn = options.turnOf?.(sessionId);
  return turn === undefined ? {} : { turn };
}

/**
 * A place in a listing's order: the time the chat last had a message (in whole milliseconds), the base name and a tag
 * (a short hash of the full path). The base name orders chats with the same time, and the tag orders files that also
 * share a base name.
 */
interface ListingPlace {
  readonly activityMs: number;
  readonly name: string;
  readonly tag: string;
}

/** A chat a person can name (`names`): its name as the lists show it, where it is and when it last had a message. */
export interface NamedSession {
  readonly id: string;
  readonly name: string;
  readonly folder: string;
  readonly sessionFile: string;
  readonly updatedAt: string;
}

/** A file a listing may show: found by its name, size and times; its update time is read by `#updatedAt`. */
interface SessionCandidate extends ListingPlace {
  readonly file: string;
  /** The file's real path: the key of its cached facts. */
  readonly real: string;
  readonly size: number;
  /** The file's modified time and identity: the cached facts are valid while these are unchanged. */
  readonly mtimeMs: number;
  readonly dev: number;
  readonly ino: number;
  /** When the chat last had a message, as an ISO time: the time a listing shows. */
  readonly updatedAt: string;
}

/** A short hash of a file's full path, the last part of its place in a listing. */
function placeTag(file: string): string {
  return createHash("sha256").update(file).digest("hex").slice(0, 16);
}

/** The same file: a file keeps its device and inode while it is appended to, and a rewrite gives it a new inode. */
function sameInode(cached: FileIdentity | undefined, current: FileIdentity): boolean {
  return cached !== undefined && cached.dev === current.dev && cached.ino === current.ino;
}

/** The state an earlier read kept for a file: only while the file keeps its inode. The state's own checks decide the rest. */
function priorOf(
  cached: SummaryCacheEntry | undefined,
  identity: FileIdentity,
): ResumeState | undefined {
  return cached?.resume !== undefined && sameInode(cached.identity, identity)
    ? cached.resume
    : undefined;
}

/** The listing's order: newest first by the whole milliseconds of the update time, then by base name, then tag. */
function newestFirst(left: ListingPlace, right: ListingPlace): number {
  const leftTime = Math.trunc(left.activityMs);
  const rightTime = Math.trunc(right.activityMs);
  if (leftTime !== rightTime) return rightTime - leftTime;
  if (left.name !== right.name) return left.name < right.name ? -1 : 1;
  if (left.tag === right.tag) return 0;
  return left.tag < right.tag ? -1 : 1;
}

/**
 * A listing cursor is the place of the last file of a page, in the listing's order: `a.<update time>.<tag>.<base name>`,
 * the time in whole milliseconds and the name in base64url. It never carries the path, so it stays short whatever the
 * folder, and a name is at most 255 bytes, so the cursor is at most about 375 characters. A place rather than a count: a
 * file deleted or added before it does not move the files after it. Clients pass it back unread.
 */
function encodeListingCursor(place: ListingPlace): string {
  const name = Buffer.from(place.name, "utf8").toString("base64url");
  return `a.${Math.trunc(place.activityMs)}.${place.tag}.${name}`;
}

/**
 * The place a cursor names. A cursor in the form listings used before their order was the update time names no place:
 * it is stale, so the list starts again from its top (undefined). Any other text is an invalid cursor.
 */
function decodeListingCursor(cursor: string): ListingPlace | undefined {
  const invalid = () => appFailure("invalid_args", "Invalid session-list cursor", false);
  const parts = cursor.split(".");
  if (
    parts.length === 3 &&
    /^-?\d{1,16}$/.test(parts[0] ?? "") &&
    /^[0-9a-f]{16}$/.test(parts[1] ?? "")
  ) {
    return undefined;
  }
  if (parts.length !== 4 || parts[0] !== "a") throw invalid();
  const [, time, tag, encodedName] = parts as [string, string, string, string];
  const activityMs = Number(time);
  if (!/^-?\d{1,16}$/.test(time) || !Number.isSafeInteger(activityMs)) throw invalid();
  if (!/^[0-9a-f]{16}$/.test(tag)) throw invalid();
  const name = Buffer.from(encodedName, "base64url").toString("utf8");
  if (name.length === 0) throw invalid();
  return { activityMs, name, tag };
}

/** Working folders remembered per file; the oldest are forgotten first. */
const CWD_CACHE_LIMIT = 2_000;
/** Files stat-ed or read at the same moment, so a folder with many sessions can't exhaust file handles. */
const FILE_BATCH = 24;

/** A session file as its folder names it, and where it really is. */
interface FoundFile {
  readonly file: string;
  readonly real: string;
}

const isSessionName = (name: string): boolean => name.endsWith(".jsonl") && !name.includes(".bak");

async function inBatches<T, R>(items: readonly T[], work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < items.length; start += FILE_BATCH) {
    results.push(...(await Promise.all(items.slice(start, start + FILE_BATCH).map(work))));
  }
  return results;
}

/** Where the chats of one harness lie; none is named for omp's. */
interface ChatRoot {
  readonly root: string;
  readonly harness?: string;
}

/**
 * Read-only access to the chats' files: omp's native session JSONL files, and those of the other harnesses, which the app
 * writes in the same form under roots of their own. This class never
 * creates buckets, migrates legacy names, writes transcripts or mutates any
 * artifact beside a session file.
 */
export class SessionFileStore {
  readonly sessionsRoot: string;
  /** omp's root, then the others'. */
  readonly #roots: readonly [ChatRoot, ...ChatRoot[]];
  readonly #options: SessionFileStoreOptions;
  /** The names of all session files being read now (`#namedAfter`). */
  #filesRead: Promise<FoundFile[]> | undefined;
  readonly #cwds = new Map<string, { size: number; mtimeMs: number; cwd: string | undefined }>();
  /** The facts each chat file's listing read. They are kept in the app data folder between starts when it is set. */
  readonly #cache: SummaryCache;
  /** The worker transcripts' facts and the parents' recorded outcomes, kept in the app data folder between starts when it is set. */
  readonly #subagentScans: SubagentScanCache;
  /**
   * The file each chat a folder listing has shown was found at, by id. omp reads a folder's own bucket by its path, which
   * follows a symlinked bucket; only its all-folders scans skip one. Opening a chat that only its folder shows uses the
   * file that listing found, and an entry is checked against that file before it is used (see `#candidatesFor`).
   */
  readonly #listedFiles = new Map<string, string>();
  /** The bytes a listing has in flight, and how many files: see `read-budget.ts`. */
  readonly #budget = new ReadBudget();
  /** The bytes the background refreshes have in flight: their own budget, so that a refresh never holds up a listing. */
  readonly #refreshBudget = new ReadBudget(REFRESH_READ_LIMITS);
  /** The refreshes under way, by real path; `cancelled` is set when the chat is deleted or the store closes. */
  readonly #refreshes = new Map<string, { cancelled: boolean }>();
  /** The refreshes under way until each settles: `close` waits for them. */
  readonly #refreshing = new Set<Promise<void>>();
  /**
   * The summary reads under way, by real path, with the file identity each reads: a caller that asks while one runs shares
   * it (pages asking for the same list together) instead of reading the file again behind it in the budget.
   */
  readonly #summaryReads = new Map<
    string,
    { readonly identity: FileIdentity; readonly stored: Promise<StoredSummary> }
  >();
  /**
   * A file's summary from before it changed, kept in memory after a newer read of the file (its update time) replaced the
   * cache entry, until a summary of the file as it is now is kept: a large changed chat is served from it (`#largeChanged`).
   */
  readonly #earlierSummaries = new Map<string, StoredSummary>();
  /** The files being removed right now (`isGone`). */
  readonly #removing = new Set<string>();
  /** Set by `close`: no refresh starts, and nothing is cached, after it. */
  #closed = false;
  /** Reads a chat's summary for a listing and a background refresh: the store's own reader unless one is given. */
  readonly #summarize: (
    sessionFile: string,
    size: number,
    prior?: ResumeState,
  ) => Promise<SummaryRead>;
  readonly #backgroundListeners = new Set<(event: SessionBackgroundEvent) => void>();

  /** A worker's own session lease, read by `collectSubagentTranscripts`: `free` once no live omp holds that session. */
  #workerLease(): WorkerLeaseProbe {
    // The probe asks omp once for the workers a listing asks about in one turn (`sessionLeaseProbe`).
    const probe = this.#options.leaseProbe;
    return async (sessionId, sessionFile) =>
      (await detectSessionLiveness(sessionId, sessionFile, probe)).lease;
  }

  constructor(options: SessionFileStoreOptions = {}) {
    this.#options = options;
    this.#summarize = options.summarizeFile ?? readSummary;
    this.sessionsRoot = path.resolve(
      options.sessionsRoot ?? defaultSessionsRoot({ home: options.home }),
    );
    this.#roots = [
      { root: this.sessionsRoot },
      ...(options.others ?? []).map(({ id, root }) => ({ root: path.resolve(root), harness: id })),
    ];
    this.#cache = new SummaryCache({
      ...(options.appDataDir === undefined
        ? {}
        : { file: path.join(path.resolve(options.appDataDir), SUMMARY_CACHE_FILE) }),
      onError: (error) => {
        this.#emit({
          kind: "failed",
          message: error instanceof Error ? error.message : String(error),
        });
      },
    });
    void this.#cache.ready();
    this.#subagentScans = createSubagentScanCache(options.appDataDir, {
      onError: (error) => {
        this.#emit({
          kind: "failed",
          message: error instanceof Error ? error.message : String(error),
        });
      },
    });
    void this.#subagentScans.ready();
  }

  /** The root a file lies under; omp's for one that lies under none, which every check of a path then refuses. */
  #rootOf(file: string): ChatRoot {
    const other = this.#roots.find(
      ({ root, harness }) => harness !== undefined && isInside(root, file),
    );
    return other ?? this.#roots[0];
  }

  /** What the server knows of an agent's chat by where its file lies; null: a file no chat of the server's; undefined: no agent's. */
  #fence(file: string): FencedChat | null | undefined {
    // Only omp runs agents.
    if (this.#rootOf(file).harness !== undefined) return undefined;
    return this.#options.fenced?.(path.basename(path.dirname(file)), generatedFileName(file)?.id);
  }

  /** A header as far as it is believed; undefined for an agent's file that says it is another chat. */
  #believed<T extends { readonly id: string; readonly cwd: string }>(
    file: string,
    header: T,
  ): T | undefined {
    const fence = this.#fence(file);
    if (fence === undefined) return header;
    return fence === null || fence.id !== header.id ? undefined : { ...header, cwd: fence.folder };
  }

  /** Apply omp's exact cwd-to-bucket rule without touching the filesystem. */
  bucketName(folder: string): string {
    return sessionBucketName(folder, this.#options);
  }

  /** Return omp's bucket path for a cwd, whether or not it exists yet. */
  bucketPath(folder: string): string {
    return sessionBucketPath(folder, this.sessionsRoot, this.#options);
  }

  /** Low-level bucket inventory; unlike `listFolders`, names are omp buckets. */
  async listBucketFolders(): Promise<readonly SessionFolder[]> {
    let entries: Dirent[];
    try {
      entries = await fs.readdir(this.sessionsRoot, { withFileTypes: true });
    } catch (error) {
      if (isMissing(error)) return [];
      throw appFailure("permission", "Could not read the chat folders", true, error);
    }

    const folders: SessionFolder[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const sessionDir = path.join(this.sessionsRoot, entry.name);
      let files: Dirent[];
      try {
        files = await fs.readdir(sessionDir, { withFileTypes: true });
      } catch (error) {
        if (isMissing(error)) continue;
        throw appFailure("permission", "Could not read one of the chat folders", true, error);
      }
      const sessionCount = files.filter(
        (file) => file.isFile() && file.name.endsWith(".jsonl") && !file.name.includes(".bak"),
      ).length;
      folders.push({ bucket: entry.name, sessionDir, sessionCount });
    }
    folders.sort((left, right) => left.bucket.localeCompare(right.bucket));
    return folders;
  }

  /** List distinct cwd values represented by session headers for the port, without the agents' (they have their own list). */
  async listFolders(args: ListFoldersArgs = {}): Promise<SessionFoldersResult> {
    const roots = args.harnesses === true ? this.#roots : [this.#roots[0]];
    const candidates = (await this.#candidates(undefined, [], { roots })).filter(
      ({ file }) => this.#fence(file) === undefined,
    );
    // Only each file's first lines are read (and remembered), never the whole file.
    const cwds = await inBatches(candidates, (candidate) => this.#cwdOf(candidate));
    const folders = [
      ...new Set(cwds.filter((cwd): cwd is string => cwd !== undefined && cwd.length > 0)),
    ].sort();
    const limit = parseLimit(args.limit);
    const offset = parseCursor(args.cursor);
    const selected =
      limit === undefined ? folders.slice(offset) : folders.slice(offset, offset + limit);
    const nextOffset = offset + selected.length;
    return {
      folders: selected,
      nextCursor: nextOffset < folders.length ? String(nextOffset) : null,
    };
  }

  /**
   * Port-friendly listing. The order is each chat's update time, the time of its newest conversation message, then its
   * base name (see `activity.ts`). Each file's update time and summary are cached (see `summary-cache.ts`): a file is read
   * only when its cached facts are missing, or it changed since they were read. Only the files of the requested page are
   * summarized. A page is the files after the cursor's place in that order, so a file deleted or added before the place
   * does not move the rest of the list; a rename does not move a chat, since it is not a message. A page counts files
   * without a valid header too, and silently skips them. A file modified after its page was read is listed where its new
   * time puts it. A listing doesn't walk nested subagent transcripts (`readSession` and `listSubagents` do) and carries no
   * entries.
   */
  async listSessions(args: ListSessionsArgs = {}): Promise<SessionListResult> {
    const limit = parseLimit(args.limit);
    const after = args.cursor ? decodeListingCursor(args.cursor) : undefined;
    const parseWarnings: ParseWarning[] = [];
    const roots = args.harnesses === true ? this.#roots : [this.#roots[0]];
    const candidates = await this.#candidates(args.folder, parseWarnings, { roots });
    const listed = await this.#withoutContinued(candidates);
    const found =
      after === undefined ? 0 : listed.findIndex((candidate) => newestFirst(candidate, after) > 0);
    const start = found < 0 ? listed.length : found;
    const end = limit === undefined ? listed.length : start + limit;
    const page = listed.slice(start, end);
    const wanted = after === undefined ? args.also : undefined;
    const older =
      wanted === undefined || wanted.size === 0
        ? []
        : listed.slice(end).filter((candidate) => wanted.has(this.#idOf(candidate) ?? ""));
    const outcomes = await inBatches([...page, ...older], (candidate) =>
      this.#listingEntry(candidate),
    );
    const sessions: SessionFile[] = [];
    const also: SessionFile[] = [];
    outcomes.forEach((outcome, at) => {
      parseWarnings.push(...outcome.parseWarnings);
      if (outcome.file) (at < page.length ? sessions : also).push(outcome.file);
    });
    // A folder's listing keeps the file each chat was found at, so opening the chat does not depend on its bucket being a
    // real directory (see `#listedFiles`).
    if (args.folder !== undefined) {
      for (const session of [...sessions, ...also])
        this.#listedFiles.set(session.id, session.sessionFile);
    }
    const last = page.at(-1);
    return {
      sessions,
      also,
      nextCursor: end < listed.length && last !== undefined ? encodeListingCursor(last) : null,
      parseWarnings,
      running:
        after === undefined && args.folder !== undefined
          ? this.#runningWithoutFile(args.folder, candidates, roots)
          : [],
    };
  }

  /**
   * The chats a person can name, of every folder, the latest first, each with its name as the lists show it; the agents'
   * own are left out. From the cached facts (`#summary`): no file is read that a listing read before.
   */
  async names(): Promise<readonly NamedSession[]> {
    const candidates = await this.#withoutContinued(
      (await this.#candidates(undefined, [])).filter(({ file }) => this.#fence(file) === undefined),
    );
    const named = await inBatches(candidates, async (candidate) => {
      const summary = await this.#summary(candidate).catch(() => undefined);
      const header = summary?.header;
      if (summary === undefined || header === undefined) return undefined;
      const name =
        header.title === undefined
          ? this.#firstPromptOf(header.id, summary)
          : sessionDisplayTitle(header.title);
      return name === null || name === ""
        ? undefined
        : {
            id: header.id,
            name,
            folder: header.cwd,
            sessionFile: candidate.file,
            updatedAt: candidate.updatedAt,
          };
    });
    return named.filter((chat) => chat !== undefined);
  }

  /**
   * The candidates without each chat omp moved to another file and that took no turn after the move: the copy that
   * continues it holds it whole and is listed in its place, and opening the chat opens that copy (`continuation.ts`).
   * A chat that went on after its move is kept, as omp keeps it: both copies hold turns the other lacks. So is a chat
   * this server runs: another omp moved its own copy aside, and this one goes on (omp's lease keeps the file with it).
   */
  async #withoutContinued(candidates: readonly SessionCandidate[]): Promise<SessionCandidate[]> {
    const links = await inBatches(candidates, (candidate) => this.#linkOf(candidate));
    const movedAt = new Map<string, number>();
    candidates.forEach((candidate, index) => {
      const link = links[index];
      if (link === undefined) return;
      const key = `${path.dirname(candidate.file)}\0${link.continues}`;
      movedAt.set(key, Math.max(movedAt.get(key) ?? Number.NEGATIVE_INFINITY, link.movedAtMs));
    });
    if (movedAt.size === 0) return [...candidates];
    return candidates.filter((candidate) => {
      const id = generatedFileName(candidate.file)?.id;
      const moved =
        id === undefined ? undefined : movedAt.get(`${path.dirname(candidate.file)}\0${id}`);
      return (
        moved === undefined ||
        !heldByCopy(candidate.activityMs, moved) ||
        serverOwnsSession(this.#options, id ?? "", candidate.file)
      );
    });
  }

  /** A chat's id without reading its file: from the name omp gives it, else from what was read of it before. */
  #idOf(candidate: SessionCandidate): string | undefined {
    return (
      generatedFileName(candidate.file)?.id ?? this.#cache.get(candidate.real)?.summary?.header?.id
    );
  }

  /**
   * The file's continuation link, from the cache while the file keeps its inode (a header never changes in place). One
   * read now is kept only beside facts of this same state of the file: a file changed since its cached facts keeps them,
   * which the listing serves while it reads the file again (`#summary`), and a later listing keeps the link.
   */
  async #linkOf(candidate: SessionCandidate): Promise<ContinuationLink | undefined> {
    const identity = identityOf(candidate);
    const cached = this.#cache.get(candidate.real);
    if (cached?.continues !== undefined && sameInode(cached.identity, identity)) {
      return cached.continues ?? undefined;
    }
    const link = await continuationLink(candidate.file);
    if (cached === undefined || sameIdentity(cached.identity, identity)) {
      this.#remember(candidate.real, identity, { continues: link ?? null });
    }
    return link;
  }

  /**
   * The newest copy of a chat omp moved to another file (`continuation.ts`), from the links the listing kept: what a
   * chat's file continues never changes. Read from the files, each opening of a chat that was not running went through
   * the heads of every later one, 500 of them one after another: 0.15 s on a quiet server, over 2 s on a busy one.
   */
  async newestCopy(file: string, sessionId: string): Promise<SessionCopy | undefined> {
    await this.#cache.ready();
    const folder = await fs.realpath(path.dirname(file)).catch(() => path.dirname(file));
    return newestCopy(file, sessionId, async (later) => {
      const kept = this.#cache.get(path.join(folder, path.basename(later)))?.continues;
      return kept === undefined ? continuationLink(later) : (kept ?? undefined);
    });
  }

  /**
   * Hears what the background work reports: a chat read again after its cached facts were stale, or a read or write that
   * failed. Returns the function that stops the listening.
   */
  onBackground(listener: (event: SessionBackgroundEvent) => void): () => void {
    this.#backgroundListeners.add(listener);
    return () => {
      this.#backgroundListeners.delete(listener);
    };
  }

  /** Writes the summary cache now. It writes itself as it changes, at most once per five seconds. */
  flushSummaries(): Promise<void> {
    return this.#cache.flush();
  }

  /**
   * Ends the store for shutdown. A refresh under way is cancelled: `close` waits for its read to finish, and the refresh then
   * changes nothing and reports nothing. The summary cache is written once and refuses every later change, so nothing is
   * written to the app data folder after this resolves. A listing after this still reads the chats and caches nothing.
   */
  async close(): Promise<void> {
    this.#closed = true;
    for (const job of this.#refreshes.values()) job.cancelled = true;
    await Promise.allSettled([...this.#refreshing]);
    await this.#cache.close();
    await this.#subagentScans.close();
  }

  /** Until nothing is read in the background any more (tests). */
  async refreshed(): Promise<void> {
    await Promise.allSettled([...this.#refreshing]);
  }

  /**
   * The chats of the listed roots' harnesses that this server runs a turn for in the folder and that have no session file
   * yet. omp names a file after its session id, so a chat has a file when some file's name holds its id.
   */
  #runningWithoutFile(
    folder: string,
    candidates: readonly SessionCandidate[],
    roots: readonly ChatRoot[],
  ): RunningChat[] {
    return (this.#options.runningIn?.(folder) ?? []).filter(
      ({ id, harness }) =>
        roots.some((root) => root.harness === harness) &&
        !candidates.some((candidate) => path.basename(candidate.file).includes(id)),
    );
  }

  /** Whether a chat's file is named after this id: a look at the names alone. */
  async named(sessionId: string): Promise<boolean> {
    return (await this.#namedAfter(sessionId, false)).length > 0;
  }

  /**
   * The session with this id, or undefined. omp names a file after its session id, so the files
   * whose names contain the id are looked at first, and only they; if none is the one, every file's first lines
   * are compared. Nothing is summarized except the match (opening a chat used to list, and read,
   * every session on the machine).
   */
  async findSession(sessionId: string): Promise<SessionFile | undefined> {
    for (const candidate of await this.#namedAfter(sessionId, true)) {
      const outcome = await this.#listingEntry(candidate);
      if (outcome.file?.id === sessionId) return outcome.file;
    }
    const headers = await inBatches(await this.#candidates(undefined, []), async (candidate) => {
      try {
        return (await readSessionHeader(candidate.file))?.id === sessionId ? candidate : undefined;
      } catch (error) {
        if (fileErrorCode(error) === undefined) throw error;
        return undefined;
      }
    });
    const match = headers.find((candidate) => candidate !== undefined);
    return match === undefined ? undefined : (await this.#listingEntry(match)).file;
  }
  /**
   * Resolves only the cwd and session path from each candidate's bounded header scan. A file that cannot be read for a
   * reason other than being gone (too many open files, no permission) may be the chat's, and a folder that cannot may
   * hold it, so when nothing else matches the answer is a retryable `unavailable`, not "no such chat": the chat is not
   * said to be gone on a doubt.
   */
  async resolveThread(
    sessionId: string,
  ): Promise<{ readonly cwd: string; readonly sessionFile: string } | undefined> {
    let unreadable: unknown;
    const readHeader = async (
      candidate: SessionCandidate,
    ): Promise<{ readonly cwd: string; readonly sessionFile: string } | undefined> => {
      try {
        const read = await readSessionHeader(candidate.file);
        const header = read === undefined ? undefined : this.#believed(candidate.file, read);
        return header?.id === sessionId
          ? { cwd: header.cwd, sessionFile: candidate.file }
          : undefined;
      } catch (error) {
        if (fileErrorCode(error) === undefined) throw error;
        if (!isMissing(error)) unreadable ??= error;
        return undefined;
      }
    };
    for (const candidate of await this.#namedAfter(sessionId, false)) {
      const match = await readHeader(candidate);
      if (match !== undefined) return match;
    }
    const notListed: ParseWarning[] = [];
    const candidates = await this.#candidates(undefined, notListed, { withActivity: false });
    const headers = await inBatches(candidates, readHeader);
    const found = headers.find((candidate) => candidate !== undefined);
    if (found === undefined && (unreadable !== undefined || notListed.length > 0)) {
      throw appFailure(
        "unavailable",
        "Could not read all chat files, so the app does not know whether this chat exists. Try again soon.",
        true,
        unreadable,
      );
    }
    return found;
  }

  /**
   * The newest entries of one branch, from a session file this store lists. Any other path, including
   * one outside the sessions folders, is refused before the file is read.
   */
  async readEntryWindow(args: SessionEntryWindowArgs): Promise<SessionEntryWindow> {
    const sessionFile = await this.#listedSessionFile(args.sessionFile);
    const window = await readWindowFromFile(sessionFile, {
      ...(args.leafId === undefined ? {} : { leafId: args.leafId }),
      ...(args.before === undefined ? {} : { before: args.before }),
      ...(args.byteBudget === undefined ? {} : { byteBudget: args.byteBudget }),
      ...(args.outputBytes === undefined ? {} : { outputBytes: args.outputBytes }),
      ...(args.thinkingBytes === undefined ? {} : { thinkingBytes: args.thinkingBytes }),
      ...(args.detailsCut === true ? { detailsCut: true } : {}),
      ...(args.light === true ? { light: true } : {}),
      ...(args.countOlder === true ? { countOlder: true } : {}),
      ...(args.prepareOlder === true ? { prepareOlder: true } : {}),
      ...(args.since === undefined ? {} : { since: args.since }),
      blobsDir: this.#blobsOf(sessionFile),
    }).catch((error: unknown) => {
      // Deleted between the look at it and the read: a chat that is gone, not a fault of the server.
      if (isMissing(error)) throw appFailure("not_found", "The chat's file does not exist", false);
      throw error;
    });
    return { sessionFile: args.sessionFile, ...window };
  }

  /** One entry as omp wrote it, its saved pictures loaded, from a session file this store lists or a subagent's. */
  async readEntryOutput(args: SessionEntryOutputArgs): Promise<SessionEntryOutputResult> {
    const sessionFile = await this.#listedSessionFile(args.sessionFile).catch((failure: unknown) =>
      subagentTranscriptPath(this.#rootOf(args.sessionFile).root, args.sessionFile).catch(() => {
        throw failure;
      }),
    );
    const blobsDir = this.#blobsOf(sessionFile);
    return {
      entry:
        "entryId" in args
          ? await readOutputFromFile(sessionFile, args.entryId, blobsDir)
          : await readResultOutput(sessionFile, args.toolCallId, blobsDir),
    };
  }

  /**
   * Where a chat's pictures are kept: beside its root, as omp has its blob store beside its sessions
   * (`<agent>/{sessions,blobs}`). An agent's omp has a folder of its own for them.
   */
  #blobsOf(sessionFile: string): string {
    return (
      this.#fence(sessionFile)?.blobsDir ??
      path.join(path.dirname(this.#rootOf(sessionFile).root), "blobs")
    );
  }

  /**
   * Deletes one chat: its session file and the artifacts directory beside it. Only a file that the listing of `folder`
   * returns can be deleted. The path is resolved; it must lie inside the sessions root and be a regular file, not a
   * symlink, that reads as a session. A delete from `caller` is refused first, with nothing changed, when the caller holds
   * the chat and its turn runs, or when another connection holds it (`#checkOwnViews`). Otherwise this server stops its own
   * omp for the chat when nobody else watches it and no turn runs (`stopUnwatched`); the caller's own views stay counted
   * while that stop runs, so a refusal before omp exits leaves them as they were. The chat is then read again: a chat that
   * is still watched, one a viewer opened during the stop, or one whose turn runs, is refused, because omp would write it
   * back. The server's own chats are checked once more with no await before the removal. The artifacts directory is checked
   * the same way before anything is removed. Once the chat's file is gone the delete succeeds: artifacts that cannot be
   * removed stay, and are reported as `artifactsKept`. omp's exit takes the caller's views with it, so a refusal after omp
   * has exited gives them back to the chat's running omp when another tab's omp serves the chat (`#restoreViews`): the tab
   * keeps the chat it asked to delete, counted once.
   */
  async deleteSession(
    args: { readonly folder: string; readonly sessionFile: string },
    caller?: { readonly connectionId: string },
  ): Promise<SessionDeletion> {
    const { sessionFile, real } = await this.#deletableSessionFile(args.folder, args.sessionFile);
    const artifacts = await this.#artifactsDirectory(sessionFile);
    let first = await this.#readSessionFile(sessionFile);
    if (!first.file) throw notListed();
    // A chat that was given a name just before goes once it has it: the name's own view read as another page's.
    const naming = this.#options.views?.naming?.(first.file.id);
    if (naming !== undefined) {
      await naming;
      first = await this.#readSessionFile(sessionFile);
      if (!first.file) throw notListed();
    }
    const ownViews = this.#checkOwnViews(first.file, caller);
    // The id comes from the file, so the stop follows the first read. Stopping waits for a stop already under way, so the
    // chat is not read while omp is still exiting.
    await this.#options.stopUnwatched?.(first.file.id, ownViews);
    const outcome = await this.#readSessionFile(sessionFile);
    if (!outcome.file) throw notListed();
    const { file } = outcome;
    try {
      this.#refuseWhileHeld(file, sessionFile, caller);
    } catch (error) {
      // The stop took the asking connection's views with omp: when another tab's omp serves the chat now, they come back.
      this.#restoreViews(file, sessionFile, caller, ownViews);
      throw error;
    }
    // Nothing is awaited since that check: an open that looked the chat up before finds it gone from here on (`isGone`).
    this.#removing.add(sessionFile);
    try {
      await fs.rm(sessionFile);
    } catch (error) {
      if (isMissing(error)) throw notListed();
      throw appFailure("permission", "Could not delete the chat's file", true, error);
    } finally {
      this.#removing.delete(sessionFile);
    }
    this.#forget(real);
    this.#options.deleted?.(file.id);
    let artifactsKept: string | undefined;
    if (artifacts !== undefined) {
      try {
        await fs.rm(artifacts, { recursive: true, force: true });
      } catch {
        artifactsKept = artifacts;
      }
    }
    return { id: file.id, sessionFile, ...(artifactsKept === undefined ? {} : { artifactsKept }) };
  }

  /**
   * Whether a chat's file is gone, or going at this moment: asked as omp is about to start on it, some time after the chat
   * was looked up. A file that cannot be looked at may well be there.
   */
  isGone(sessionFile: string): boolean {
    if (this.#removing.has(sessionFile)) return true;
    try {
      return statSync(sessionFile, { throwIfNoEntry: false }) === undefined;
    } catch {
      return false;
    }
  }

  /**
   * The checks a `/session delete` omp runs itself gets before omp runs: the registry is not already stopping the chat,
   * the chat's turn does not run, and no other view holds it. omp writes a chat back once its file is gone, so it must not
   * be deleted while another view could still write it. The sidebar's own delete makes the same refusals (`deleteSession`).
   * A refusal comes back with its reason, so the person reads it in the header. The file is undefined when the chat has
   * none on disk: omp's own reply says so.
   */
  async checkOmpDelete(
    sessionId: string,
    caller: { readonly connectionId: string },
  ): Promise<
    | { readonly outcome: "refused"; readonly reason: SessionDeleteRefusal }
    | { readonly outcome: "clear"; readonly file: SessionFile | undefined }
  > {
    const file = await this.findSession(sessionId);
    if (file === undefined) return { outcome: "clear", file: undefined };
    if (this.#options.serverStopping?.(file.id) === true) {
      return { outcome: "refused", reason: "finishing" };
    }
    if (file.turn === "running") return { outcome: "refused", reason: "running" };
    const views = this.#options.views;
    if (
      views !== undefined &&
      views.watcherCount(file.id) > views.viewsOf(file.id, caller.connectionId)
    ) {
      // The split `heldFailure` makes: a chat only omp is still finishing asks the person to try again.
      const finishing = this.#options.serverWatches?.(file.id) === false;
      return { outcome: "refused", reason: finishing ? "finishing" : "open-elsewhere" };
    }
    return { outcome: "clear", file };
  }

  /**
   * Finishes a `/session delete` that omp ran on a chat and that deleted its file. omp writes the chat back when its omp
   * stops, so the chat's omp is stopped when nothing else watches it (the step the sidebar's delete takes before it removes
   * a file), with the caller's own views counted as its own: omp's exit takes them with the chat, and a stop that fails
   * leaves them as they were. A stop that fails throws, and the error reaches the person. Once omp has stopped, the check
   * deleteSession makes runs again: a view that came in while omp stopped, or an omp another tab started, still holds the
   * chat, and omp would write it back. The file is then left as it is and the refusal is returned, not thrown. Otherwise
   * the file omp wrote back is removed. A refusal also gives the caller's views back to the omp that serves the chat now,
   * as `deleteSession` does.
   */
  async finishOmpDelete(
    file: SessionFile,
    caller: { readonly connectionId: string },
  ): Promise<
    | { readonly outcome: "removed" }
    | { readonly outcome: "refused"; readonly reason: SessionDeleteRefusal }
  > {
    // The caller's own views stay counted while omp stops: omp's exit takes them with the chat, and a stop that fails keeps them.
    const own = this.#options.views?.viewsOf(file.id, caller.connectionId) ?? 0;
    await this.#options.stopUnwatched?.(file.id, own);
    const serverProcess = serverOwnsSession(this.#options, file.id, file.sessionFile);
    // Another view counts only where the views are known: a store without them can see no other view to refuse for.
    const others =
      this.#options.views !== undefined &&
      this.#options.views.watcherCount(file.id) > this.#heldViewsOf(file.id, caller);
    if (serverProcess || others) {
      // The stop took the caller's views with omp: a refusal gives them back to the omp that serves the chat now.
      this.#restoreViews(file, file.sessionFile, caller, own);
      // A turn that still runs blocked the stop: the person waits for it, as the sidebar's delete says.
      if (this.#options.turnOf?.(file.id) === "running") {
        return { outcome: "refused", reason: "running" };
      }
      return {
        outcome: "refused",
        reason: serverProcess && !others ? "finishing" : "open-elsewhere",
      };
    }
    this.#removing.add(file.sessionFile);
    let real: string | undefined;
    try {
      real = await this.#realPathOf(file.sessionFile);
      await fs.rm(file.sessionFile, { force: true });
    } catch (error) {
      throw appFailure("permission", "Could not delete the chat's file", true, error);
    } finally {
      this.#removing.delete(file.sessionFile);
    }
    if (real !== undefined) this.#forget(real);
    this.#options.deleted?.(file.id);
    return { outcome: "removed" };
  }

  /**
   * The refusals of a delete from `caller` that change nothing: a turn that runs (for a chat the caller holds), and another
   * connection's view, whether or not the caller holds one. Returns the caller's own views, which the stop counts as its
   * own. Nothing is released here: omp's exit takes the views with it.
   */
  #checkOwnViews(file: SessionFile, caller: { readonly connectionId: string } | undefined): number {
    const views = this.#options.views;
    if (views === undefined) return 0;
    const own = caller === undefined ? 0 : views.viewsOf(file.id, caller.connectionId);
    if (own > 0 && file.turn === "running")
      throw appFailure("conflict", SESSION_DELETE_RUNNING_TURN, true);
    // Another view is checked even when the caller holds none: a second tab's delete must not remove a chat that another
    // tab still shows, including while that tab's omp is stopping.
    if (views.watcherCount(file.id) > own) throw heldFailure(this.#options, file.id, true, own);
    return own;
  }

  /** The views the caller holds on the chat now: none once the chat's omp has stopped, since its views went with it. */
  #heldViewsOf(sessionId: string, caller: { readonly connectionId: string } | undefined): number {
    const views = this.#options.views;
    if (caller === undefined || views === undefined) return 0;
    return views.viewsOf(sessionId, caller.connectionId);
  }

  /**
   * The refusals a delete makes after its stop, while the chat still exists: its turn runs, or a view or an omp holds it.
   * Nothing is awaited here, so the check and the removal that follows see the same state: a viewer that came in while the
   * lease was probed is refused.
   */
  #refuseWhileHeld(
    file: SessionFile,
    sessionFile: string,
    caller: { readonly connectionId: string } | undefined,
  ): void {
    if (file.turn === "running") throw appFailure("conflict", SESSION_DELETE_RUNNING_TURN, true);
    const held = this.#heldViewsOf(file.id, caller);
    if (file.liveness.serverProcess || file.liveness.lease === "held") {
      throw heldFailure(this.#options, file.id, file.liveness.serverProcess, held);
    }
    if (serverOwnsSession(this.#options, file.id, sessionFile)) {
      throw heldFailure(this.#options, file.id, true, held);
    }
  }

  /**
   * Gives the asking connection its views back when a refused delete leaves another tab's omp serving the chat: the stop
   * took them with omp, and the tab still shows the chat. The views join that running omp (`views.restoreViews`), so a
   * chat no omp of this server serves keeps the refusal as it was, and no omp is started.
   */
  #restoreViews(
    file: SessionFile,
    sessionFile: string,
    caller: { readonly connectionId: string } | undefined,
    ownViews: number,
  ): void {
    const views = this.#options.views;
    if (views?.restoreViews === undefined || caller === undefined || ownViews === 0) return;
    if (!serverOwnsSession(this.#options, file.id, sessionFile)) return;
    views.restoreViews(file.id, caller.connectionId, ownViews);
  }

  async #listedSessionFile(value: string): Promise<string> {
    const sessionFile = normalizeSessionFile(value);
    if (
      ![...this.#listedFiles.values()].includes(sessionFile) &&
      !(await this.#isListed(sessionFile))
    ) {
      throw appFailure("not_found", "This chat is not in the list", false);
    }
    return sessionFile;
  }

  /**
   * Whether the listing of all folders shows this file, by the file alone. A look at every session file there is (584 on
   * 2026-12-24) took five times as long as the window that was asked for, and an app's start reads many.
   */
  async #isListed(sessionFile: string): Promise<boolean> {
    const sessionDir = path.dirname(sessionFile);
    if (path.dirname(sessionDir) !== this.#rootOf(sessionFile).root) return false;
    if (!isSessionName(path.basename(sessionFile)) || this.#fence(sessionFile) === null)
      return false;
    try {
      const [dir, file] = await Promise.all([fs.lstat(sessionDir), fs.lstat(sessionFile)]);
      return dir.isDirectory() && file.isFile();
    } catch {
      return false;
    }
  }

  /**
   * The file to delete: resolved, inside a root of chats, a regular file (not a symlink), and listed for `folder`.
   * Its real path must stay inside that real root, so a symlinked folder cannot lead out of it.
   */
  async #deletableSessionFile(
    folder: string,
    value: string,
  ): Promise<{ readonly sessionFile: string; readonly real: string }> {
    const sessionFile = normalizeSessionFile(value);
    const { root } = this.#rootOf(sessionFile);
    if (!isInside(root, sessionFile)) throw notListed();
    const listed = await this.#candidates(folder, []);
    if (!listed.some((candidate) => candidate.file === sessionFile)) throw notListed();
    let stat: Stats;
    let real: string;
    let realRoot: string;
    try {
      stat = await fs.lstat(sessionFile);
      real = await fs.realpath(sessionFile);
      realRoot = await fs.realpath(root);
    } catch (error) {
      if (isMissing(error)) throw notListed();
      throw appFailure("permission", "Could not read the chat's file", true, error);
    }
    if (!stat.isFile() || !isInside(realRoot, real)) throw notListed();
    return { sessionFile, real };
  }

  /**
   * The artifacts directory omp keeps beside a chat: its file name without `.jsonl`. It must be a real directory inside
   * the chat's root (not a symlink, not a file) before anything is removed. Undefined when the chat has none.
   */
  async #artifactsDirectory(sessionFile: string): Promise<string | undefined> {
    const artifacts = path.resolve(sessionFile.slice(0, -".jsonl".length));
    if (path.dirname(artifacts) !== path.dirname(sessionFile)) throw notListed();
    let stat: Stats;
    let real: string;
    let realRoot: string;
    try {
      stat = await fs.lstat(artifacts);
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw appFailure("permission", "Could not read the chat's saved output", true, error);
    }
    if (!stat.isDirectory()) throw notListed();
    try {
      real = await fs.realpath(artifacts);
      realRoot = await fs.realpath(this.#rootOf(artifacts).root);
    } catch (error) {
      throw appFailure("permission", "Could not read the chat's saved output", true, error);
    }
    if (!isInside(realRoot, real)) throw notListed();
    return artifacts;
  }

  /** Read one session file and its nested transcript tree. */
  async readSession(args: ReadSessionArgs | string): Promise<SessionFile> {
    const sessionFile = normalizeSessionFile(typeof args === "string" ? args : args.sessionFile);
    const outcome = await this.#readSessionFile(sessionFile);
    if (outcome.file) return outcome.file;
    if (outcome.missing) throw appFailure("not_found", "The chat's file does not exist", false);
    if (outcome.parseWarnings.some((warning) => warning.code === "read_error")) {
      throw appFailure("permission", "Could not read the chat's file", true);
    }
    throw appFailure("invalid_args", "Session file has no valid session header", false);
  }

  /**
   * One chat's row, as `listSessions` lists it, from the same cached facts. A chat that did not change reads no chat bytes;
   * a chat that only grew folds the lines appended to it (`#summary`).
   */
  async readSessionRow(args: ReadSessionArgs | string): Promise<SessionFile> {
    const sessionFile = normalizeSessionFile(typeof args === "string" ? args : args.sessionFile);
    let stat: Stats;
    try {
      stat = await fs.stat(sessionFile);
    } catch (error) {
      if (isMissing(error)) throw appFailure("not_found", "The chat's file does not exist", false);
      throw appFailure("permission", "Could not read the chat's file", true, error);
    }
    if (!stat.isFile()) throw appFailure("not_found", "The chat's file does not exist", false);
    const real = await this.#realPathOf(sessionFile);
    if (real === undefined) throw appFailure("not_found", "The chat's file does not exist", false);
    const outcome = await this.#listingEntry(await this.#candidateOf(sessionFile, real, stat));
    if (outcome.file) return outcome.file;
    if (outcome.missing) throw appFailure("not_found", "The chat's file does not exist", false);
    if (outcome.parseWarnings.some((warning) => warning.code === "read_error")) {
      throw appFailure("permission", "Could not read the chat's file", true);
    }
    throw appFailure("invalid_args", "Session file has no valid session header", false);
  }

  /** Alias used by direct store callers. */
  async getSession(args: ReadSessionArgs | string): Promise<SessionFile> {
    return this.readSession(args);
  }

  /** Read only nested subagent transcripts beside one parent session. */
  async listSubagents(args: ListSubagentsArgs | string): Promise<SubagentListResult> {
    const sessionFile = normalizeSessionFile(typeof args === "string" ? args : args.sessionFile);
    try {
      await fs.stat(sessionFile);
    } catch (error) {
      if (isMissing(error)) throw appFailure("not_found", "The chat's file does not exist", false);
      throw appFailure("permission", "Could not read the chat's file", true, error);
    }
    if (typeof args !== "string" && args.newest !== undefined) {
      const { subagents, total } = await newestSubagentTranscripts(
        sessionFile,
        args.newest,
        this.#workerLease(),
        this.#subagentScans,
      );
      return { sessionFile, transcripts: subagents, total };
    }
    const collection = await collectSubagentTranscripts(
      sessionFile,
      this.#workerLease(),
      this.#subagentScans,
    );
    return { sessionFile, transcripts: collection.subagents };
  }

  /**
   * One page of a worker transcript the chat's listing names: forward from a byte cursor, or backward with `maxBytes`
   * (before `before`, or before the end of its last complete line). Read only.
   */
  async readSubagent(
    args: { readonly sessionFile: string; readonly light?: boolean } & (
      | { readonly fromByte?: number }
      | { readonly before?: number; readonly maxBytes: number }
    ),
  ): Promise<SubagentPage> {
    const { root } = this.#rootOf(args.sessionFile);
    const file = await subagentTranscriptPath(root, args.sessionFile);
    const page = await ("maxBytes" in args
      ? readSubagentBefore(file, args.before, args.maxBytes)
      : readSubagentPage(file, args.fromByte ?? 0));
    if (args.light !== true) return page;
    const drawn = page.entries.filter((entry) => !undrawnEntry(entry));
    return { ...page, entries: drawn.map((entry) => lightEntry(leaveOutUnread(entry))) };
  }

  /** Lower-level helper useful to tests and adapters that need parse diagnostics. */
  async readSessionWithWarnings(args: ReadSessionArgs | string): Promise<SessionReadOutcome> {
    const sessionFile = normalizeSessionFile(typeof args === "string" ? args : args.sessionFile);
    return this.#readSessionFile(sessionFile);
  }

  async #sessionDirectories(
    folder: string | undefined,
    parseWarnings: ParseWarning[],
    roots: readonly ChatRoot[],
  ): Promise<readonly string[]> {
    if (folder !== undefined)
      return roots.map(({ root }) => sessionBucketPath(folder, root, this.#options));
    const directories: string[] = [];
    for (const { root } of roots) {
      try {
        for (const entry of await fs.readdir(root, { withFileTypes: true }))
          if (entry.isDirectory()) directories.push(path.join(root, entry.name));
      } catch (error) {
        if (!isMissing(error)) parseWarnings.push(warningForReadFailure(root, error));
      }
    }
    return directories;
  }

  /** The session files of a listing, by name alone. */
  async #files(
    folder: string | undefined,
    warnings: ParseWarning[],
    roots: readonly ChatRoot[] = this.#roots,
  ): Promise<FoundFile[]> {
    const names: FoundFile[] = [];
    for (const sessionDir of await this.#sessionDirectories(folder, warnings, roots)) {
      let entries: Dirent[];
      let realDir: string;
      try {
        entries = await fs.readdir(sessionDir, { withFileTypes: true });
        realDir = await fs.realpath(sessionDir);
      } catch (error) {
        if (isMissing(error)) continue;
        warnings.push(warningForReadFailure(sessionDir, error));
        continue;
      }
      for (const entry of entries) {
        const file = path.join(sessionDir, entry.name);
        if (entry.isFile() && isSessionName(entry.name) && this.#fence(file) !== null)
          names.push({ file, real: path.join(realDir, entry.name) });
      }
    }
    return names;
  }

  /**
   * Every session file a listing may show: found by its name and size, and ordered by its update time (see `#updatedAt`),
   * then by base name and tag. The chats of every harness, unless only some `roots` are asked for.
   */
  async #candidates(
    folder: string | undefined,
    warnings: ParseWarning[],
    only: { readonly withActivity?: boolean; readonly roots?: readonly ChatRoot[] } = {},
  ): Promise<SessionCandidate[]> {
    const files = await this.#files(folder, warnings, only.roots);
    return this.#candidatesOf(files, warnings, only.withActivity ?? true);
  }

  async #candidatesOf(
    files: readonly FoundFile[],
    warnings: ParseWarning[],
    withActivity: boolean,
  ): Promise<SessionCandidate[]> {
    await this.#cache.ready();
    const found = await inBatches(
      files,
      async ({ file, real }): Promise<SessionCandidate | undefined> => {
        try {
          return await this.#candidateOf(file, real, await fs.stat(file), withActivity);
        } catch (error) {
          // A file that vanished between listing and stat is simply not listed.
          if (!isMissing(error)) warnings.push(warningForReadFailure(file, error));
          return undefined;
        }
      },
    );
    const candidates = found.filter(
      (candidate): candidate is SessionCandidate => candidate !== undefined,
    );
    // Newest first, then by base name and tag: the order every listing cursor is a place in.
    candidates.sort(newestFirst);
    return candidates;
  }

  /**
   * The global candidates named after this id, with the file a folder listing found for it put first when they lack it.
   * The global scan skips a bucket that is a symlink, as omp's all-folders scans do, so a chat that only its folder
   * shows is opened from the file that listing found. The entry is dropped when that file is gone. Only these files are
   * looked at, and look-ups begun together share the names: a list of threads looks up each chat that has one, and with
   * every session file looked at for each, 63 chats took up to a second of the server's one thread, each minute.
   */
  async #namedAfter(sessionId: string, withActivity: boolean): Promise<SessionCandidate[]> {
    this.#filesRead ??= this.#files(undefined, []).finally(() => {
      this.#filesRead = undefined;
    });
    const files = (await this.#filesRead).filter(({ file }) =>
      path.basename(file).includes(sessionId),
    );
    const candidates = await this.#candidatesOf(files, [], withActivity);
    const listed = this.#listedFiles.get(sessionId);
    if (listed === undefined || candidates.some((candidate) => candidate.file === listed)) {
      return candidates;
    }
    let candidate: SessionCandidate;
    try {
      const real = await fs.realpath(listed);
      candidate = await this.#candidateOf(listed, real, await fs.stat(listed), withActivity);
    } catch {
      // A file that is gone, or cannot be read, is not offered, and its record goes with it.
      this.#listedFiles.delete(sessionId);
      return candidates;
    }
    return [candidate, ...candidates];
  }

  /** A listing's view of a stat-ed file. Its update time is read unless the caller does not need it. */
  async #candidateOf(
    file: string,
    real: string,
    stat: Stats,
    withActivity = true,
  ): Promise<SessionCandidate> {
    const updatedAt = withActivity
      ? await this.#updatedAt(file, real, stat)
      : new Date(stat.mtimeMs).toISOString();
    const activityMs = Date.parse(updatedAt);
    return {
      file,
      real,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      dev: stat.dev,
      ino: stat.ino,
      updatedAt,
      activityMs: Number.isNaN(activityMs) ? stat.mtimeMs : activityMs,
      name: path.basename(file),
      tag: placeTag(file),
    };
  }

  /**
   * When the chat last had a conversation message (`activity.ts`). The cached time serves while the file is as it was when
   * the time was read. A file changed since a time loaded from the cache file is listed at that time and refreshed in the
   * background (`#refresh`), but for one that grew: its end is read now, as after any other change.
   */
  async #updatedAt(file: string, real: string, stat: Stats): Promise<string> {
    const identity = identityOf(stat);
    const cached = this.#cache.get(real);
    if (cached?.updatedAt !== undefined) {
      if (sameIdentity(cached.identity, identity)) {
        this.#cache.verify(real);
        return cached.updatedAt;
      }
      if (this.#cache.isUnverified(real)) {
        this.#refresh(file, real);
        // Something may have been said in one that grew: at its time from before it stood further down in the list, and
        // went up a moment later. Its end says it, by when the file was written it does not: a new name is written there
        // too, and moves no chat.
        if (stat.size <= cached.identity.size) return cached.updatedAt;
        return (await this.#readUpdatedAt(file, stat, this.#budget)) ?? cached.updatedAt;
      }
    }
    const updatedAt = await this.#readUpdatedAt(file, stat, this.#budget);
    if (updatedAt === undefined) return new Date(stat.mtimeMs).toISOString();
    this.#remember(real, identity, { updatedAt });
    return updatedAt;
  }

  /**
   * The time read from the file's end and head, or undefined when the file cannot be read. The listing's own read of the file
   * reports that failure, so it is not reported here.
   */
  async #readUpdatedAt(file: string, stat: Stats, budget: ReadBudget): Promise<string | undefined> {
    try {
      return await budget.run(
        Math.min(stat.size, TAIL_CAP_BYTES),
        async () =>
          (await lastMessageTimestamp(file)) ??
          (await headerTimestamp(file)) ??
          new Date(stat.mtimeMs).toISOString(),
      );
    } catch {
      return undefined;
    }
  }

  /**
   * Stores what was read from a file in `identity`. Facts read from the same state of the file are kept with them; facts that
   * were read from another state describe a file that has since changed, so they are dropped. The resume state is kept while
   * the file keeps its inode: its own checks decide whether it still fits the bytes. A summary read passes `null` when it
   * could not check its state against the file.
   */
  #remember(
    real: string,
    identity: FileIdentity,
    read: {
      readonly updatedAt?: string;
      readonly summary?: StoredSummary;
      readonly resume?: ResumeState | null;
      readonly continues?: ContinuationLink | null;
    },
  ): void {
    const cached = this.#cache.get(real);
    const kept = sameIdentity(cached?.identity, identity) ? cached : undefined;
    if (read.summary !== undefined) this.#earlierSummaries.delete(real);
    else if (kept === undefined && cached?.summary !== undefined) {
      this.#earlierSummaries.set(real, cached.summary);
    }
    const updatedAt = read.updatedAt ?? kept?.updatedAt;
    const summary = read.summary ?? kept?.summary;
    const resume =
      read.resume === null
        ? undefined
        : (read.resume ?? (sameInode(cached?.identity, identity) ? cached?.resume : undefined));
    // A header never changes while the file keeps its inode: what it continues is kept while the file grows.
    const continues =
      read.continues !== undefined
        ? read.continues
        : sameInode(cached?.identity, identity)
          ? cached?.continues
          : undefined;
    this.#cache.put({
      realpath: real,
      identity,
      ...(updatedAt === undefined ? {} : { updatedAt }),
      ...(summary === undefined ? {} : { summary }),
      ...(resume === undefined ? {} : { resume }),
      ...(continues === undefined ? {} : { continues }),
    });
  }

  /**
   * A listed file's summary: its cached one while the file is as it was when the summary was read. A file changed since a
   * summary loaded from the cache file is served as cached and refreshed in the background, and so is a large file whose
   * earlier bytes changed (`#largeChanged`). Any other change is read now, from the state the last read kept for the file:
   * a file that only grew folds the lines appended to it. Callers asking for the same file and identity at once share one
   * read.
   */
  async #summary(candidate: SessionCandidate): Promise<SessionSummary> {
    const identity = identityOf(candidate);
    const cached = this.#cache.get(candidate.real);
    if (cached?.summary !== undefined) {
      if (sameIdentity(cached.identity, identity)) {
        this.#cache.verify(candidate.real);
        return summaryOf(cached.summary, candidate.file);
      }
      if (this.#cache.isUnverified(candidate.real)) {
        this.#refresh(candidate.file, candidate.real);
        return this.#asNamedNow(candidate.file, cached.summary);
      }
    }
    const earlier = cached?.summary ?? this.#earlierSummaries.get(candidate.real);
    if (earlier !== undefined && candidate.size > LISTING_READ_LIMITS.largeBytes) {
      return this.#largeChanged(candidate, identity, cached, earlier);
    }
    const running = this.#summaryReads.get(candidate.real);
    if (running !== undefined && sameIdentity(running.identity, identity)) {
      return summaryOf(await running.stored, candidate.file);
    }
    const stored = this.#readSummary(candidate, identity, cached);
    this.#summaryReads.set(candidate.real, { identity, stored });
    try {
      return summaryOf(await stored, candidate.file);
    } finally {
      if (this.#summaryReads.get(candidate.real)?.stored === stored) {
        this.#summaryReads.delete(candidate.real);
      }
    }
  }

  /** Reads a file's summary now, through the listing's budget, and keeps it. */
  async #readSummary(
    candidate: SessionCandidate,
    identity: FileIdentity,
    cached: SummaryCacheEntry | undefined,
  ): Promise<StoredSummary> {
    let read: SummaryRead;
    try {
      read = await this.#budget.run(candidate.size, () =>
        this.#summarize(candidate.file, candidate.size, priorOf(cached, identity)),
      );
    } catch (error) {
      if (isMissing(error)) this.#drop(candidate.real);
      throw error;
    }
    const stored = storedSummaryOf(read.summary);
    this.#remember(candidate.real, identity, { summary: stored, resume: read.resume ?? null });
    return stored;
  }

  /**
   * A large chat changed since its summary. The lines appended to it are folded now, a short read charged by those bytes
   * alone. A chat whose earlier bytes changed (omp rewrites the header and the title slot in place) can only be read whole,
   * which takes seconds for a large one, and every list that asked meanwhile used to wait for it, one read after another:
   * it is served as cached and read whole in the background, which reports it refreshed.
   */
  async #largeChanged(
    candidate: SessionCandidate,
    identity: FileIdentity,
    cached: SummaryCacheEntry | undefined,
    summary: StoredSummary,
  ): Promise<SessionSummary> {
    const prior = priorOf(cached, identity);
    if (prior !== undefined) {
      let resumed: SummaryRead | undefined;
      try {
        resumed = await this.#budget.run(Math.max(0, candidate.size - prior.offset), () =>
          resumeSummary(candidate.file, candidate.size, prior),
        );
      } catch (error) {
        if (isMissing(error)) this.#drop(candidate.real);
        throw error;
      }
      if (resumed !== undefined) {
        const stored = storedSummaryOf(resumed.summary);
        this.#remember(candidate.real, identity, {
          summary: stored,
          resume: resumed.resume ?? null,
        });
        return summaryOf(stored, candidate.file);
      }
    }
    this.#refresh(candidate.file, candidate.real);
    return this.#asNamedNow(candidate.file, summary);
  }

  /**
   * What was read of a file before it changed, with the name the chat has now: that stands at the file's start, a short
   * read however long the chat is. A chat just named went back to its old name in every list until it was read whole.
   */
  async #asNamedNow(file: string, earlier: StoredSummary): Promise<SessionSummary> {
    const summary = summaryOf(earlier, file);
    const header = await readSessionHeader(file).catch(() => undefined);
    return header === undefined ? summary : { ...summary, header };
  }

  /**
   * Reads a changed chat again in the background, after a listing served its cached facts. The new facts replace the cached
   * ones, and the chat is reported as refreshed so that clients read it again. A read that fails drops the cached facts, so
   * the next listing reads the file itself and reports the failure. Each file has one refresh at a time.
   */
  #refresh(file: string, real: string): void {
    if (this.#closed || this.#refreshes.has(real)) return;
    const job = { cancelled: false };
    this.#refreshes.set(real, job);
    const running = this.#runRefresh(file, real, job);
    this.#refreshing.add(running);
    void running.finally(() => {
      this.#refreshing.delete(running);
    });
  }

  async #runRefresh(file: string, real: string, job: { cancelled: boolean }): Promise<void> {
    let report: SessionBackgroundEvent | undefined;
    try {
      const stat = await fs.stat(file);
      const identity = identityOf(stat);
      const prior = priorOf(this.#cache.get(real), identity);
      const updatedAt = await this.#readUpdatedAt(file, stat, this.#refreshBudget);
      const read = await this.#refreshBudget.run(stat.size, () =>
        this.#summarize(file, stat.size, prior),
      );
      const summary = storedSummaryOf(read.summary);
      if (!job.cancelled) {
        this.#cache.put({
          realpath: real,
          identity,
          ...(updatedAt === undefined ? {} : { updatedAt }),
          summary,
          ...(read.resume === undefined ? {} : { resume: read.resume }),
        });
        this.#earlierSummaries.delete(real);
        const header = summary.header === null ? undefined : this.#believed(file, summary.header);
        if (header !== undefined)
          report = { kind: "refreshed", sessionFile: file, id: header.id, cwd: header.cwd };
      }
    } catch (error) {
      if (!job.cancelled) {
        this.#drop(real);
        // A chat that is gone was deleted meanwhile: there is nothing to report.
        if (!isMissing(error)) {
          report = {
            kind: "failed",
            sessionFile: file,
            message: error instanceof Error ? error.message : String(error),
          };
        }
      }
    } finally {
      if (this.#refreshes.get(real) === job) this.#refreshes.delete(real);
    }
    if (report !== undefined) this.#emit(report);
  }

  #emit(event: SessionBackgroundEvent): void {
    for (const listener of this.#backgroundListeners) listener(event);
  }

  /** Drops a file's cached facts, and the summary kept from before it changed. */
  #drop(real: string): void {
    this.#cache.delete(real);
    this.#earlierSummaries.delete(real);
  }

  /** Forgets a removed chat's cached facts, and stops a refresh of it that is under way. */
  #forget(real: string): void {
    this.#drop(real);
    const job = this.#refreshes.get(real);
    if (job !== undefined) job.cancelled = true;
  }

  /**
   * The real path a listing keys a file by: its folder's real path and its name (a listed file is never a symlink). Undefined
   * when the folder is gone.
   */
  async #realPathOf(sessionFile: string): Promise<string | undefined> {
    try {
      return path.join(await fs.realpath(path.dirname(sessionFile)), path.basename(sessionFile));
    } catch (error) {
      if (isMissing(error)) return undefined;
      throw error;
    }
  }

  /** The working folder a session was started in, from the start of its file. */
  async #cwdOf(candidate: SessionCandidate): Promise<string | undefined> {
    const fence = this.#fence(candidate.file);
    if (fence) return fence.folder;
    const cached = this.#cwds.get(candidate.file);
    if (cached && cached.size === candidate.size && cached.mtimeMs === candidate.mtimeMs) {
      return cached.cwd;
    }
    let cwd: string | undefined;
    try {
      cwd = (await readSessionHeader(candidate.file))?.cwd;
    } catch (error) {
      // A file that can't be read has no folder to offer; it is not an error for the folder list.
      if (!isMissing(error) && fileErrorCode(error) === undefined) throw error;
      cwd = undefined;
    }
    this.#cwds.delete(candidate.file);
    this.#cwds.set(candidate.file, { size: candidate.size, mtimeMs: candidate.mtimeMs, cwd });
    for (const oldest of this.#cwds.keys()) {
      if (this.#cwds.size <= CWD_CACHE_LIMIT) break;
      this.#cwds.delete(oldest);
    }
    return cwd;
  }

  /** A chat's first message as its file has it, or as this server gave it to a chat whose file has none yet. */
  #firstPromptOf(sessionId: string, summary: SessionSummary): string | null {
    return summary.firstPrompt ?? promptLine(this.#options.firstPromptOf?.(sessionId));
  }

  /** Whose chat a file is, for its row: nothing for omp's. */
  #whose(file: string): Pick<SessionFile, "harness"> {
    const { harness } = this.#rootOf(file);
    return harness === undefined ? {} : { harness };
  }

  /** A listing item built from a summary; `readSession` is the whole-file read. */
  async #listingEntry(
    candidate: SessionCandidate,
    leaseProbe = this.#options.leaseProbe,
  ): Promise<SessionReadOutcome> {
    let summary: SessionSummary;
    try {
      summary = await this.#summary(candidate);
    } catch (error) {
      if (isMissing(error)) return { parseWarnings: [], missing: true };
      return { parseWarnings: [warningForReadFailure(candidate.file, error)], missing: false };
    }
    const header = summary.header && this.#believed(candidate.file, summary.header);
    if (!header) return { parseWarnings: summary.parseWarnings, missing: false };
    const mtimeIso = new Date(candidate.mtimeMs).toISOString();
    const serverProcess = serverOwnsSession(this.#options, header.id, candidate.file);
    const lease = serverProcess
      ? ({ lease: "held" } satisfies { lease: SessionLeaseState })
      : await detectSessionLiveness(header.id, candidate.file, leaseProbe);
    const file: SessionFile = {
      id: header.id,
      sessionFile: candidate.file,
      ...this.#whose(candidate.file),
      version: header.version ?? 1,
      title: header.title,
      cwd: header.cwd,
      createdAt: header.timestamp ?? mtimeIso,
      updatedAt: candidate.updatedAt,
      parentSession: header.parentSession,
      messageCount: summary.messageCount,
      assistantTurns: summary.assistantTurns,
      firstPrompt: this.#firstPromptOf(header.id, summary),
      sizeBytes: candidate.size,
      status: summary.status,
      liveness: { lease: lease.lease, serverProcess },
      ...turnFields(this.#options, header.id),
      subagents: [],
      parseWarnings: summary.parseWarnings,
    };
    return { file, parseWarnings: file.parseWarnings, missing: false };
  }

  async #readSessionFile(sessionFile: string): Promise<SessionReadOutcome> {
    let fileStat: Stats;
    try {
      fileStat = await fs.stat(sessionFile);
    } catch (error) {
      if (isMissing(error)) return { parseWarnings: [], missing: true };
      return { parseWarnings: [warningForReadFailure(sessionFile, error)], missing: false };
    }
    let summary: SessionSummary;
    try {
      summary = await summarizeSessionFile(sessionFile);
    } catch (error) {
      return { parseWarnings: [warningForReadFailure(sessionFile, error)], missing: false };
    }
    const header = summary.header && this.#believed(sessionFile, summary.header);
    if (header === undefined) return { parseWarnings: summary.parseWarnings, missing: false };
    const serverProcess = serverOwnsSession(this.#options, header.id, sessionFile);
    const lease = serverProcess
      ? ({ lease: "held" } satisfies { lease: SessionLeaseState })
      : await detectSessionLiveness(header.id, sessionFile, this.#options.leaseProbe);
    const updatedAt =
      (await this.#readUpdatedAt(sessionFile, fileStat, this.#budget)) ??
      new Date(fileStat.mtimeMs).toISOString();
    const file: SessionFile = {
      id: header.id,
      sessionFile,
      ...this.#whose(sessionFile),
      version: header.version ?? 1,
      title: header.title,
      cwd: header.cwd,
      createdAt: header.timestamp ?? new Date(fileStat.mtimeMs).toISOString(),
      updatedAt,
      parentSession: header.parentSession,
      messageCount: summary.messageCount,
      assistantTurns: summary.assistantTurns,
      firstPrompt: this.#firstPromptOf(header.id, summary),
      sizeBytes: fileStat.size,
      status: summary.status,
      liveness: { lease: lease.lease, serverProcess },
      ...turnFields(this.#options, header.id),
      subagents: [],
      parseWarnings: summary.parseWarnings,
    };
    return { file, parseWarnings: file.parseWarnings, missing: false };
  }
}

/** Construct a default store for callers that only need one read-only scan. */
export function createSessionFileStore(options: SessionFileStoreOptions = {}): SessionFileStore {
  return new SessionFileStore(options);
}

/** Convenience function for one listing call. */
export async function listSessions(
  options: SessionFileStoreOptions & ListSessionsArgs = {},
): Promise<SessionListResult> {
  const { folder, cursor, limit, ...storeOptions } = options;
  return new SessionFileStore(storeOptions).listSessions({ folder, cursor, limit });
}
