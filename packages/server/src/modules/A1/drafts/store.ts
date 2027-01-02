import { promises as fs, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AppFailure,
  type AttachmentRef,
  asSentence,
  type Draft,
  type DraftChanged,
  type DraftClearArgs,
  type DraftClearResult,
  type DraftGetArgs,
  DraftInput,
  type DraftInput as DraftInputValue,
  DraftScope,
  type DraftScope as DraftScopeValue,
  type FailedSend,
  type Revision,
} from "@omp-app/contracts";
import {
  compareAndSwapFile,
  type FileSnapshot,
  type FileWatcher,
  type FileWatchRegistry,
  hashContent,
  readFileSnapshot,
  resolveAppDataDir,
  watchFile,
} from "../fs";

const DRAFT_VERSION = 1;
const MAX_FAILED_SENDS = 20;
/**
 * The longest box text kept, far past anything typed: a draft of 3.16 million characters (a box's text repeated over
 * and over, Dec 20) went to every device at each open and reconnect, 3.1 MB a time over a cross-border link, and held
 * each chat open behind it for a minute or more.
 */
export const MAX_DRAFT_TEXT = 500_000;
const DRAFTS_DIRECTORY = "drafts";
const THREADS_DIRECTORY = "threads";
const FOLDERS_DIRECTORY = "folders";
const WORK_DIRECTORY = "work";

export interface DraftStoreOptions {
  /** App-owned data root; defaults to OMP_APP_DATA_DIR or ~/.omp/app. */
  readonly appDataDir?: string;
  /** Environment used when resolving the default app data root. */
  readonly env?: Record<string, string | undefined>;
  /** Home directory used when resolving the default app data root. */
  readonly homeDir?: string;
  /** Base directory for a relative OMP_APP_DATA_DIR value. */
  readonly cwd?: string;
  /** Receives malformed-file and watcher failures without allowing them to escape. */
  readonly onError?: (error: AppFailure) => void;
  /** Defaults to the fs watcher debounce. */
  readonly watchDebounceMs?: number;
  /** Records the watched files this store cannot watch right now, so the person can be told. */
  readonly watchRegistry?: FileWatchRegistry;
}

export type DraftChangeListener = (change: DraftChanged) => void | Promise<void>;

/** What the saved drafts hold. `complete` is false while a draft file cannot be read. */
export interface DraftAttachmentReferences {
  readonly refs: readonly AttachmentRef[];
  readonly complete: boolean;
}

type DraftScopeRequest =
  | { readonly kind: "thread"; readonly threadId: string }
  | { readonly kind: "folder"; readonly folder: string }
  | { readonly kind: "work"; readonly key: string };
type DraftGetRequest = Omit<DraftGetArgs, "scope"> & { readonly scope: DraftScopeRequest };
type DraftSaveRequest = {
  readonly scope: DraftScopeRequest;
  readonly draft: DraftInputValue;
  readonly expectedRevision: Revision | null;
};
type DraftClearRequest = Omit<DraftClearArgs, "scope"> & { readonly scope: DraftScopeRequest };

type StoredDraftValue = {
  readonly kind: "draft";
  readonly scope: DraftScopeValue;
  readonly text: string;
  readonly attachments: readonly AttachmentRef[];
  readonly failedSends: readonly FailedSend[];
  readonly updatedAt: string;
};

type StoredTombstoneValue = {
  readonly kind: "cleared";
  readonly scope: DraftScopeValue;
  readonly clearedAt: string;
};

type StoredValue = StoredDraftValue | StoredTombstoneValue;

type DraftState =
  | { readonly kind: "missing"; readonly snapshot: FileSnapshot; readonly value: null }
  | {
      readonly kind: "cleared";
      readonly snapshot: FileSnapshot;
      readonly value: StoredTombstoneValue;
    }
  | { readonly kind: "draft"; readonly snapshot: FileSnapshot; readonly value: StoredDraftValue };

interface ScopeWatcher {
  readonly scope: DraftScopeValue;
  readonly path: string;
  readonly watcher: FileWatcher;
  readonly listeners: Set<number>;
}

