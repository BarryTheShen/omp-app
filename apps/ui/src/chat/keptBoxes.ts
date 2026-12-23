import { createStore, del, get, set } from "idb-keyval";
import type { AttachedFile } from "./attachedFiles";
import type { Attachment } from "./attachments";

/**
 * The pictures and files in each chat's message box, kept in this browser as its text is (`ChatDraft`). They lived in the
 * box alone: a reload, or the chat opened afresh, took them while the text still named them (`[Image #1, 800x600]`),
 * and the message went out without them (until 2026-12-24). The bytes stay on this device; they go when they are sent or
 * taken out of the box, and after 30 days.
 */
export interface KeptBox {
  readonly pictures: readonly Attachment[];
  readonly files: readonly AttachedFile[];
}

/** Where boxes are kept: this browser's IndexedDB, or a test's own. */
export interface BoxKeeper {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
}

const KEPT_FOR_MS = 30 * 24 * 60 * 60_000;
/** When each box was written, by its name: the old ones are found without reading their pictures. */
const TIMES = "times";
const NOT_UPLOADED = "It was not uploaded yet when the page closed: add it again.";
/** An uploaded file is in the folder of its chat, and a new chat's box comes back in another new chat. */
const OTHER_CHAT = "It went to a chat that was not begun: add it again.";

/** A box is kept under its chat's names: a new chat's pane, and the chat's id once it has one (`ChatDraft`'s keys). */
export class KeptBoxes {
  readonly #keeper: BoxKeeper;
  #written: Promise<void>;

  constructor(keeper: BoxKeeper) {
    this.#keeper = keeper;
    this.#written = this.#forgetOld().catch(() => undefined);
  }

  async load(names: readonly string[]): Promise<KeptBox | undefined> {
    await this.#written;
    try {
      for (const name of names) {
        const box = await this.#keeper.get<KeptBox>(name);
        if (box === undefined) continue;
        const files = box.files.map((file): AttachedFile => {
          if (name.startsWith("new-chat:")) return { ...file, failed: OTHER_CHAT };
          return file.progress === null || file.failed !== undefined
            ? file
            : { ...file, failed: NOT_UPLOADED };
        });
        return { pictures: box.pictures, files };
      }
    } catch {
      // No IndexedDB, or not readable any more: the box begins without them.
    }
    return undefined;
  }

  /** What the box holds now; with nothing in it, it is forgotten. */
  keep(names: readonly string[], box: KeptBox): Promise<void> {
    this.#written = this.#written
      .then(async () => {
        const times = (await this.#keeper.get<Record<string, number>>(TIMES)) ?? {};
        const empty = box.pictures.length === 0 && box.files.length === 0;
        for (const name of names) {
          if (empty) {
            delete times[name];
            await this.#keeper.del(name);
          } else {
            times[name] = Date.now();
            await this.#keeper.set(name, box);
          }
        }
        await this.#keeper.set(TIMES, times);
      })
      // No room: they stay for as long as the page does.
      .catch(() => undefined);
    return this.#written;
  }

  async #forgetOld(): Promise<void> {
    const times = (await this.#keeper.get<Record<string, number>>(TIMES)) ?? {};
    const old = Object.keys(times).filter((name) => Date.now() - (times[name] ?? 0) > KEPT_FOR_MS);
    if (old.length === 0) return;
    for (const name of old) {
      await this.#keeper.del(name);
      delete times[name];
    }
    await this.#keeper.set(TIMES, times);
  }
}

function browserKeeper(): BoxKeeper {
  const store = createStore("omp-app-ui-boxes", "boxes");
  return {
    get: (key) => get(key, store),
    set: (key, value) => set(key, value, store),
    del: (key) => del(key, store),
  };
}

let boxes: KeptBoxes | null = null;
export const keptBoxes = (): KeptBoxes => {
  boxes ??= new KeptBoxes(browserKeeper());
  return boxes;
};
