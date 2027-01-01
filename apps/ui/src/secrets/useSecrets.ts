/** omp's saved secrets as a page reads them, shared by the web and iPhone apps: no DOM. */
import type { AppClient } from "@omp-app/client";
import { asSentence, SecretStore, type SecretsChanged, SecretsList } from "@omp-app/contracts";
import { useCallback, useEffect, useState } from "react";
import { afterOutage, follow } from "../follow";
import { checkedBy, lastSeen, useLastSeen } from "../lastSeen";

const words = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

/** How long a name this page saved is its own: the notice for a secret saved elsewhere leaves it out. */
const OWN_MS = 30_000;
const savedHere = new Map<string, number>();

/** Notes a secret this page saved, so the notice of secrets saved elsewhere (a chat's command) leaves it out. */
export function markSavedHere(name: string): void {
  savedHere.set(name, Date.now());
}

export function wasSavedHere(name: string): boolean {
  const at = savedHere.get(name);
  return at !== undefined && Date.now() - at < OWN_MS;
}

/** The secrets by name, as this device listed them last: their values never leave the server with the list. */
const kept = lastSeen("secrets", checkedBy(SecretsList));

/** omp's saved secrets (`A1.secretStore`): read once, then every change from anywhere. */
export function useSecrets(client: AppClient): {
  readonly list: SecretsList | null;
  readonly problem: string | null;
  readonly read: () => Promise<void>;
} {
  const [list, setList] = useLastSeen(kept);
  const [problem, setProblem] = useState<string | null>(null);
  const read = useCallback(async (): Promise<void> => {
    try {
      setList(await client.port(SecretStore).list({}));
      setProblem(null);
    } catch (failure) {
      setProblem(`Could not load omp's secrets. ${asSentence(words(failure))}`);
    }
  }, [client, setList]);
  useEffect(() => {
    void read();
    const stopChanges = follow(
      client.subscribe(SecretStore, "changed"),
      (changed: SecretsChanged) => {
        setList(changed.list);
        setProblem(null);
      },
    );
    const stopOutages = afterOutage(client, () => void read());
    return () => {
      stopChanges();
      stopOutages();
    };
  }, [client, read, setList]);
  return { list, problem, read };
}
