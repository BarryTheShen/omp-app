/**
 * omp's settings as the web app's Settings reads them (`apps/ui/src/settings/`): omp's tabs and settings
 * (`omp-settings.json`), the values in force from the server's config store for the scope chosen (every folder's
 * settings file, or this folder's `.omp`), and which settings omp would show now. The scope is one choice for every
 * settings screen.
 */
import type { AppClient } from "@omp-app/client";
import { asSentence, type ConfigWriteLayer, type FolderPath } from "@omp-app/contracts";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  loadSettingsData,
  type SettingDef,
  type SettingsData,
  settingsDataNow,
} from "../../../ui/src/settings/data";
import { inForce, shown } from "../../../ui/src/settings/model";
import { type Config, useConfig } from "../../../ui/src/settings/useConfig";

let thisFolder = false;
const listeners = new Set<() => void>();

/** Every folder (omp's settings file) or this folder (its `.omp`): where a change goes. */
export function setThisFolder(next: boolean): void {
  thisFolder = next;
  for (const listener of listeners) listener();
}

export interface Settings {
  readonly data: SettingsData | null;
  readonly problem: string | null;
  readonly config: Config;
  readonly layer: ConfigWriteLayer;
  readonly thisFolder: boolean;
  /** The settings omp would show now. */
  readonly visible: readonly SettingDef[];
}

export function useSettings(client: AppClient, folder: FolderPath | null): Settings {
  const [data, setData] = useState<SettingsData | null>(() => settingsDataNow());
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    loadSettingsData().then(
      (loaded) => alive && setData(loaded),
      (failure: unknown) =>
        alive &&
        setProblem(
          `Could not load the settings. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
        ),
    );
    return () => {
      alive = false;
    };
  }, []);
  const here = useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => thisFolder,
  );
  const scoped = here && folder !== null;
  const layer: ConfigWriteLayer = scoped ? "project" : "global";
  const config = useConfig(client, scoped ? { layer, folder } : { layer, folder: null });
  const byKey = useMemo(() => new Map((data?.settings ?? []).map((def) => [def.key, def])), [data]);
  const read = (key: string): unknown => {
    const def = byKey.get(key);
    if (def !== undefined) return inForce(def, config.entries);
    const entry = config.entries.get(key);
    return entry === undefined || entry.secret ? undefined : entry.value;
  };
  const visible = (data?.settings ?? []).filter((def) => shown(def, read, config.entries));
  return { data, problem, config, layer, thisFolder: scoped, visible };
}
