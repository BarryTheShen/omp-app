import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  AppFailure,
  type ConfigChanged,
  type ConfigEntry,
  type ConfigListResult,
  type ConfigReadArgs,
  type ConfigSource,
  type ConfigWriteArgs,
  type ConfigWriteResult,
  FolderPath,
  type JsonValue,
  OMP_FLOOR_VERSION,
  type SettingSource,
} from "@omp-app/contracts";
import { type Document, parseDocument } from "yaml";
import {
  compareAndSwapFile,
  type FileSnapshot,
  type FileWatcher,
  type FileWatchRegistry,
  hashContent,
  readFileSnapshot,
  watchFile,
} from "../fs";

const CONFIG_FILE = "config.yml";
const CONFIG_FALLBACK_FILE = "config.yaml";
const APP_CONFIG_FILE = CONFIG_FILE;

/**
 * omp's v18.12.6 registry marks a setting as credential-bearing with
 * `credential: true` or `ui.secret: true` (config/registry.ts:90-109 and
 * config/registry.ts:510-513). The app cannot import omp's registry, so callers
 * may provide those schema-marked keys explicitly. The conservative fallback
 * catches the credential-like key names used by omp's schema (apiKey, token,
 * password, secret, credential, and key material) without ever returning the
 * stored value.
 */
const CREDENTIAL_SEGMENT =
  /^(?:api[-_]?key|access[-_]?key|private[-_]?key|signing[-_]?key|encryption[-_]?key|client[-_]?secret|access[-_]?token|refresh[-_]?token|id[-_]?token|auth[-_]?token|oauth[-_]?token|api[-_]?token|bearer|token|password|passphrase|secret|credential|credentials)$/i;
// Header maps carry Authorization and API-key headers under arbitrary names, so all of them are secret.
const CREDENTIAL_PARENT = /^(?:secrets?|credentials?|oauth|headers?)$/i;

/**
 * Values that look like credentials make their setting secret whatever its key: defence in depth for
 * header values, URLs with userinfo and keys named outside the pattern above (main-agent review,
 * 2026-10-05). Mirrors the PR gate's secret patterns.
 */
const SECRET_VALUE_PATTERNS: readonly RegExp[] = [
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/i,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i,
];

const CONFIG_LAYERS = ["global", "project", "app"] as const;
type PersistedLayer = (typeof CONFIG_LAYERS)[number];
type PersistedSource = Exclude<ConfigSource, "env" | "runtime" | "overlay" | "default">;

export interface ConfigStoreOptions {
  /** Environment used to choose omp's agent/profile and app data directories. */
  readonly env?: Record<string, string | undefined>;
  /** Home directory used when `PI_CODING_AGENT_DIR` and `OMP_PROFILE` are absent. */
  readonly homeDir?: string;
  /** Explicit omp agent directory; useful for tests and isolated hosts. */
  readonly agentDir?: string;
  /** Explicit app-owned data directory; useful for tests. */
  readonly appDataDir?: string;
  /**
   * The values omp's environment layer supplies for one read: the environment omp's process starts with and,
   * for a project, the variables from the `.env` files omp reads there. `null` is a read with no project.
   * It is asked on every read, so a changed `.env` file applies to the next read.
   */
  readonly environmentValues?: (
    folder: string | null,
  ) => Promise<Readonly<Record<string, unknown>>>;
  /** The environment variable omp reads for each key the environment supplies, so an entry can name it. */
  readonly environmentVariables?: Readonly<Record<string, string>>;
  /** Optional values supplied by the running omp process's runtime layer. */
  readonly runtimeValues?: Readonly<Record<string, unknown>>;
  /** Optional values supplied by an explicit `--config`/`PI_CONFIG_FILES` overlay. */
  readonly overlayValues?: Readonly<Record<string, unknown>>;
  /** Optional schema defaults; omp's full registry remains the source of truth. */
  readonly defaultValues?: Readonly<Record<string, unknown>>;
  /** All keys from omp's registry, including settings whose default value is absent. */
  readonly registryKeys?: readonly string[];
  /** Environment values declared as fallback settings, which rank below global/project. */
  readonly fallbackEnvironmentKeys?: readonly string[] | ReadonlySet<string>;
  /** Additional keys known to be marked `credential` or `ui.secret` by omp's schema. */
  readonly secretKeys?: readonly string[] | ReadonlySet<string>;
  /** Receives malformed-file and watcher failures without allowing them to escape. */
  readonly onError?: (error: AppFailure) => void;
  /** Defaults to the fs helper's 100ms debounce. */
  readonly watchDebounceMs?: number;
  /** Records the watched files this store cannot watch right now, so the person can be told. */
  readonly watchRegistry?: FileWatchRegistry;
}

export type ConfigChangeListener = (change: ConfigChanged) => void | Promise<void>;

type ConfigReadRequest = Omit<ConfigReadArgs, "folder"> & { readonly folder: string | null };
type ConfigListRequest = {
  readonly prefix?: string;
  readonly folder: string | null;
  readonly changedOnly?: boolean;
};
type ConfigWriteRequest = Omit<ConfigWriteArgs, "folder"> & { readonly folder: string | null };
type ConfigUnsetRequest = Omit<ConfigWriteRequest, "value">;

type LayerValues = ReadonlyMap<string, JsonValue>;

interface ParsedYaml {
  readonly document: Document;
  readonly values: LayerValues;
}

interface LayerRead {
  readonly layer: PersistedLayer;
  readonly source: PersistedSource;
  readonly folder: string | null;
  readonly selectedPath: string;
  readonly selected: ParsedYaml;
  readonly selectedSnapshot: FileSnapshot;
  readonly candidates: readonly FileSnapshot[];
}

