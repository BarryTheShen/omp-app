/**
 * The pictures and files in each chat's message box, kept as its text is (`ChatDraft`): on screen while the person looks
 * at other chats, and on the phone for when iOS ends the app. They lived in the box alone before, and were gone with it
 * while the text still named them (`[Image #1, 800x600]`). A folder a box under `Documents/draft-attachments/`: each
 * picture's own file, written once, and `list.json`; it goes with the last of them.
 */
import type { FolderPath, SentFile } from "@omp-app/contracts";
import type { ChatHostImage } from "@omp-app/contracts/chat-host";
import { Directory, File, Paths } from "expo-file-system";
import type { PickedImage } from "./attachments";
import { readWhole, writeWhole } from "./wholeFile";

export interface AttachedFile {
  readonly kind: "file";
  readonly key: string;
  /** The picked file on the phone, for sending it again; iOS clears it away some day. */
  readonly uri: string;
  /** The chat's folder, once the server named it. */
  readonly folder: FolderPath | null;
  /** The name in the chat's folder (another one when the folder held it). */
  readonly name: string;
  readonly size: number;
  /** Its size as the message it came back with says it, which is all that is known of it then. */
  readonly said?: string;
  readonly sent: number;
  readonly done: boolean;
  readonly failed: string | null;
}
export interface AttachedImage {
  readonly kind: "image";
  readonly key: string;
  readonly picked: PickedImage;
}
export type Attached = AttachedImage | AttachedFile;

/**
 * The box of a new chat until its first message is sent: the phone shows one at a time, as its text is kept. New chats
 * side by side on an iPad each have a name of their own (`freeHome`), the first of them this one.
 */
export const NEW_CHAT_BOX = "phone";

let made = 0;
/** A name for an attachment, which its file on the phone has too: another one after each start of the app. */
export const attachedKey = (): string => `${Date.now().toString(36)}-${++made}`;

/** A message's picture, a chip of the box again. */
export const pictureChip = (image: ChatHostImage): AttachedImage => ({
  kind: "image",
  key: attachedKey(),
  picked: { image, uri: `data:${image.mimeType};base64,${image.data}` },
});

/** The file of a message that came back, a chip of the box again: it is in the chat's folder already, and stays there. */
export const fileChip = ({ name, size }: SentFile): AttachedFile => ({
  kind: "file",
  key: attachedKey(),
  uri: "",
  folder: null,
  name,
  size: 0,
  said: size,
  sent: 0,
  done: true,
  failed: null,
});

/** An attachment as `list.json` holds it: a picture's bytes are in a file of its own. */
type Listed =
  | {
      readonly kind: "image";
      readonly key: string;
      readonly mimeType: string;
      readonly size?: PickedImage["size"];
    }
  | Omit<AttachedFile, "sent">;

const LIST = "list.json";
const NONE: readonly Attached[] = [];
const folderOf = (box: string): Directory =>
  new Directory(Paths.document, "draft-attachments", encodeURIComponent(box));

function listed(item: Attached): Listed {
  if (item.kind === "image") {
    const { image, size } = item.picked;
    return {
      kind: "image",
      key: item.key,
      mimeType: image.mimeType,
      ...(size === undefined ? {} : { size }),
    };
  }
  const { sent: _, ...file } = item;
  return file;
}

function read(box: string): readonly Attached[] {
  try {
    const folder = folderOf(box);
    const list = readWhole(new File(folder, LIST));
    if (list === null) return NONE;
    return (JSON.parse(list) as Listed[]).flatMap((item): Attached[] => {
      if (item.kind === "file") {
        // Its upload ended with the app.
        const failed = item.done
          ? null
          : (item.failed ?? "The app was closed before the file was sent.");
        return [{ ...item, sent: item.done ? item.size : 0, failed }];
      }
      const file = new File(folder, item.key);
      if (!file.exists) return [];
      const image: ChatHostImage = {
        type: "image",
        data: file.base64Sync(),
        mimeType: item.mimeType,
      };
      const { size } = item;
      const picked = { image, uri: file.uri, ...(size === undefined ? {} : { size }) };
      return [{ kind: "image", key: item.key, picked }];
    });
  } catch {
    // Not readable any more: the box begins without them.
    return NONE;
  }
}

export class BoxAttachments {
  readonly #lists = new Map<string, readonly Attached[]>();
  readonly #listeners = new Set<() => void>();
  /** The writes, one after the other. */
  #written: Promise<void> = Promise.resolve();

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** What is attached in a box; the same list until it changes. */
  of(box: string): readonly Attached[] {
    let list = this.#lists.get(box);
    if (list === undefined) {
      list = read(box);
      this.#lists.set(box, list);
    }
    return list;
  }

  change(box: string, next: (now: readonly Attached[]) => readonly Attached[]): void {
    const before = this.of(box);
    const list = next(before);
    if (list === before) return;
    this.#lists.set(box, list);
    // An upload's progress alone is not worth a write.
    const kept = (some: readonly Attached[]): string => JSON.stringify(some.map(listed));
    if (kept(list) !== kept(before)) this.#keep(box);
    for (const listener of this.#listeners) listener();
  }

  /** How a file's upload goes, whichever box holds it by now (a new chat's gets another once it has an id). */
  uploaded(key: string, now: Partial<AttachedFile>): void {
    for (const [box, list] of this.#lists)
      if (list.some((item) => item.key === key))
        this.change(box, (items) =>
          items.map((item) =>
            item.key === key && item.kind === "file" ? { ...item, ...now } : item,
          ),
        );
  }

  /**
   * A new chat begins with what was left in the last one's box, as its text does. The files went up into that chat's
   * folder, where this one does not look for them: these are to be sent again, into its own (`sendEach`).
   */
  beginNewChat(box: string = NEW_CHAT_BOX): readonly AttachedFile[] {
    const files: AttachedFile[] = [];
    this.change(box, (now) => {
      const next = now.map((item) => {
        if (item.kind !== "file") return item;
        const again = { ...item, folder: null, sent: 0, done: false, failed: null };
        files.push(again);
        return again;
      });
      return files.length === 0 ? now : next;
    });
    return files;
  }

  /** A chat's box is found under another name from now on: a new chat has its id. */
  move(from: string, to: string): void {
    const items = this.of(from);
    if (items.length === 0) return;
    this.change(to, (now) => [...items, ...now]);
    this.change(from, () => NONE);
  }

  /** Once what is attached is on the phone. */
  whenKept(): Promise<void> {
    return this.#written;
  }

  #keep(box: string): void {
    this.#written = this.#written
      .then(() => this.#write(box))
      // No room on the phone: they stay for as long as the app runs.
      .catch(() => undefined);
  }

  async #write(box: string): Promise<void> {
    const items = this.of(box);
    const folder = folderOf(box);
    if (items.length === 0) {
      if (folder.exists) folder.delete();
      return;
    }
    if (!folder.exists) folder.create({ intermediates: true });
    for (const item of items) {
      if (item.kind !== "image") continue;
      const file = new File(folder, item.key);
      if (!file.exists) await file.write(item.picked.image.data, { encoding: "base64" });
    }
    await writeWhole(new File(folder, LIST), JSON.stringify(items.map(listed)));
    const held = new Set([LIST, ...items.map((item) => item.key)]);
    for (const entry of folder.list()) if (!held.has(entry.name)) entry.delete();
  }
}

export const boxAttachments = new BoxAttachments();