interface Subscription {
  readonly id: number;
  readonly scopeKey: string;
  readonly listener: DraftChangeListener;
}

/**
 * A save or clear lost a compare-and-swap race (another tab or window saved first). In-process callers
 * get `currentRevision`; over the wire only the AppError travels, so the browser re-reads the draft
 * with `get` and merges (the AppError's `omp` field is reserved for omp's own errors).
 */
export class DraftConflict extends AppFailure {
  readonly currentRevision: Revision | null;

  constructor(currentRevision: Revision | null) {
    super({
      code: "conflict",
      message: "The draft was changed in another window. Reload and merge it.",
      retryable: true,
    });
    this.currentRevision = currentRevision;
  }
}

function appFailure(
  code: "invalid_args" | "not_found" | "permission" | "internal",
  message: string,
  retryable = false,
): AppFailure {
  return new AppFailure({ code, message, retryable });
}

function isAppFailure(error: unknown): error is AppFailure {
  return error instanceof AppFailure;
}

function errorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) return undefined;
  const value = error.code;
  return typeof value === "string" ? value : undefined;
}

function toFailure(error: unknown, operation: string): AppFailure {
  if (isAppFailure(error)) return error;
  const code = errorCode(error);
  if (code === "EACCES" || code === "EPERM") {
    return appFailure("permission", `Could not ${operation}. Permission was denied.`, false);
  }
  if (code === "ENOENT" || code === "ENOTDIR") {
    return appFailure("not_found", `Could not ${operation}. The draft file does not exist.`, false);
  }
  return appFailure("internal", `Could not ${operation}.`, false);
}

function reportError(callback: DraftStoreOptions["onError"], error: unknown): void {
  if (!callback) return;
  const appError = toFailure(error, "read draft");
  try {
    callback(appError);
  } catch {
    // An error observer must never become an uncaught watcher exception.
  }
}

/** A draft file that cannot be read: its path, so the person can find it, and the cause. */
function unreadableDraft(path: string, error: unknown): AppFailure {
  const cause = isAppFailure(error) ? error.appError.message : "The file could not be opened.";
  return appFailure("invalid_args", `Could not read the draft file ${path}. ${asSentence(cause)}`);
}

function scopeKey(scope: DraftScopeValue): string {
  switch (scope.kind) {
    case "thread":
      return `thread:${scope.threadId}`;
    case "folder":
      return `folder:${scope.folder}`;
    case "work":
      return `work:${scope.key}`;
  }
}

function scopesEqual(left: DraftScopeValue, right: DraftScopeValue): boolean {
  return scopeKey(left) === scopeKey(right);
}

function normalizeScope(value: DraftScopeRequest): DraftScopeValue {
  const parsed = DraftScope.safeParse(value);
  if (!parsed.success) throw appFailure("invalid_args", "Draft scope is invalid.");
  return parsed.data;
}

function normalizeDraftInput(value: DraftInputValue): DraftInputValue {
  const parsed = DraftInput.safeParse(value);
  if (!parsed.success) throw appFailure("invalid_args", "Draft contents are invalid.");
  return parsed.data;
}

function normalizeStoredDraft(value: unknown): StoredDraftValue | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  if (!("kind" in value) || value.kind !== "draft") return null;
  if (!("version" in value) || value.version !== DRAFT_VERSION) return null;
  if (
    !("scope" in value) ||
    !("text" in value) ||
    !("attachments" in value) ||
    !("failedSends" in value) ||
    !("updatedAt" in value)
  ) {
    return null;
  }
  const scope = DraftScope.safeParse(value.scope);
  const input = DraftInput.safeParse({
    text: value.text,
    attachments: value.attachments,
    failedSends: value.failedSends,
  });
  if (!scope.success || !input.success || typeof value.updatedAt !== "string") return null;
  return {
    kind: "draft",
    scope: scope.data,
    text: input.data.text,
    attachments: input.data.attachments,
    failedSends: input.data.failedSends,
    updatedAt: value.updatedAt,
  };
}