interface ScopeRead {
  readonly folder: string | null;
  readonly layers: ReadonlyMap<PersistedLayer, LayerRead>;
  readonly environment: LayerValues;
  readonly revision: string;
}

interface ResolvedSetting {
  readonly source: ConfigSource;
  readonly value: JsonValue;
  readonly path?: string;
  readonly provenanceOrigin: "omp-config" | "app-store" | "host-fallback";
  readonly overrides: SettingSource[];
}

interface LayerCandidate {
  readonly source: ConfigSource;
  readonly values: LayerValues;
  readonly path?: string;
  readonly provenanceOrigin: ResolvedSetting["provenanceOrigin"];
  readonly fallbackEnvironment?: boolean;
}

interface Subscription {
  readonly id: number;
  readonly listener: ConfigChangeListener;
  readonly ready: Promise<void>;
}

interface ScopeState {
  readonly folder: string | null;
  readonly subscriptions: Set<number>;
}

interface WatchedPath {
  readonly path: string;
  readonly layer: PersistedLayer;
  readonly folder: string | null;
  readonly watcher: FileWatcher;
  values: LayerValues;
}

function failure(
  code: "invalid_args" | "conflict" | "not_found" | "permission" | "internal",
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
  const code = error.code;
  return typeof code === "string" ? code : undefined;
}

function toFailure(error: unknown, operation: string): AppFailure {
  if (isAppFailure(error)) return error;
  const code = errorCode(error);
  if (code === "EACCES" || code === "EPERM") {
    return failure("permission", `Could not ${operation}. Permission was denied.`, false);
  }
  if (code === "ENOENT") {
    return failure(
      "not_found",
      `Could not ${operation}. The file or folder does not exist.`,
      false,
    );
  }
  return failure("internal", `Could not ${operation}.`, false);
}

function reportError(callback: ConfigStoreOptions["onError"], error: unknown): void {
  if (!callback) return;
  const appError = toFailure(error, "read configuration");
  try {
    callback(appError);
  } catch {
    // An error observer must never become an uncaught watcher exception.
  }
}

function expandHome(value: string, homeDirectory: string): string {
  if (value === "~") return homeDirectory;
  if (value.startsWith("~/") || value.startsWith("~\\")) return join(homeDirectory, value.slice(2));
  return value;
}

function nonEmpty(value: string | undefined): string | undefined {
  return value && value.trim().length > 0 ? value.trim() : undefined;
}
/**
 * Matches omp v18.12.6's config/settings.ts:674-675 and
 * packages/utils/src/dirs.ts:28-32, 641-647: PI_CODING_AGENT_DIR wins,
 * otherwise OMP_PROFILE selects ~/.omp/profiles/<profile>/agent, otherwise
 * the default is ~/.omp/agent. The native file is config.yml, with
 * config.yaml as the read fallback.
 */
function resolveAgentDirectory(options: ConfigStoreOptions): string {
  const environment = options.env ?? process.env;
  const homeDirectory = resolve(options.homeDir ?? homedir());
  const explicit = nonEmpty(options.agentDir) ?? nonEmpty(environment.PI_CODING_AGENT_DIR);
  if (explicit) return resolve(expandHome(explicit, homeDirectory));
  const profile = nonEmpty(environment.OMP_PROFILE);
  if (profile) return resolve(homeDirectory, ".omp", "profiles", profile, "agent");
  return resolve(homeDirectory, ".omp", "agent");
}

function resolveAppDirectory(options: ConfigStoreOptions): string {
  const environment = options.env ?? process.env;
  const configured = nonEmpty(options.appDataDir) ?? nonEmpty(environment.OMP_APP_DATA_DIR);
  if (configured) return resolve(expandHome(configured, resolve(options.homeDir ?? homedir())));
  return resolve(options.homeDir ?? homedir(), ".omp", "app");
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function normalizeJson(value: unknown): JsonValue {
  if (value === null) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value))
      throw failure("invalid_args", "Configuration contains a non-finite number.");
    return value;
  }
  if (Array.isArray(value)) return value.map((item) => normalizeJson(item));
  if (isPlainRecord(value)) {
    const result: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
    for (const [key, child] of Object.entries(value)) result[key] = normalizeJson(child);
    return result;
  }
  throw failure("invalid_args", "Configuration contains a value that is not JSON-compatible.");
}

function collectValues(
  value: JsonValue,
  prefix = "",
  result = new Map<string, JsonValue>(),
): Map<string, JsonValue> {
  if (prefix) result.set(prefix, value);
  if (isPlainRecord(value)) {
    for (const [key, child] of Object.entries(value)) {
      const childKey = prefix ? `${prefix}.${key}` : key;
      collectValues(child, childKey, result);
    }
  }
  return result;
}

function mapValues(input: Readonly<Record<string, unknown>> | undefined): LayerValues {
  if (!input) return new Map();
  const root = normalizeJson(input);
  if (!isPlainRecord(root))
    throw failure("invalid_args", "Configuration layer values must be an object.");
  return collectValues(root);
}

function cloneJson(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map((item) => cloneJson(item));
  if (isPlainRecord(value)) {
    const result: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
    for (const [key, child] of Object.entries(value)) result[key] = cloneJson(child);
    return result;
  }
  return value;
}

function mergeJson(lower: JsonValue, higher: JsonValue): JsonValue {
  if (!isPlainRecord(lower) || !isPlainRecord(higher)) return cloneJson(higher);
  const result: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
  for (const [key, value] of Object.entries(lower)) result[key] = cloneJson(value);
  for (const [key, value] of Object.entries(higher)) {
    const existing = result[key];
    result[key] = existing === undefined ? cloneJson(value) : mergeJson(existing, value);
  }
  return result;
}

