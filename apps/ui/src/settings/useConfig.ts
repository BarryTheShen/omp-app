import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  type ConfigEntry,
  ConfigStore,
  type ConfigWriteLayer,
  type ConfigWriteValue,
  type FolderPath,
} from "@omp-app/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { follow } from "../follow";
import type { Entries } from "./model";

/** The entries with `key`'s entry replaced, or taken out when there is none. */
function withEntry(entries: Entries, key: string, entry: ConfigEntry | undefined): Entries {
  const next = new Map(entries);
  if (entry === undefined) next.delete(key);
  else next.set(key, entry);
  return next;
}

/** Where the page reads and writes: every folder's settings file (`global`), or one folder's (`project`). */
export interface ConfigScope {
  readonly layer: ConfigWriteLayer;
  readonly folder: FolderPath | null;
}

export interface Config {
  readonly entries: Entries;
  readonly loaded: boolean;
  /** Why the settings could not be read. */
  readonly problem: string | null;
  /**
   * Writes one setting to the scope's file (a value, or a secret's set or unset), or with `"unset"` takes it out of
   * the file, so a lower layer or omp's default applies again.
   */
  readonly write: (key: string, value: ConfigWriteValue | "unset") => Promise<void>;
}

/** A folder's settings ("" for every folder's) as this page read them last. */
interface Read {
  readonly entries: Entries;
  readonly revision: string;
}

/** What each server's settings were last, and the reads of them under way. */
const held = new WeakMap<AppClient, Map<string, Read>>();
const reading = new WeakMap<AppClient, Map<string, Promise<Read>>>();

function of<T>(kept: WeakMap<AppClient, Map<string, T>>, client: AppClient): Map<string, T> {
  const known = kept.get(client) ?? new Map<string, T>();
  kept.set(client, known);
  return known;
}

/**
 * Reads a folder's settings: only those that are not as omp has them, which the page's own list of settings knows. A
 * page and what is on it (Set up) ask for the same list as they open, so a read under way answers both. The whole list
 * is 125 KB, and it was asked for twice at each opening of the settings: over a slow link nine of them stood in line,
 * and a page that needed something else (Tools, Providers) waited behind them for 15 s (Dec 22).
 */
function readConfig(client: AppClient, folder: FolderPath | null, fresh: boolean): Promise<Read> {
  const key = folder ?? "";
  const under = of(reading, client);
  const known = under.get(key);
  // One asked for after a change must not get the answer from before it.
  if (known !== undefined && !fresh) return known;
  const read = client
    .port(ConfigStore)
    .list({
      folder,
      ...(client.hasCapability("host.config-changed-only") ? { changedOnly: true } : {}),
    })
    .then((listed) => {
      const next = {
        entries: new Map(listed.entries.map((entry) => [entry.key, entry])),
        revision: listed.revision,
      };
      of(held, client).set(key, next);
      return next;
    })
    .finally(() => under.delete(key));
  under.set(key, read);
  return read;
}

const words = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

interface Shown {
  /** The folder the entries are of. */
  readonly folder: FolderPath | null;
  readonly entries: Entries;
  readonly loaded: boolean;
  readonly problem: string | null;
}

const shownOf = (folder: FolderPath | null, read: Read | undefined): Shown => ({
  folder,
  entries: read?.entries ?? new Map(),
  loaded: read !== undefined,
  problem: null,
});

/**
 * The settings in force for a scope, kept current by the config store's changes (another page's, a hand edit): those
 * this page read last show at once, and what changed since comes with the server's answer. Not `active` (a dialog that
 * is shut): nothing is read or followed.
 */
