import type { AppClient } from "@omp-app/client";
import {
  AppFailure,
  type ConfigEntry,
  ConfigListResult,
  ConfigStore,
  type ConfigWriteLayer,
  type ConfigWriteValue,
  type FolderPath,
} from "@omp-app/contracts";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { afterOutage, follow } from "../follow";
import { checkedBy, FOLDERS_KEPT, lastSeenOf } from "../lastSeen";
import { Pressed } from "../pressed";
import type { Entries } from "./model";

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

/** A folder's settings as they were read last. */
interface Read {
  readonly entries: Entries;
  readonly revision: ConfigListResult["revision"];
}

const keptConfig = lastSeenOf(
  "config",
  FOLDERS_KEPT,
  checkedBy<ConfigListResult>(ConfigListResult),
);

/**
 * A folder's settings (null: every folder's) as this device read them last: after a reload or a launch the page shows
 * them at once and a switch can be pressed. Until they had come, the page showed omp's defaults, whatever was set, and
 * took no press: 2 s on a bad line, 12 s on a dead one (2026-12-22). A secret's entry says only whether it is set.
 */
const held = {
  of(folder: FolderPath | null): Read | undefined {
    const kept = keptConfig(folder ?? "").get();
    return kept === undefined
      ? undefined
      : {
          entries: new Map(kept.entries.map((entry) => [entry.key, entry])),
          revision: kept.revision,
        };
  },
  keep(folder: FolderPath | null, read: Read): void {
    keptConfig(folder ?? "").set({
      // What is as omp has it, the page's own list knows.
      entries: [...read.entries.values()].filter(
        ({ source, overrides, overriddenBy }) =>
          source !== "default" || overrides.length > 0 || overriddenBy !== undefined,
      ),
      revision: read.revision,
    });
  },
  /** One setting as the server answered a write of it, also when no page shows its folder any more. */
  keepOne(folder: FolderPath | null, entry: ConfigEntry, revision: Read["revision"]): void {
    const kept = held.of(folder);
    if (kept !== undefined)
      held.keep(folder, { entries: new Map(kept.entries).set(entry.key, entry), revision });
  },
};

/** The reads of each server's settings under way, by folder. */
const reading = new WeakMap<AppClient, Map<string, Promise<Read>>>();

function readsUnderWay(client: AppClient): Map<string, Promise<Read>> {
  const known = reading.get(client) ?? new Map<string, Promise<Read>>();
  reading.set(client, known);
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
  const under = readsUnderWay(client);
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
      held.keep(folder, next);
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
  /** As the server has them. */
  readonly entries: Entries;
  /** That every write is compared against. */
  readonly revision: Read["revision"] | null;
  readonly problem: string | null;
}

const shownOf = (folder: FolderPath | null, read: Read | undefined): Shown => ({
  folder,
  entries: read?.entries ?? new Map(),
  revision: read?.revision ?? null,
  problem: null,
});

/** A setting written and not answered for yet: as the file of `folder` will hold it. */
interface Written {
  readonly folder: FolderPath | null;
  /** Null for a secret and for Reset, which wait for the server: it alone knows what applies after them. */
  readonly entry: ConfigEntry | null;
}

/**
 * What is written to each server and not answered for: every page's, so that one opened again before the answer shows
 * what was pressed on it. One after the other: each names the revision the one before left, and two at once refuse each
 * other.
 */
const writesTo = new WeakMap<AppClient, Pressed<string, Written>>();

function writesOf(client: AppClient): Pressed<string, Written> {
  const known = writesTo.get(client) ?? new Pressed<string, Written>({ oneLane: true });
  writesTo.set(client, known);
  return known;
}

/**
 * The settings in force for a scope, kept current by the config store's changes (another page's, a hand edit): those
 * this device read last show at once, and what changed since comes with the server's answer. Not `active` (a dialog
 * that is shut): nothing is read or followed.
 */