function valuesEqual(left: JsonValue | undefined, right: JsonValue | undefined): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function mapEqual(left: LayerValues, right: LayerValues): boolean {
  if (left.size !== right.size) return false;
  for (const [key, value] of left) {
    if (!valuesEqual(value, right.get(key))) return false;
  }
  return true;
}

function pathParts(key: string): string[] {
  return key.split(".");
}

function mapKeys(...maps: LayerValues[]): string[] {
  const keys = new Set<string>();
  for (const map of maps) for (const key of map.keys()) keys.add(key);
  return [...keys].sort((left, right) => left.localeCompare(right));
}

/**
 * Settings whose names look like credentials but whose values never are: omp's Hide Secrets switch sits under the
 * `secrets` parent and takes `auto`, `on` or `off` since omp 19.4.2 (a boolean before).
 */
const PLAIN_SETTINGS: ReadonlySet<string> = new Set(["secrets.enabled"]);

function credentialLike(key: string): boolean {
  if (PLAIN_SETTINGS.has(key)) return false;
  const segments = key.split(".");
  if (segments.some((segment) => CREDENTIAL_PARENT.test(segment))) return true;
  return segments.some((segment) => CREDENTIAL_SEGMENT.test(segment));
}

/** The settings the app shows as URLs (the Tools descriptors' `url` controls). Each can carry a credential. */
const URL_SETTING_KEYS: ReadonlySet<string> = new Set([
  "browser.cdpUrl",
  "browser.relayUrl",
  "dev.autoqaPush.endpoint",
]);
/** A query (`?`), a fragment (`#`) or userinfo (`@`) can carry a credential, so a URL setting with one is hidden. */
const URL_CREDENTIAL_DELIMITER = /[?#@]/;

/**
 * Whether a key's value is hidden because it is, or carries, one of those URL settings in a form that can hold a
 * credential. Such a setting is shown only as a plain URL, whatever its parameter is named (`apiKey`, `%74oken`,
 * `;token=`, `token@host`). Parent entries (`dev`, `dev.autoqaPush`) carry the setting in their values, so they are
 * hidden with it, and so are the parts of a setting that is a map. A token in the path of a plain URL, one with no
 * query, fragment or userinfo, stays visible: a plain URL must stay visible, so the rule cannot tell them apart. The
 * token belongs in PI_AUTO_QA_PUSH_TOKEN. The write check also takes a secret set or unset of a hidden URL, so its
 * Replace and Clear work; a plain value still replaces one.
 */
function hidesUrlSetting(key: string, value: JsonValue): boolean {
  if (value === null) return false;
  if ([...URL_SETTING_KEYS].some((setting) => key.startsWith(`${setting}.`))) return true;
  for (const [path, nested] of collectValues(value, key)) {
    if (
      URL_SETTING_KEYS.has(path) &&
      nested !== null &&
      (typeof nested !== "string" || URL_CREDENTIAL_DELIMITER.test(nested))
    ) {
      return true;
    }
  }
  return false;
}

/** True when a value, or anything nested in it, is credential-shaped by key or by value. */
function containsSecret(
  value: unknown,
  key: string,
  isSecretKey: (key: string) => boolean,
): boolean {
  if (typeof value === "string")
    return SECRET_VALUE_PATTERNS.some((pattern) => pattern.test(value));
  if (Array.isArray(value)) return value.some((child) => containsSecret(child, key, isSecretKey));
  if (!isPlainRecord(value)) return false;
  return Object.entries(value).some(([childKey, child]) => {
    const fullKey = key ? `${key}.${childKey}` : childKey;
    return isSecretKey(fullKey) || containsSecret(child, fullKey, isSecretKey);
  });
}

function revisionForSnapshots(snapshots: readonly FileSnapshot[]): string {
  const parts = snapshots
    .map((snapshot) => [snapshot.path, snapshot.hash] as const)
    .sort(([left], [right]) => left.localeCompare(right));
  return hashContent(JSON.stringify(parts));
}

function snapshotValues(document: Document, path: string): LayerValues {
  let raw: unknown;
  try {
    if (document.errors.length > 0)
      throw failure("invalid_args", "The settings file contains invalid YAML.");
    raw = document.toJS({ mapAsMap: false });
  } catch (error) {
    if (isAppFailure(error)) throw error;
    throw failure("invalid_args", "The settings file contains invalid YAML.");
  }
  if (raw === null || raw === undefined) return new Map();
  let normalized: JsonValue;
  try {
    normalized = normalizeJson(raw);
  } catch (error) {
    if (isAppFailure(error)) throw error;
    throw failure("invalid_args", "The settings file contains invalid YAML.");
  }
  if (!isPlainRecord(normalized)) {
    throw failure("invalid_args", `The settings file ${path} must contain a YAML mapping.`);
  }
  return collectValues(normalized);
}

function parseYaml(content: string, path: string): ParsedYaml {
  let document: Document;
  try {
    document = parseDocument(content, { keepSourceTokens: true });
  } catch {
    throw failure("invalid_args", "The settings file contains invalid YAML.");
  }
  return { document, values: snapshotValues(document, path) };
}

function emptyYaml(): ParsedYaml {
  return parseYaml("", "configuration");
}

function sourceIsSetting(source: ConfigSource): source is SettingSource {
  return source !== "app";
}

/** Whether anything but omp's default gives a setting its value. */
const differsFromDefault = (entry: ConfigEntry): boolean =>
  entry.source !== "default" || entry.overrides.length > 0 || entry.overriddenBy !== undefined;

export class ConfigStoreService {
  readonly agentDir: string;
  readonly appDataDir: string;

  private readonly options: ConfigStoreOptions;
  private readonly runtimeValues: LayerValues;
  private readonly overlayValues: LayerValues;
  private defaultValues: LayerValues;
  private registryKeys: readonly string[] | undefined;
  private defaultsLoaded: boolean;
  private readonly fallbackEnvironmentKeys: ReadonlySet<string>;
  private readonly secretKeys: ReadonlySet<string>;
  private readonly subscriptions = new Map<number, Subscription>();
  private readonly scopes = new Map<string, ScopeState>();
  private readonly watchedPaths = new Map<string, WatchedPath>();
  private nextSubscriptionId = 1;
  private readonly lifetime = new AbortController();

  constructor(options: ConfigStoreOptions = {}) {
    this.options = options;
    this.agentDir = resolveAgentDirectory(options);
    this.appDataDir = resolveAppDirectory(options);
    this.runtimeValues = mapValues(options.runtimeValues);
    this.overlayValues = mapValues(options.overlayValues);
    this.defaultValues = mapValues(options.defaultValues);
    this.registryKeys = options.registryKeys === undefined ? undefined : [...options.registryKeys];
    this.defaultsLoaded = options.defaultValues !== undefined;
    this.fallbackEnvironmentKeys = new Set(options.fallbackEnvironmentKeys ?? []);
    this.secretKeys = new Set(options.secretKeys ?? []);
  }

  async read(args: ConfigReadRequest): Promise<ConfigEntry> {
    const folder = this.validateFolder(args.folder);
    const scope = await this.readScope(folder);
    return this.entryForKey(args.key, scope);
  }

  async list(args: ConfigListRequest): Promise<ConfigListResult> {
    const folder = this.validateFolder(args.folder);
    const scope = await this.readScope(folder);
    const entries = this.entriesForScope(scope, args.prefix);
    if (args.changedOnly === true)
      return { entries: entries.filter(differsFromDefault), revision: scope.revision };
    return {
      entries,
      revision: scope.revision,
      ...(this.defaultsLoaded
        ? { availableKeys: this.registryKeys ?? [...this.defaultValues.keys()] }
        : {}),
    };
  }

  write(args: ConfigWriteRequest): Promise<ConfigWriteResult> {
    return this.change(args, args.value);
  }

  /** Takes a setting out of one layer's file: only its key goes, so a lower layer, or omp's default, applies again. */
  unset(args: ConfigUnsetRequest): Promise<ConfigWriteResult> {
    return this.change(args, "unset");
  }

  private async change(
    args: ConfigUnsetRequest,
    value: ConfigWriteRequest["value"] | "unset",
  ): Promise<ConfigWriteResult> {
    const folder = this.validateFolder(args.folder);
    this.validateWriteScope(args.layer, folder);
    if (args.layer === "project") await this.requireProjectFolder(folder);

    const initial = await this.readScope(folder);
    const initialTarget = this.targetLayer(initial, args.layer);
    const initialWriteSnapshot = this.canonicalSnapshot(initialTarget);
    this.checkExpectedRevision(args.expectedRevision, initial.revision, initialWriteSnapshot.hash);

    // Re-read immediately before patching. The fs CAS below closes the remaining target-file race.
    const current = await this.readScope(folder);
    const currentTarget = this.targetLayer(current, args.layer);
    const currentWriteSnapshot = this.canonicalSnapshot(currentTarget);
    if (
      current.revision !== initial.revision ||
      currentTarget.selectedSnapshot.hash !== initialTarget.selectedSnapshot.hash ||
      currentWriteSnapshot.hash !== initialWriteSnapshot.hash
    ) {
      throw failure(
        "conflict",
        "Could not save the settings because the file changed. Try again.",
        true,
      );
    }

    const document = currentTarget.selected.document;
    const key = args.key;
    // The same rule as reads: a setting the UI was shown as secret can only be set or unset. A URL that reads hides
    // (a credential in its query, fragment or userinfo) also takes a secret set or unset, so its Replace and Clear
    // work; a plain value still replaces it.
    const resolved = this.resolveSetting(key, current)?.value;
    // A setting with no value anywhere (no default known, as for `omp-app secret`) is judged by the value written: a
    // boolean under a credential-looking name (`secrets.enabled`) is plain, as it is once it has one.
    const judged = resolved ?? (value === "unset" || value.secret ? undefined : value.value);
    const secret = this.isSecretEntry(key, judged);
    const hiddenUrl = !secret && resolved !== undefined && hidesUrlSetting(key, resolved);
    // Taking a value out shows nothing, so an unset takes any setting.
    if (value !== "unset" && secret !== value.secret && !(hiddenUrl && value.secret)) {
      throw failure(
        "invalid_args",
        secret
          ? "Credential settings require a secret write."
          : "This setting is not credential-shaped.",
      );
    }
    try {
      if (value === "unset") {
        // Only the key goes: an emptied parent stays (omp reads it as unset) with any comment written on it.
        document.deleteIn(pathParts(key));
      } else if (value.secret) {
        if (value.action === "set") document.setIn(pathParts(key), value.value);
        else document.deleteIn(pathParts(key));
      } else {
        document.setIn(pathParts(key), value.value);
      }
    } catch {
      throw failure(
        "invalid_args",
        "Could not save this setting. Check the settings file for an entry that conflicts with it.",
      );
    }

    const content = document.toString();
    try {
      await compareAndSwapFile(currentWriteSnapshot.path, content, currentWriteSnapshot.hash);
    } catch (error) {
      throw toFailure(error, "write configuration");
    }

    const after = await this.readScope(folder);
    // The change reaches the open watchers now, as a hand edit's does: another page's open chat sees the new value.
    await this.publishFileChange({ path: currentWriteSnapshot.path, layer: args.layer, folder });
    // A hidden value that is removed reads back as an unset secret, as a removed secret does; a plain value that no
    // layer and no default sets any more reads as its change event reports it (no value).
    const entry =
      value === "unset" && !secret && !hiddenUrl
        ? this.eventEntry(key, after, args.layer)
        : this.entryForKey(key, after, secret || hiddenUrl);
    return {
      key,
      layer: args.layer,
      folder,
      revision: after.revision,
      previousRevision: initial.revision,
      entry,
    };
  }

  /**
   * Hands the store omp's registered defaults once they are loaded, after the store was created without them.
   * Each subscriber hears about every setting whose entry changed (its value, its source, or the defaults it overrides),
   * so an open settings panel shows the default.
   */
  async setDefaults(
    defaults: Readonly<Record<string, unknown>>,
    registryKeys?: readonly string[],
  ): Promise<void> {
    if (registryKeys !== undefined) this.registryKeys = [...registryKeys];
    this.defaultsLoaded = true;
    const next = mapValues(defaults);
    const keys = mapKeys(this.defaultValues, next).filter(
      (key) => !valuesEqual(this.defaultValues.get(key), next.get(key)),
    );
    if (keys.length === 0) return;
    // What each subscribed scope reads before the swap; only the entries that differ afterwards are published.
    const previous: { scope: ScopeState; read: ScopeRead; entries: (string | undefined)[] }[] = [];
    for (const scope of this.scopes.values()) {
      try {
        const read = await this.readScope(scope.folder);
        const entries = keys.map((key) => JSON.stringify(this.settingEntry(key, read)));
        previous.push({ scope, read, entries });
      } catch (error) {
        reportError(this.options.onError, error);
      }
    }
    this.defaultValues = next;
    for (const { scope, read, entries } of previous) {
      for (const [index, key] of keys.entries()) {
        if (entries[index] === JSON.stringify(this.settingEntry(key, read))) continue;
        const change: ConfigChanged = {
          key,
          layer: "default",
          folder: null,
          revision: read.revision,
          entry: this.eventEntry(key, read, "default"),
        };
        for (const subscriptionId of scope.subscriptions) {
          const subscription = this.subscriptions.get(subscriptionId);
          if (!subscription) continue;
          try {
            await subscription.ready;
            const result = subscription.listener(change);
            if (result && typeof result === "object" && "then" in result) await result;
          } catch (error) {
            reportError(this.options.onError, error);
          }
        }
      }
    }
  }

  /** Subscribe to effective changes visible from one folder (`null` is global/app only). */
  subscribe(folder: string | null, listener: ConfigChangeListener): () => void {
    const normalizedFolder = this.validateFolder(folder);
    const id = this.nextSubscriptionId++;
    const key = this.scopeKey(normalizedFolder);
    let scope = this.scopes.get(key);
    if (!scope) {
      scope = { folder: normalizedFolder, subscriptions: new Set() };
      this.scopes.set(key, scope);
    }
    scope.subscriptions.add(id);
    const ready = this.initializeScope(scope);
    this.subscriptions.set(id, { id, listener, ready });
    this.retainWatchers(normalizedFolder);
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      this.subscriptions.delete(id);
      const current = this.scopes.get(key);
      if (!current) return;
      current.subscriptions.delete(id);
      if (current.subscriptions.size === 0) {
        this.scopes.delete(key);
        this.releaseWatchers(normalizedFolder);
      }
    };
  }

  watch(folder: string | null, listener: ConfigChangeListener): () => void {
    return this.subscribe(folder, listener);
  }

  onChanged(folder: string | null, listener: ConfigChangeListener): () => void {
    return this.subscribe(folder, listener);
  }

  /** Aborts when the store is disposed, so work started for it (a retry of omp's defaults) stops with it. */
  get disposeSignal(): AbortSignal {
    return this.lifetime.signal;
  }

  dispose(): void {
    this.lifetime.abort();
    for (const watcher of this.watchedPaths.values()) watcher.watcher.dispose();
    this.watchedPaths.clear();
    this.subscriptions.clear();
    this.scopes.clear();
  }

  private validateFolder(folder: string | null): FolderPath | null {
    if (folder === null) return null;
    if (!FolderPath.safeParse(folder).success)
      throw failure(
        "invalid_args",
        "Project folder must be an absolute path without a trailing separator.",
      );
    return FolderPath.parse(resolve(folder));
  }

  private validateWriteScope(layer: ConfigWriteRequest["layer"], folder: string | null): void {
    if (layer === "project" && folder === null)
      throw failure("invalid_args", "Project writes require a folder.");
    if (layer !== "project" && folder !== null)
      throw failure("invalid_args", "Global and app writes do not accept a project folder.");
  }

  private async requireProjectFolder(folder: string | null): Promise<void> {
    if (!folder) throw failure("invalid_args", "Project writes require a folder.");
    try {
      const metadata = await fs.stat(folder);
      if (!metadata.isDirectory())
        throw failure("invalid_args", "Project folder must be a directory.");
    } catch (error) {
      if (isAppFailure(error)) throw error;
      throw toFailure(error, "write project configuration");
    }
  }

  private isSecretKey(key: string): boolean {
    return this.secretKeys.has(key) || credentialLike(key);
  }

  /** A setting is secret when its key is credential-shaped or its value carries a credential. */
  private isSecretEntry(key: string, value: unknown): boolean {
    if (this.secretKeys.has(key)) return true;
    // A boolean or a number cannot carry a credential, so a name that only looks like one (secrets.enabled)
    // does not make it secret.
    if (typeof value === "boolean" || typeof value === "number") return false;
    return (
      this.isSecretKey(key) ||
      containsSecret(value, key, (candidate) => this.isSecretKey(candidate))
    );
  }

  private scopeKey(folder: string | null): string {
    return folder ?? "<global>";
  }

  private layerPaths(layer: PersistedLayer, folder: string | null): readonly string[] {
    if (layer === "global")
      return [join(this.agentDir, CONFIG_FILE), join(this.agentDir, CONFIG_FALLBACK_FILE)];
    if (layer === "app") return [join(this.appDataDir, APP_CONFIG_FILE)];
    if (!folder) throw failure("invalid_args", "Project configuration requires a folder.");
    return [join(folder, ".omp", CONFIG_FILE)];
  }

  private async readLayer(layer: PersistedLayer, folder: string | null): Promise<LayerRead> {
    const paths = this.layerPaths(layer, folder);
    const candidates: FileSnapshot[] = [];
    for (const path of paths) {
      try {
        candidates.push(await readFileSnapshot(path));
      } catch (error) {
        throw toFailure(error, "read configuration");
      }
    }
    if (candidates.length === 0)
      throw failure("internal", "Configuration layer has no file paths.");
    let selectedIndex = 0;
    const firstCandidate = candidates[0];
    const secondCandidate = candidates[1];
    if (!firstCandidate) throw failure("internal", "Configuration layer has no canonical file.");
    if (!firstCandidate.exists && secondCandidate?.exists) selectedIndex = 1;
    const selectedSnapshot = candidates[selectedIndex];
    if (!selectedSnapshot) throw failure("internal", "Configuration layer selected no file.");
    const selected = selectedSnapshot.exists
      ? parseYaml(selectedSnapshot.content ?? "", selectedSnapshot.path)
      : emptyYaml();
    return {
      layer,
      source: layer,
      folder,
      selectedPath: selectedSnapshot.path,
      selected,
      selectedSnapshot,
      candidates,
    };
  }

  private async readScope(folder: string | null): Promise<ScopeRead> {
    const layerEntries: [PersistedLayer, LayerRead][] = [];
    for (const layer of CONFIG_LAYERS) {
      if (layer === "project" && folder === null) continue;
      layerEntries.push([layer, await this.readLayer(layer, folder)]);
    }
    const layers = new Map(layerEntries);
    const snapshots = layerEntries.flatMap(([, layer]) => layer.candidates);
    const environment = mapValues(await this.options.environmentValues?.(folder));
    return { folder, layers, environment, revision: revisionForSnapshots(snapshots) };
  }

  private targetLayer(scope: ScopeRead, layer: ConfigWriteRequest["layer"]): LayerRead {
    const target = scope.layers.get(layer);
    if (!target) throw failure("invalid_args", "Project configuration requires a folder.");
    return target;
  }
  private canonicalSnapshot(target: LayerRead): FileSnapshot {
    const snapshot = target.candidates[0];
    if (!snapshot) throw failure("internal", "Configuration layer has no canonical file.");
    return snapshot;
  }

  private checkExpectedRevision(
    expected: string | null,
    current: string,
    targetHash: string | null,
  ): void {
    if (expected === null) {
      if (targetHash !== null)
        throw failure(
          "conflict",
          "Could not save the settings because the file already exists.",
          true,
        );
      return;
    }
    if (expected !== current && expected !== targetHash) {
      throw failure("conflict", "Could not save the settings because the file changed.", true);
    }
  }

  private candidatesFor(scope: ScopeRead): readonly LayerCandidate[] {
    const app = scope.layers.get("app");
    const project = scope.layers.get("project");
    const global = scope.layers.get("global");
    const candidates: LayerCandidate[] = [];
    if (app)
      candidates.push({
        source: "app",
        values: app.selected.values,
        path: app.selectedPath,
        provenanceOrigin: "app-store",
      });
    if (scope.environment.size > 0) {
      candidates.push({
        source: "env",
        values: scope.environment,
        provenanceOrigin: "omp-config",
        fallbackEnvironment: false,
      });
    }
    if (this.runtimeValues.size > 0) {
      candidates.push({
        source: "runtime",
        values: this.runtimeValues,
        provenanceOrigin: "host-fallback",
      });
    }
    if (this.overlayValues.size > 0) {
      candidates.push({
        source: "overlay",
        values: this.overlayValues,
        provenanceOrigin: "omp-config",
      });
    }
    if (project)
      candidates.push({
        source: "project",
        values: project.selected.values,
        path: project.selectedPath,
        provenanceOrigin: "omp-config",
      });
    if (global)
      candidates.push({
        source: "global",
        values: global.selected.values,
        path: global.selectedPath,
        provenanceOrigin: "omp-config",
      });
    if (scope.environment.size > 0 && this.fallbackEnvironmentKeys.size > 0) {
      candidates.push({
        source: "env",
        values: scope.environment,
        provenanceOrigin: "omp-config",
        fallbackEnvironment: true,
      });
    }
    if (this.defaultValues.size > 0) {
      candidates.push({
        source: "default",
        values: this.defaultValues,
        provenanceOrigin: "host-fallback",
      });
    }
    return candidates;
  }

  private resolveSetting(key: string, scope: ScopeRead): ResolvedSetting | undefined {
    const candidates = this.candidatesFor(scope);
    const configured: { candidate: LayerCandidate; value: JsonValue }[] = [];
    for (const candidate of candidates) {
      if (
        candidate.source === "env" &&
        candidate.fallbackEnvironment !== this.fallbackEnvironmentKeys.has(key)
      ) {
        continue;
      }
      const raw = candidate.values.get(key);
      if (raw === undefined || raw === null) continue;
      configured.push({ candidate, value: raw });
    }
    if (configured.length === 0) return undefined;

    const selected = configured[0];
    if (!selected) return undefined;
    let value = cloneJson(selected.value);
    for (const lower of configured.slice(1)) {
      if (isPlainRecord(value) && isPlainRecord(lower.value)) value = mergeJson(lower.value, value);
      else break;
    }
    const overrides: SettingSource[] = [];
    const seen = new Set<SettingSource>();
    for (const lower of configured.slice(1)) {
      if (!sourceIsSetting(lower.candidate.source) || seen.has(lower.candidate.source)) continue;
      seen.add(lower.candidate.source);
      overrides.push(lower.candidate.source);
    }
    return {
      source: selected.candidate.source,
      value,
      path: selected.candidate.path,
      provenanceOrigin: selected.candidate.provenanceOrigin,
      overrides,
    };
  }

  private provenance(resolved: ResolvedSetting) {
    return {
      origin: resolved.provenanceOrigin,
      ompVersion: OMP_FLOOR_VERSION,
      ...(resolved.path ? { path: resolved.path } : {}),
    } as const;
  }

  /** `knownSecret` keeps a value-detected secret reported as an (unset) secret after it is removed. */
  private entryForKey(key: string, scope: ScopeRead, knownSecret = false): ConfigEntry {
    const resolved = this.resolveSetting(key, scope);
    if (!resolved) {
      if (knownSecret || this.isSecretKey(key)) {
        return {
          key,
          secret: true,
          isSet: false,
          source: "global",
          overrides: [],
          provenance: { origin: "omp-config", ompVersion: OMP_FLOOR_VERSION },
        };
      }
      throw failure("not_found", "This setting does not exist.");
    }
    const provenance = this.provenance(resolved);
    const names = this.options.environmentVariables;
    const variable =
      resolved.source === "env" && names !== undefined && Object.hasOwn(names, key)
        ? names[key]
        : undefined;
    if (this.isSecretEntry(key, resolved.value) || hidesUrlSetting(key, resolved.value)) {
      return {
        key,
        secret: true,
        isSet: true,
        source: resolved.source,
        overrides: resolved.overrides,
        provenance,
        ...(variable === undefined ? {} : { overriddenBy: variable }),
      };
    }
    return {
      key,
      secret: false,
      value: resolved.value,
      source: resolved.source,
      overrides: resolved.overrides,
      provenance,
      ...(variable === undefined ? {} : { overriddenBy: variable }),
    };
  }

  private entriesForScope(scope: ScopeRead, prefix?: string): ConfigEntry[] {
    const layerValues = [...scope.layers.values()].map((layer) => layer.selected.values);
    const keys = mapKeys(
      scope.environment,
      this.runtimeValues,
      this.overlayValues,
      this.defaultValues,
      ...layerValues,
    );
    return keys
      .filter((key) => prefix === undefined || key.startsWith(prefix))
      .map((key) => {
        try {
          return this.entryForKey(key, scope);
        } catch (error) {
          if (isAppFailure(error) && error.appError.code === "not_found") return undefined;
          throw error;
        }
      })
      .filter((entry): entry is ConfigEntry => entry !== undefined);
  }

  private async initializeScope(scope: ScopeState): Promise<void> {
    try {
      await this.readScope(scope.folder);
    } catch (error) {
      reportError(this.options.onError, error);
    }
  }

  private watchedFilePaths(
    folder: string | null,
  ): readonly { path: string; layer: PersistedLayer; folder: string | null }[] {
    const paths: { path: string; layer: PersistedLayer; folder: string | null }[] = [
      ...this.layerPaths("global", null).map((path) => ({
        path,
        layer: "global" as const,
        folder: null,
      })),
      ...this.layerPaths("app", null).map((path) => ({
        path,
        layer: "app" as const,
        folder: null,
      })),
    ];
    if (folder !== null) {
      const projectPath = this.layerPaths("project", folder)[0];
      if (!projectPath) throw failure("internal", "Project configuration has no canonical file.");
      paths.push({ path: projectPath, layer: "project", folder });
    }
    return paths;
  }

  private retainWatchers(folder: string | null): void {
    for (const descriptor of this.watchedFilePaths(folder)) {
      if (this.watchedPaths.has(descriptor.path)) continue;
      const initialValues = new Map<string, JsonValue>();
      void readFileSnapshot(descriptor.path)
        .then((read) => {
          if (!read.exists) return;
          try {
            const values = parseYaml(read.content ?? "", read.path).values;
            const current = this.watchedPaths.get(descriptor.path);
            if (current) current.values = values;
          } catch (error) {
            reportError(this.options.onError, error);
          }
        })
        .catch((error) => reportError(this.options.onError, error));
      try {
        const watcher = watchFile(descriptor.path, () => this.publishFileChange(descriptor), {
          debounceMs: this.options.watchDebounceMs,
          onError: (error) => reportError(this.options.onError, error),
          registry: this.options.watchRegistry,
        });
        this.watchedPaths.set(descriptor.path, {
          ...descriptor,
          watcher,
          values: initialValues,
        });
      } catch (error) {
        reportError(this.options.onError, error);
      }
    }
  }

  private releaseWatchers(_folder: string | null): void {
    const needed = new Set(this.watchedFilePathsForAllScopes());
    for (const [path, watched] of this.watchedPaths) {
      if (needed.has(path)) continue;
      watched.watcher.dispose();
      this.watchedPaths.delete(path);
    }
  }

  private watchedFilePathsForAllScopes(): string[] {
    const paths = new Set<string>();
    for (const scope of this.scopes.values())
      for (const descriptor of this.watchedFilePaths(scope.folder)) paths.add(descriptor.path);
    return [...paths];
  }

  /**
   * Publishes what changed in one settings file to the open watchers. A hand edit reaches it from the file watcher, and
   * an in-app write calls it once the file is written. Whichever records the new contents first publishes the change; the
   * other finds nothing new, so one write publishes once.
   */
  private async publishFileChange(descriptor: {
    path: string;
    layer: PersistedLayer;
    folder: string | null;
  }): Promise<void> {
    const watched = this.watchedPaths.get(descriptor.path);
    if (!watched) return;
    let nextValues: LayerValues;
    try {
      const snapshot = await readFileSnapshot(descriptor.path);
      nextValues = snapshot.exists
        ? parseYaml(snapshot.content ?? "", descriptor.path).values
        : new Map();
    } catch (error) {
      reportError(this.options.onError, error);
      return;
    }
    const previousValues = watched.values;
    watched.values = nextValues;
    if (mapEqual(previousValues, nextValues)) return;

    const changedKeys = this.changedSettings(previousValues, nextValues);
    if (changedKeys.length === 0) return;
    if (descriptor.layer === "global") {
      const globalPaths = this.layerPaths("global", null);
      const canonicalPath = globalPaths[0];
      const fallbackPath = globalPaths[1];
      if (descriptor.path === fallbackPath && canonicalPath) {
        const selectedGlobal = (await this.readLayer("global", null)).selectedPath;
        if (selectedGlobal === canonicalPath) return;
      }
    }

    for (const scope of this.scopes.values()) {
      if (descriptor.layer === "project" && scope.folder !== descriptor.folder) continue;
      let read: ScopeRead;
      try {
        read = await this.readScope(scope.folder);
      } catch (error) {
        reportError(this.options.onError, error);
        continue;
      }
      const changes = changedKeys.map(
        (key): ConfigChanged => ({
          key,
          layer: descriptor.layer,
          folder: descriptor.layer === "project" ? FolderPath.parse(descriptor.folder ?? "") : null,
          revision: read.revision,
          entry: this.eventEntry(key, read, descriptor.layer),
        }),
      );
      for (const subscriptionId of scope.subscriptions) {
        const subscription = this.subscriptions.get(subscriptionId);
        if (!subscription) continue;
        try {
          await subscription.ready;
          for (const change of changes) {
            const result = subscription.listener(change);
            if (result && typeof result === "object" && "then" in result) await result;
          }
        } catch (error) {
          reportError(this.options.onError, error);
        }
      }
    }
  }

  /**
   * The settings that differ between two contents of a file, as omp names them. omp nests a dotted setting in its file
   * (`goal.enabled` under `goal`), so its parents differ with it; they are no settings of their own, and told alone (as
   * until 2026-12-22) no page knew which switch had moved. A setting that is a whole section (`modelRoles`) is told as
   * itself; one omp does not know, by its innermost name.
   */
  private changedSettings(before: LayerValues, after: LayerValues): readonly string[] {
    const changed = mapKeys(before, after).filter(
      (key) => !valuesEqual(before.get(key), after.get(key)),
    );
    const known = new Set(this.registryKeys ?? this.defaultValues.keys());
    const told = changed.filter((key) => known.has(key));
    const covered = (key: string): boolean =>
      told.some((other) => key.startsWith(`${other}.`) || other.startsWith(`${key}.`));
    const unknown = changed.filter(
      (key) =>
        !known.has(key) && !covered(key) && !changed.some((other) => other.startsWith(`${key}.`)),
    );
    return [...told, ...unknown];
  }

  /** The entry a read returns for the key, or `undefined` when no layer and no default sets it. */
  private settingEntry(key: string, scope: ScopeRead): ConfigEntry | undefined {
    try {
      return this.entryForKey(key, scope);
    } catch (error) {
      if (isAppFailure(error) && error.appError.code === "not_found") return undefined;
      throw error;
    }
  }

  private eventEntry(key: string, scope: ScopeRead, layer: ConfigSource): ConfigEntry {
    try {
      return this.entryForKey(key, scope);
    } catch (error) {
      if (!isAppFailure(error) || error.appError.code !== "not_found") throw error;
      const source: ConfigSource = layer;
      const persisted = CONFIG_LAYERS.find((candidate) => candidate === layer);
      const path = persisted === undefined ? undefined : scope.layers.get(persisted)?.selectedPath;
      if (this.isSecretKey(key)) {
        return {
          key,
          secret: true,
          isSet: false,
          source,
          overrides: [],
          provenance: {
            origin: layer === "app" ? "app-store" : "omp-config",
            ompVersion: OMP_FLOOR_VERSION,
            ...(path ? { path } : {}),
          },
        };
      }
      return {
        key,
        secret: false,
        value: null,
        source,
        overrides: [],
        provenance: {
          origin: layer === "app" ? "app-store" : "omp-config",
          ompVersion: OMP_FLOOR_VERSION,
          ...(path ? { path } : {}),
        },
      };
    }
  }
}

export function createConfigStore(options: ConfigStoreOptions = {}): ConfigStoreService {
  return new ConfigStoreService(options);
}

export { ConfigStoreService as ConfigStore, ConfigStoreService as ConfigStoreImpl };
