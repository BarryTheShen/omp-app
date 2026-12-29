import type { AppClient } from "@omp-app/client";
import { type HarnessInfo, NewChatStore, NewChats } from "@omp-app/contracts";
import { useSyncExternalStore } from "react";
import { keepReading } from "../follow";
import { checkedBy, lastSeen } from "../lastSeen";
import type { ChatStore } from "./store";
import { useLacks } from "./useLacks";

/** omp's id among the harnesses a server names. */
export const OMP_ID = "omp";

/** What the apps call it: at a new chat's choice, and where a chat says it of itself. */
export const RUNS_ON = "Runs on";
/** The setting: its name, and what it does. */
export const STANDARD = {
  title: "New chats run on",
  words:
    "A new chat begins on this program, on each of your devices. Another one can be chosen for a chat before its first message.",
} as const;

/** What a new chat can run on, and what it does unless its person says otherwise. */
export interface NewChatsOnNow {
  /** omp first. Empty where there is nothing to choose: the server runs omp's chats alone. */
  readonly programs: readonly HarnessInfo[];
  /** The program the person's new chats begin on (Settings, "New chats run on"), one of `programs`. */
  readonly standard: string;
  /** False on a device that never heard it, until the server has said it. */
  readonly known: boolean;
}

/** The setting as this device saw it last: a new chat's first frame goes by it. */
const kept = lastSeen<NewChats>("new-chats", checkedBy(NewChats));

const NO_PROGRAMS: readonly HarnessInfo[] = [];

/**
 * The program of new chats on one server, for the web app and the phone app alike. The setting is the person's, so the
 * server keeps it and tells every open app of a change. One that names a program the server no longer has counts as omp,
 * without a word. Of a server with omp alone nothing is asked.
 */
export class NewChatsOn {
  readonly #client: AppClient;
  readonly #listeners = new Set<() => void>();
  #setting: NewChats | undefined = kept.get();
  #reads = false;
  #now: NewChatsOnNow;

  constructor(client: AppClient) {
    this.#client = client;
    this.#now = this.#said();
    client.onConnectionState(({ state }) => {
      if (state === "open") this.#look();
    });
    this.#look();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  readonly getSnapshot = (): NewChatsOnNow => this.#now;

  /** What a new chat runs on, as a chat names it (undefined for omp); `chosen`: what was picked for this one. */
  runs(chosen: string | undefined): string | undefined {
    const { programs, standard } = this.#now;
    const id = programs.some((each) => each.id === chosen) ? chosen : standard;
    return id === OMP_ID ? undefined : id;
  }

  /** Changes the setting, at once here. Rejects when the server could not keep it, as it was again. */
  async set(program: string): Promise<void> {
    const before = this.#setting;
    this.#take({ harness: program === OMP_ID ? null : program });
    try {
      this.#take(
        await this.#client.port(NewChatStore).set({ harness: this.#setting?.harness ?? null }),
      );
    } catch (failure) {
      this.#take(before ?? { harness: null });
      throw failure;
    }
  }

  /** The server's programs may be others since its last welcome. */
  #look(): void {
    if (!this.#reads && this.#client.harnesses.length > 1) {
      this.#reads = true;
      keepReading(this.#client, NewChatStore, () => {
        this.#client
          .port(NewChatStore)
          .read({})
          .then(
            (setting) => this.#take(setting),
            () => this.#take(this.#setting ?? { harness: null }),
          );
      });
    }
    this.#tell();
  }

  #take(setting: NewChats): void {
    this.#setting = setting;
    kept.set(setting);
    this.#tell();
  }

  #said(): NewChatsOnNow {
    const { harnesses } = this.#client;
    const programs = harnesses.length > 1 ? harnesses : NO_PROGRAMS;
    const wanted = this.#setting?.harness ?? OMP_ID;
    return {
      programs,
      standard: programs.some(({ id }) => id === wanted) ? wanted : OMP_ID,
      known: programs.length === 0 || this.#setting !== undefined,
    };
  }

  #tell(): void {
    const next = this.#said();
    if (JSON.stringify(next) === JSON.stringify(this.#now)) return;
    this.#now = next;
    for (const listener of [...this.#listeners]) listener();
  }
}

const each = new WeakMap<AppClient, NewChatsOn>();

/** The one of the server `client` talks to. */
export function newChatsOn(client: AppClient): NewChatsOn {
  let found = each.get(client);
  if (found === undefined) {
    found = new NewChatsOn(client);
    each.set(client, found);
  }
  return found;
}

export function useNewChatsOn(client: AppClient): NewChatsOnNow {
  const on = newChatsOn(client);
  return useSyncExternalStore(on.subscribe, on.getSnapshot);
}

/** The name of the program a chat runs on; null without a chat, and where the server has only omp to run one. */
export function useProgramOf(
  client: AppClient,
  chat: { readonly store: ChatStore; readonly harness: string | undefined } | null,
): string | null {
  const { programs } = useNewChatsOn(client);
  // What it lacks changes as its open says which program it is.
  useLacks(chat);
  if (chat === null || programs.length === 0) return null;
  const { harness = OMP_ID } = chat;
  return programs.find(({ id }) => id === harness)?.name ?? harness;
}
