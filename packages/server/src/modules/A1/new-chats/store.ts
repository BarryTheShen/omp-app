import { join } from "node:path";
import { NewChats } from "@omp-app/contracts";
import { readKept, writeKept } from "../fs";

const NONE: NewChats = { harness: null };

/** What the person's new chats begin as (`<app data>/new-chats.json`). Every change reaches the open apps as `changed`. */
export class NewChatStoreService {
  readonly #path: string;
  readonly #listeners = new Set<(now: NewChats) => void>();
  #now: Promise<NewChats> | null = null;

  constructor(appDataDir: string) {
    this.#path = join(appDataDir, "new-chats.json");
  }

  read(): Promise<NewChats> {
    // One that cannot be made out: new chats begin on omp, as before anything was chosen.
    this.#now ??= readKept(this.#path, NONE, (saved) => NewChats.parse(saved)).catch(() => NONE);
    return this.#now;
  }

  async set({ harness }: NewChats): Promise<NewChats> {
    const next = { harness };
    await writeKept(this.#path, next);
    this.#now = Promise.resolve(next);
    for (const listener of [...this.#listeners]) listener(next);
    return next;
  }

  subscribe(listener: (now: NewChats) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}
