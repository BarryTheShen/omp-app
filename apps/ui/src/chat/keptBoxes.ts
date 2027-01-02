import { createStore, del, get, set } from "idb-keyval";
import type { AttachedFile } from "./attachedFiles";
import type { Attachment } from "./attachments";

/**
 * The pictures and files in each message box, a chat's or a thread's, kept in this browser as its text is (`ChatDraft`).
 * They lived in the box alone: a reload, or the chat opened afresh, took them while the text still named them
 * (`[Image #1, 800x600]`), and the message went out without them (until 2026-12-24). The bytes stay on this device; they
 * go when they are sent or taken out of the box, and after 30 days.
 */
export interface KeptBox {
  readonly pictures: readonly Attachment[];
  readonly files: readonly AttachedFile[];
}

export const EMPTY_BOX: KeptBox = { pictures: [], files: [] };

/** What `first` holds, then what only `then` does. */
export function joined(first: KeptBox, then: KeptBox): KeptBox {
  const after = <Item extends { readonly id: string }>(
    held: readonly Item[],
    more: readonly Item[],
  ): readonly Item[] => [
    ...held,
    ...more.filter((item) => !held.some((each) => each.id === item.id)),
  ];
  return {
    pictures: after(first.pictures, then.pictures),
    files: after(first.files, then.files),
  };
}

/** What a box holds but for these; the box itself when it has none of them. */
export function without(box: KeptBox, ids: ReadonlySet<string>): KeptBox {
  const stays = ({ id }: { readonly id: string }): boolean => !ids.has(id);
  if (box.pictures.every(stays) && box.files.every(stays)) return box;
  return { pictures: box.pictures.filter(stays), files: box.files.filter(stays) };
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
const NOT_UPLOADED = "The file was not uploaded before the page closed. Add it again.";
/** An uploaded file is in the folder of its chat, and a new chat's box comes back in another new chat. */
export const OTHER_CHAT = "The file belonged to a chat that was never started. Add it again.";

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
    return this.#next(() => this.#write(names, box));
  }

  /** Puts what comes back for a box that is not on the screen (a send that failed) in front of what is kept of it. */
  giveBack(names: readonly string[], back: KeptBox): Promise<void> {
    return this.#next(async () => {
      let held: KeptBox | undefined;
      for (const name of names) held ??= await this.#keeper.get<KeptBox>(name);
      await this.#write(names, held === undefined ? back : joined(back, held));
    });
  }

  /** The box `from` is found under `to` from now on, with what it holds. */
  rename(from: string, to: string): Promise<void> {
    return this.#next(async () => {
      const held = await this.#keeper.get<KeptBox>(from);
      if (held === undefined) return;
      const there = await this.#keeper.get<KeptBox>(to);
      await this.#write([to], there === undefined ? held : joined(held, there));
      await this.#write([from], EMPTY_BOX);
    });
  }

  #next(work: () => Promise<void>): Promise<void> {
    // No room: they stay for as long as the page does.
    this.#written = this.#written.then(work).catch(() => undefined);
    return this.#written;
  }

  async #write(names: readonly string[], box: KeptBox): Promise<void> {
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

/** A box on the screen: the names it is kept under now, and how it takes back what a failed send held. */
interface ShownBox {
  readonly names: () => readonly string[];
  readonly take: (back: KeptBox) => void;
  /** These went with a message that another window sent. */
  readonly drop: (ids: ReadonlySet<string>) => void;
}
const SHOWN = new Set<ShownBox>();

/**
 * What a message took out of a box, told to the browser's other windows: one that shows the same box heard its text go
 * (`ChatDraft.follow`) and kept the pictures, which went once more with the next message from there.
 */
let windows: BroadcastChannel | null = null;
function otherWindows(): BroadcastChannel | null {
  if (windows !== null || typeof BroadcastChannel === "undefined") return windows;
  windows = new BroadcastChannel(BOX_SENT);
  windows.onmessage = ({ data }: MessageEvent<readonly string[]>) => {
    const ids = new Set(data);
    for (const box of SHOWN) box.drop(ids);
  };
  return windows;
}
export const BOX_SENT = "omp-app:box-sent";

export function wentWithMessage(ids: ReadonlySet<string>): void {
  if (ids.size > 0) otherWindows()?.postMessage([...ids]);
}

export function showBox(box: ShownBox): () => void {
  otherWindows();
  SHOWN.add(box);
  return () => SHOWN.delete(box);
}

/** Gives a box back what a send of its took out: into the box on the screen, or into what is kept of it. */
export function giveBackTo(names: readonly string[], back: KeptBox): void {
  for (const box of SHOWN)
    if (box.names().some((name) => names.includes(name))) {
      box.take(back);
      return;
    }
  void keptBoxes().giveBack(names, back);
}