function normalizeStoredTombstone(value: unknown): StoredTombstoneValue | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  if (!("kind" in value) || value.kind !== "cleared") return null;
  if (!("version" in value) || value.version !== DRAFT_VERSION) return null;
  if (!("scope" in value) || !("clearedAt" in value)) return null;
  const scope = DraftScope.safeParse(value.scope);
  if (!scope.success || typeof value.clearedAt !== "string") return null;
  return { kind: "cleared", scope: scope.data, clearedAt: value.clearedAt };
}

/** Null for a blank file, or one of zeros: the computer lost its power before the disk had the words. */
function parseStoredValue(content: string): StoredValue | null {
  if (/^[\0\s]*$/.test(content)) return null;
  let value: unknown;
  try {
    value = JSON.parse(content);
  } catch {
    throw appFailure("invalid_args", "The draft file contains invalid JSON.");
  }
  const tombstone = normalizeStoredTombstone(value);
  if (tombstone) return tombstone;
  const draft = normalizeStoredDraft(value);
  if (draft) return draft;
  throw appFailure("invalid_args", "The format of the draft file is not supported.");
}

function serializeDraft(scope: DraftScopeValue, input: DraftInputValue, updatedAt: string): string {
  const record = {
    version: DRAFT_VERSION,
    kind: "draft",
    scope,
    text: input.text,
    attachments: input.attachments,
    failedSends: input.failedSends.slice(-MAX_FAILED_SENDS),
    updatedAt,
  };
  return `${JSON.stringify(record)}\n`;
}

function serializeTombstone(scope: DraftScopeValue, clearedAt: string): string {
  return `${JSON.stringify({ version: DRAFT_VERSION, kind: "cleared", scope, clearedAt })}\n`;
}

function currentRevision(state: DraftState): Revision | null {
  return state.kind === "draft" ? state.snapshot.hash : null;
}

function materializeDraft(state: Extract<DraftState, { kind: "draft" }>): Draft {
  return {
    scope: state.value.scope,
    text: state.value.text,
    attachments: [...state.value.attachments],
    failedSends: [...state.value.failedSends].slice(-MAX_FAILED_SENDS),
    revision: state.snapshot.hash ?? "",
    updatedAt: state.value.updatedAt,
  };
}

export class DraftStoreService {
  readonly appDataDir: string;
  readonly draftsDir: string;
  readonly #options: DraftStoreOptions;
  readonly #watchers = new Map<string, ScopeWatcher>();
  readonly #subscriptions = new Map<number, Subscription>();
  #nextSubscriptionId = 1;

  constructor(options: DraftStoreOptions = {}) {
    this.#options = options;
    this.appDataDir = resolveAppDataDir({
      env:
        options.appDataDir === undefined
          ? options.env
          : { ...(options.env ?? {}), OMP_APP_DATA_DIR: options.appDataDir },
      homeDir: options.homeDir,
      cwd: options.cwd,
    });
    this.draftsDir = join(this.appDataDir, DRAFTS_DIRECTORY);
  }