export function useConfig(client: AppClient, scope: ConfigScope, active = true): Config {
  const { layer, folder } = scope;
  const [state, setState] = useState(() => shownOf(folder, held.of(folder)));
  const written = writesOf(client);
  const writes = useSyncExternalStore(written.subscribe, written.getSnapshot);
  /** The state as it is by now, for a write whose turn comes later than it was made. */
  const now = useRef(state);
  /** Only what is of the folder shown: an answer may come once the scope was switched. */
  const show = useCallback((next: (shown: Shown) => Shown, of: FolderPath | null): void => {
    if (now.current.folder !== of) return;
    now.current = next(now.current);
    setState(now.current);
  }, []);
  // What is written and what changes meanwhile is there at once the next time too.
  useEffect(() => {
    if (state.revision !== null)
      held.keep(state.folder, { entries: state.entries, revision: state.revision });
  }, [state]);
  const read = useCallback(
    async (fresh = false): Promise<Read> => {
      const next = await readConfig(client, folder, fresh);
      show(() => shownOf(folder, next), folder);
      return next;
    },
    [client, folder, show],
  );

  useEffect(() => {
    if (!active) return;
    const kept = held.of(folder);
    if (now.current.folder !== folder || now.current.revision !== (kept?.revision ?? null)) {
      now.current = shownOf(folder, kept);
      setState(now.current);
    }
    let current = true;
    const ask = (): void =>
      void read().catch((failure: unknown) => {
        if (current) show((shown) => ({ ...shown, problem: words(failure) }), folder);
      });
    ask();
    const stops = [
      follow(
        client.subscribe(ConfigStore, "changed", { scope: folder ?? "global" }),
        (change: {
          readonly key: string;
          readonly revision: Read["revision"];
          readonly entry: ConfigEntry;
        }) =>
          show(
            (shown) => ({
              ...shown,
              revision: change.revision,
              entries: new Map(shown.entries).set(change.key, change.entry),
            }),
            folder,
          ),
      ),
      // A server replaced meanwhile tells nothing of what changed before it.
      afterOutage(client, ask),
    ];
    return () => {
      current = false;
      for (const stop of stops) stop();
    };
  }, [client, folder, read, show, active]);

  /** The entries with what is written over them: no older answer takes a newer press back. */
  const entries = useMemo(() => {
    const mine = writes.filter(({ as }) => as.folder === state.folder);
    if (mine.length === 0) return state.entries;
    const next = new Map(state.entries);
    for (const { on, as } of mine) if (as.entry !== null) next.set(on, as.entry);
    return next;
  }, [state, writes]);
  const shownEntries = useRef(entries);
  useEffect(() => {
    shownEntries.current = entries;
  }, [entries]);

  /**
   * A value shows at once, as this scope's file will hold it, so a switch or a choice moves when it is clicked; the
   * server's entry replaces it when the write is done, and after a write that fails what the server has shows again.
   */
  const write = useCallback(
    async (key: string, value: ConfigWriteValue | "unset"): Promise<void> => {
      const port = client.port(ConfigStore);
      const entry: ConfigEntry | null =
        value === "unset" || value.secret
          ? null
          : {
              key,
              secret: false,
              value: value.value,
              source: layer,
              overrides: shownEntries.current.get(key)?.overrides ?? [],
            };
      await written.press(key, { folder, entry }, async () => {
        const attempt = (expectedRevision: Read["revision"] | null) => {
          const target = { key, layer, folder, expectedRevision };
          return value === "unset" ? port.unset(target) : port.write({ ...target, value });
        };
        let result: Awaited<ReturnType<typeof attempt>>;
        try {
          const { current } = now;
          result = await attempt(
            current.folder === folder ? current.revision : (held.of(folder)?.revision ?? null),
          );
        } catch (failure) {
          // Another write or a hand edit changed the file first: this one applies to the file as it is now.
          if (!(failure instanceof AppFailure) || failure.appError.code !== "conflict")
            throw failure;
          result = await attempt((await read(true)).revision);
        }
        held.keepOne(folder, result.entry, result.revision);
        show(
          (shown) => ({
            ...shown,
            revision: result.revision,
            entries: new Map(shown.entries).set(key, result.entry),
          }),
          folder,
        );
      });
    },
    [client, layer, folder, read, show, written],
  );

  return { entries, loaded: state.revision !== null, problem: state.problem, write };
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
    const read = (): void => {
      for (const key of names)
        port.read({ key, folder }).then(
          (entry) => keep(key, entry),
          () => undefined,
        );
    };
    read();
    const stops = [
      follow(
        client.subscribe(ConfigStore, "changed", { scope: folder ?? "global" }),
        (change: { readonly key: string; readonly entry: ConfigEntry }) => {
          if (names.includes(change.key)) keep(change.key, change.entry);
        },
      ),
      afterOutage(client, read),
    ];
    return () => {
      current = false;
      for (const stop of stops) stop();
    };
  }, [client, folder, wanted]);
  return entries;
}