export function useConfig(client: AppClient, scope: ConfigScope, active = true): Config {
  const { layer, folder } = scope;
  const [state, setState] = useState(() => shownOf(folder, of(held, client).get(folder ?? "")));
  /** The scope's revision that every write is compared against. */
  const revision = useRef<string | null>(of(held, client).get(folder ?? "")?.revision ?? null);
  /** The entries as last shown, for a write to remember what it replaces. */
  const shownEntries = useRef(state.entries);
  useEffect(() => {
    shownEntries.current = state.entries;
  }, [state.entries]);
  // What is written and what changes meanwhile is there at once the next time too.
  useEffect(() => {
    if (state.loaded && state.problem === null && revision.current !== null)
      of(held, client).set(state.folder ?? "", {
        entries: state.entries,
        revision: revision.current,
      });
  }, [client, state]);
  const read = useCallback(
    async (fresh = false): Promise<void> => {
      const next = await readConfig(client, folder, fresh);
      revision.current = next.revision;
      setState(shownOf(folder, next));
    },
    [client, folder],
  );

  useEffect(() => {
    if (!active) return;
    let current = true;
    const kept = of(held, client).get(folder ?? "");
    revision.current = kept?.revision ?? null;
    setState(shownOf(folder, kept));
    read().catch((failure: unknown) => {
      if (current) setState((shown) => ({ ...shown, loaded: true, problem: words(failure) }));
    });
    const stop = follow(
      client.subscribe(ConfigStore, "changed", { scope: folder ?? "global" }),
      (change: {
        readonly key: string;
        readonly revision: string;
        readonly entry: ConfigEntry;
      }) => {
        if (!current) return;
        revision.current = change.revision;
        setState((shown) => ({
          ...shown,
          entries: new Map(shown.entries).set(change.key, change.entry),
        }));
      },
    );
    return () => {
      current = false;
      stop();
    };
  }, [client, folder, read, active]);

  /**
   * A value shows at once, as this scope's file will hold it, so a switch or a choice moves when it is clicked; the
   * server's entry replaces it when the write is done, and a write that fails puts back what was shown before (unless
   * something newer, another page's change, came meanwhile). A secret and Reset wait for the server, which alone knows
   * what applies after them.
   */
  const write = useCallback(
    async (key: string, value: ConfigWriteValue | "unset"): Promise<void> => {
      const port = client.port(ConfigStore);
      const before = shownEntries.current.get(key);
      const shown: ConfigEntry | undefined =
        value === "unset" || value.secret
          ? undefined
          : {
              key,
              secret: false,
              value: value.value,
              source: layer,
              overrides: before?.overrides ?? [],
            };
      const show = (): void => {
        if (shown !== undefined)
          setState((current) => ({ ...current, entries: withEntry(current.entries, key, shown) }));
      };
      const attempt = () => {
        const target = { key, layer, folder, expectedRevision: revision.current };
        return value === "unset" ? port.unset(target) : port.write({ ...target, value });
      };
      show();
      let result: Awaited<ReturnType<typeof attempt>>;
      try {
        try {
          result = await attempt();
        } catch (failure) {
          // Another write or a hand edit changed the file first: this one applies to the file as it is now.
          if (!(failure instanceof AppFailure) || failure.appError.code !== "conflict")
            throw failure;
          await read(true);
          show();
          result = await attempt();
        }
      } catch (failure) {
        if (shown !== undefined)
          setState((current) =>
            current.entries.get(key) === shown
              ? { ...current, entries: withEntry(current.entries, key, before) }
              : current,
          );
        throw failure;
      }
      revision.current = result.revision;
      setState((current) => ({
        ...current,
        entries: new Map(current.entries).set(key, result.entry),
      }));
    },
    [client, layer, folder, read],
  );

  return { ...state, write };
}

/**
 * A few settings in force for a folder, each read alone (`read`) and kept current by the config store's changes to
 * them: for what needs two keys of ~690, not the whole list.
 */
export function useConfigKeys(
  client: AppClient,
  folder: FolderPath | null,
  keys: readonly string[],
): ReadonlyMap<string, ConfigEntry> {
  const [entries, setEntries] = useState<ReadonlyMap<string, ConfigEntry>>(new Map());
  const wanted = keys.join("\n");
  useEffect(() => {
    let current = true;
    const names = wanted.split("\n");
    const port = client.port(ConfigStore);
    const keep = (key: string, entry: ConfigEntry): void => {
      if (current) setEntries((shown) => new Map(shown).set(key, entry));
    };
    for (const key of names)
      port.read({ key, folder }).then(
        (entry) => keep(key, entry),
        () => undefined,
      );
    const stop = follow(
      client.subscribe(ConfigStore, "changed", { scope: folder ?? "global" }),
      (change: { readonly key: string; readonly entry: ConfigEntry }) => {
        if (names.includes(change.key)) keep(change.key, change.entry);
      },
    );
    return () => {
      current = false;
      stop();
    };
  }, [client, folder, wanted]);
  return entries;
}