  /**
   * The pictures the saved drafts hold. A draft file that cannot be read is reported by name
   * through `onError` and skipped. The others still count, and `complete` is false, so no picture
   * is taken for an orphan while a draft is unread. A folder that cannot be listed still fails.
   */
  async referencedAttachments(): Promise<DraftAttachmentReferences> {
    const refs = new Map<string, AttachmentRef>();
    let complete = true;
    for (const directory of [THREADS_DIRECTORY, FOLDERS_DIRECTORY, WORK_DIRECTORY]) {
      const root = join(this.draftsDir, directory);
      let entries: string[] = [];
      try {
        entries = (await fs.readdir(root, { withFileTypes: true }))
          .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
          .map((entry) => entry.name);
      } catch (error) {
        const code = errorCode(error);
        const message = error instanceof Error ? error.message : "";
        if (
          code === "ENOENT" ||
          code === "ENOTDIR" ||
          message.includes("ENOENT") ||
          message.includes("ENOTDIR")
        ) {
          continue;
        }
        throw toFailure(error, "list draft attachments");
      }
      for (const entry of entries) {
        const path = join(root, entry);
        let value: StoredValue | null;
        try {
          value = parseStoredValue(await fs.readFile(path, "utf8"));
        } catch (error) {
          complete = false;
          reportError(this.#options.onError, unreadableDraft(path, error));
          continue;
        }
        if (value?.kind !== "draft") continue;
        for (const attachment of value.attachments) refs.set(attachment.id, attachment);
        for (const failedSend of value.failedSends) {
          for (const attachment of failedSend.attachments) refs.set(attachment.id, attachment);
        }
      }
    }
    return { refs: [...refs.values()], complete };
  }

  /**
   * Whether the thread has a draft with something in it (unsent text, an attached file, a failed send). Read at once,
   * for a decision that cannot wait for the answer (whether a chat's omp may stop): a file that cannot be read counts as
   * a draft, so nothing is lost on a doubt.
   */
  hasThreadDraft(threadId: string): boolean {
    try {
      const value = parseStoredValue(
        readFileSync(this.pathForScope(normalizeScope({ kind: "thread", threadId })), "utf8"),
      );
      return (
        value?.kind === "draft" &&
        (value.text.trim() !== "" || value.attachments.length > 0 || value.failedSends.length > 0)
      );
    } catch (error) {
      return errorCode(error) !== "ENOENT";
    }
  }

  async get(args: DraftGetRequest): Promise<{ draft: Draft | null }> {
    const scope = normalizeScope(args.scope);
    const state = await this.readState(scope);
    return { draft: state.kind === "draft" ? materializeDraft(state) : null };
  }

  async save(args: DraftSaveRequest): Promise<Draft> {
    const scope = normalizeScope(args.scope);
    const input = normalizeDraftInput(args.draft);
    if (input.text.length > MAX_DRAFT_TEXT)
      throw appFailure(
        "invalid_args",
        `This draft has ${input.text.length.toLocaleString("en-US")} characters, more than the maximum of ${MAX_DRAFT_TEXT.toLocaleString("en-US")}. It is saved only on this device.`,
      );
    const before = await this.readState(scope);
    const beforeRevision = currentRevision(before);
    this.assertExpectedRevision(args.expectedRevision, beforeRevision);

    const updatedAt = new Date().toISOString();
    const content = serializeDraft(scope, input, updatedAt);
    let result: { hash: string };
    try {
      result = await this.#write(scope, content, before);
    } catch (error) {
      if (isConflict(error)) throw await this.conflictFor(scope);
      throw toFailure(error, "save draft");
    }
    const saved: Draft = {
      scope,
      text: input.text,
      attachments: [...input.attachments],
      failedSends: input.failedSends.slice(-MAX_FAILED_SENDS),
      revision: result.hash,
      updatedAt,
    };
    // The file watcher does not report this server's own writes: every window open on the scope hears it here.
    void this.notify(scopeKey(scope), { scope, draft: saved });
    return saved;
  }

  async clear(args: DraftClearRequest): Promise<DraftClearResult> {
    const scope = normalizeScope(args.scope);
    const before = await this.readState(scope);
    const beforeRevision = currentRevision(before);
    this.assertExpectedRevision(args.expectedRevision, beforeRevision);
    if (before.kind !== "draft") return { cleared: false, revision: null };

    const content = serializeTombstone(scope, new Date().toISOString());
    try {
      await this.#write(scope, content, before);
    } catch (error) {
      if (isConflict(error)) throw await this.conflictFor(scope);
      throw toFailure(error, "clear draft");
    }
    void this.notify(scopeKey(scope), { scope, draft: null });
    return { cleared: true, revision: null };
  }

  subscribe(scopeRequest: DraftScopeRequest, listener: DraftChangeListener): () => void {
    const scope = normalizeScope(scopeRequest);
    const key = scopeKey(scope);
    const id = this.#nextSubscriptionId++;
    let watcher = this.#watchers.get(key);
    if (!watcher) {
      const path = this.pathForScope(scope);
      try {
        const fileWatcher = watchFile(path, () => this.handleFileChange(key), {
          debounceMs: this.#options.watchDebounceMs,
          onError: (error) => reportError(this.#options.onError, error),
          registry: this.#options.watchRegistry,
        });
        watcher = { scope, path, watcher: fileWatcher, listeners: new Set() };
        this.#watchers.set(key, watcher);
      } catch (error) {
        reportError(this.#options.onError, error);
      }
    }
    watcher?.listeners.add(id);
    this.#subscriptions.set(id, { id, scopeKey: key, listener });
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      this.#subscriptions.delete(id);
      const current = this.#watchers.get(key);
      if (!current) return;
      current.listeners.delete(id);
      if (current.listeners.size === 0) {
        current.watcher.dispose();
        this.#watchers.delete(key);
      }
    };
  }

  watch(scope: DraftScopeRequest, listener: DraftChangeListener): () => void {
    return this.subscribe(scope, listener);
  }

  onChanged(scope: DraftScopeRequest, listener: DraftChangeListener): () => void {
    return this.subscribe(scope, listener);
  }

  dispose(): void {
    for (const watcher of this.#watchers.values()) watcher.watcher.dispose();
    this.#watchers.clear();
    this.#subscriptions.clear();
  }

  private pathForScope(scope: DraftScopeValue): string {
    const directory =
      scope.kind === "thread"
        ? THREADS_DIRECTORY
        : scope.kind === "folder"
          ? FOLDERS_DIRECTORY
          : WORK_DIRECTORY;
    const id = hashContent(
      scope.kind === "thread" ? scope.threadId : scope.kind === "folder" ? scope.folder : scope.key,
    );
    return join(this.draftsDir, directory, `${id}.json`);
  }

  /** Not waited for on the disk: the app that writes the draft keeps it too, until it is sent. */
  #write(
    scope: DraftScopeValue,
    content: string,
    before: DraftState,
  ): Promise<{ readonly hash: string }> {
    return compareAndSwapFile(this.pathForScope(scope), content, before.snapshot.hash, {
      unflushed: true,
    });
  }

  private async readState(scope: DraftScopeValue): Promise<DraftState> {
    const path = this.pathForScope(scope);
    let snapshot: FileSnapshot;
    try {
      snapshot = await readFileSnapshot(path);
    } catch (error) {
      throw toFailure(error, "read draft");
    }
    const value = parseStoredValue(snapshot.content ?? "");
    if (value === null) return { kind: "missing", snapshot, value };
    if (!scopesEqual(value.scope, scope))
      throw appFailure("internal", "Draft file scope does not match its key.");
    if (value.kind === "cleared") return { kind: "cleared", snapshot, value };
    return { kind: "draft", snapshot, value };
  }

  private assertExpectedRevision(expected: Revision | null, current: Revision | null): void {
    if (expected !== current) throw new DraftConflict(current);
  }

  private async conflictFor(scope: DraftScopeValue): Promise<DraftConflict> {
    try {
      const state = await this.readState(scope);
      return new DraftConflict(currentRevision(state));
    } catch {
      return new DraftConflict(null);
    }
  }

  private async handleFileChange(key: string): Promise<void> {
    const watcher = this.#watchers.get(key);
    if (!watcher) return;
    let state: DraftState;
    try {
      state = await this.readState(watcher.scope);
    } catch (error) {
      reportError(this.#options.onError, error);
      return;
    }
    const draft = state.kind === "draft" ? materializeDraft(state) : null;
    await this.notify(key, { scope: watcher.scope, draft });
  }

  /**
   * Tells the scope's subscribers what its draft is now: after a save or clear made here (the file watcher does not
   * report the server's own writes), or a change made outside the app that the watcher saw.
   */
  private async notify(key: string, change: DraftChanged): Promise<void> {
    const watcher = this.#watchers.get(key);
    if (!watcher) return;
    for (const id of watcher.listeners) {
      const subscription = this.#subscriptions.get(id);
      if (!subscription) continue;
      try {
        const result = subscription.listener(change);
        if (result && typeof result === "object" && "then" in result) await result;
      } catch (error) {
        reportError(this.#options.onError, error);
      }
    }
  }
}

function isConflict(error: unknown): boolean {
  return isAppFailure(error) && error.appError.code === "conflict";
}

export function createDraftStore(options: DraftStoreOptions = {}): DraftStoreService {
  return new DraftStoreService(options);
}

export { DraftStoreService as DraftStoreImpl, DraftStoreService as DraftStore };
