import type { AppClient } from "@omp-app/client";
import { asSentence, WorkspaceFilesPort, WorkspaceRelativePath } from "@omp-app/contracts";
import { useEffect, useRef, useState } from "react";
import { sizeText } from "../panels/files/transfer";
import { type AttachedFile, MAX_FILE_BYTES } from "./attachedFiles";
import { type Attachment, MAX_IMAGE_BYTES, readImages } from "./attachments";
import { type BoxFolder, BoxUpload, beginUpload, endUpload, uploadOf } from "./boxUploads";
import { imageMarker, renumberImageMarkers } from "./imageMarkers";
import {
  EMPTY_BOX,
  joined,
  type KeptBox,
  keptBoxes,
  OTHER_CHAT,
  showBox,
  without,
} from "./keptBoxes";
import type { BoxText } from "./useBoxText";

const MB = 1024 * 1024;

/** Why a file larger than the server takes is not attached. */
export const tooLargeText = (name: string, size: number): string =>
  `Could not attach ${name}. Files can be up to ${MAX_FILE_BYTES / MB} MB, and this one is ${(size / MB).toFixed(1)} MB.`;

/** How long a message waits for what this device keeps of its box: a browser may not answer at all. */
const KEPT_WAIT_MS = 1_500;

/** What a message box holds beside its text: the pictures and files of the next message. */
export interface BoxFiles extends KeptBox {
  /** A picture is still being read, or a file still on its way up: a message sent now waits for it. */
  readonly busy: boolean;
  /**
   * What is kept of the box while that is still being read, for a moment after it opened: its text, which names the
   * pictures, stands there already, and a message sent then went without them. Null once they are in the box; it ends
   * with whether that box is still the one shown.
   */
  readonly coming: () => Promise<boolean> | null;
  /** What it holds now, for what comes seconds later. */
  readonly now: () => KeptBox & { readonly reading: boolean };
  readonly change: (next: (held: KeptBox) => KeptBox) => void;
  /**
   * Takes pasted, dropped or picked files: pictures go with the message, each named in the text at the caret by its
   * marker (`[Image #N, WxH]`, as omp's terminal names a pasted picture), so it can be pointed at; any other file is
   * uploaded to the folder of the box's chat.
   */
  readonly add: (given: readonly File[]) => void;
  /** Takes the `place`th picture out, and its marker out of the text: the later ones move down by one. */
  readonly removePicture: (place: number) => void;
  /** Takes a file out: an upload stops, and a file this box uploaded leaves the chat's folder too. */
  readonly removeFile: (file: AttachedFile) => void;
  /** The folder its files go to (`BoxFilesOptions.folder`). */
  readonly folder: BoxFolder | null;
  /** Sends a file that did not get there once more; null when this page does not have it any more. */
  readonly again: (file: AttachedFile) => (() => void) | null;
}

export interface BoxFilesOptions {
  readonly client: AppClient;
  readonly box: BoxText;
  /** Which box it is: another one takes what is kept of it from this device. */
  readonly keptAs: unknown;
  /** The names it is kept under now (`keptBoxes`). */
  readonly names: () => readonly string[];
  /** The folder its files go to; null: it takes pictures only. */
  readonly folder: BoxFolder | null;
  /** The most pictures one message takes. */
  readonly room?: number | undefined;
  readonly onProblem: (problem: string | null) => void;
  /** Pictures that were read with the box gone, or another one in its place: they go the way of what comes back. */
  readonly onLate: (pictures: readonly Attachment[]) => void;
  /** A picture or file did not get in: a message that waits for it is not sent without it. */
  readonly onStuck: () => void;
}

/** What is worth keeping of a box: how far an upload got is not. */
const worth = ({ pictures, files }: KeptBox): string =>
  JSON.stringify([
    pictures.map((picture) => picture.id),
    files.map((file) => ({ ...file, progress: file.progress === null })),
  ]);

export function useBoxFiles({
  client,
  box,
  keptAs,
  names,
  folder,
  room,
  onProblem,
  onLate,
  onStuck,
}: BoxFilesOptions): BoxFiles {
  const namesNow = useRef(names);
  namesNow.current = names;
  const [shown, setShown] = useState<KeptBox>(EMPTY_BOX);
  const held = useRef(shown);
  /** Pictures being read. */
  const [reading, setReading] = useState(0);
  const readingNow = useRef(0);
  const countReads = (by: 1 | -1): void => {
    readingNow.current += by;
    setReading(readingNow.current);
  };
  /** Done once what was kept of the box is in it again; only then is it written. */
  const back = useRef<Promise<void>>(Promise.resolve());
  const isBack = useRef(false);
  const isLate = useRef(false);
  const isShown = useRef(false);
  /** How many boxes it was before this one. */
  const before = useRef(0);

  const coming = (): Promise<boolean> | null => {
    if (isBack.current || isLate.current) return null;
    const own = namesNow.current();
    const late = new Promise<void>((done) => setTimeout(done, KEPT_WAIT_MS));
    return Promise.race([back.current, late]).then(() => {
      isLate.current = true;
      return isShown.current && namesNow.current().some((name) => own.includes(name));
    });
  };

  const change = (next: (held: KeptBox) => KeptBox): void => {
    const before = held.current;
    const after = next(before);
    if (after === before) return;
    held.current = after;
    setShown(after);
    if (isBack.current && worth(before) !== worth(after))
      void keptBoxes().keep(namesNow.current(), after);
  };
  /** The names of the box's other files, on their way beside `id`. */
  const othersThan = (id: string) => (): ReadonlySet<string> =>
    new Set(held.current.files.filter((each) => each.id !== id).map(({ name }) => name));
  /** An upload tells this box how far it is. */
  const follow = (id: string): void => {
    const upload = uploadOf(id);
    const take = (): void =>
      change(({ pictures, files }) => ({
        pictures,
        files: files.map((file) =>
          file.id === id && upload !== undefined ? { ...file, ...upload.state } : file,
        ),
      }));
    upload?.follow(() => {
      if (upload.state.failed !== undefined) onStuck();
      take();
    });
    // One that went on while the box was away: as far as it is by now.
    if (upload !== undefined) take();
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: once for the box, as it shows
  useEffect(() => {
    let active = true;
    isShown.current = true;
    back.current = keptBoxes()
      .load(names())
      .then((kept) => {
        if (!active) return;
        isBack.current = true;
        if (kept !== undefined) change((now) => joined(now, kept));
        for (const { id, failed } of held.current.files) {
          if (failed === OTHER_CHAT && folder !== null) uploadOf(id)?.goTo(folder, othersThan(id));
          follow(id);
        }
      });
    const gone = showBox({
      names: () => namesNow.current(),
      take: (given) => change((now) => joined(given, now)),
      drop: (ids) => change((now) => without(now, ids)),
    });
    return () => {
      active = false;
      isShown.current = false;
      before.current += 1;
      gone();
      for (const file of held.current.files) uploadOf(file.id)?.follow(null);
    };
  }, [keptAs]);

  const under = names();
  const keptUnder = useRef(under);
  // A chat's id is known a moment after its page: what the box held by then was kept as the new chat's alone, and gone
  // from it once a quick prompt began the chat and another one was looked at.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `under` is another array each time
  useEffect(() => {
    const left = keptUnder.current.filter((name) => !under.includes(name));
    keptUnder.current = under;
    const { pictures, files } = held.current;
    if (!isBack.current || pictures.length + files.length === 0) return;
    void keptBoxes().keep(under, held.current);
    if (left.length > 0) void keptBoxes().keep(left, EMPTY_BOX);
  }, [under.join("\n")]);

  /** Uploads a file to the chat's folder; its chip shows how far it got, then its size. */
  const upload = (file: File, to: BoxFolder): void => {
    if (file.size > MAX_FILE_BYTES) {
      onProblem(tooLargeText(file.name === "" ? "The pasted file" : file.name, file.size));
      return;
    }
    const id = crypto.randomUUID();
    const goes = new BoxUpload(client, file, to, othersThan(id));
    const chip = { id, size: sizeText(file.size), own: true, ...goes.state };
    change((now) => ({ ...now, files: [...now.files, chip] }));
    beginUpload(id, goes);
    follow(id);
  };

  const add = (given: readonly File[]): void => {
    onProblem(null);
    countReads(1);
    const own = before.current;
    void (async () => {
      await back.current;
      const { pictures } = held.current;
      const { added, others } = await readImages(
        given,
        pictures.reduce((sum, { bytes }) => sum + bytes, 0),
        room === undefined ? undefined : room - pictures.length,
      );
      if (added.length > 0 && before.current !== own) onLate(added);
      else if (added.length > 0) {
        const first = held.current.pictures.length + 1;
        change((now) => ({ ...now, pictures: [...now.pictures, ...added] }));
        const markers = added.map((picture, index) => imageMarker(first + index, picture.size));
        const before = box.now().slice(0, box.field.current?.selectionStart ?? 0);
        box.insert(`${before === "" || /\s$/.test(before) ? "" : " "}${markers.join(" ")} `);
      }
      if (folder !== null) for (const file of others) upload(file, folder);
      else if (others.length > 0)
        onProblem(
          `Could not add ${others.map((file) => file.name || "a file").join(", ")}. Images must be PNG, JPEG, GIF or WebP, up to ${MAX_IMAGE_BYTES / MB} MB per message.`,
        );
    })()
      .catch((failure: unknown) => {
        onStuck();
        onProblem(
          `Could not load the file. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
        );
      })
      .finally(() => countReads(-1));
  };

  return {
    ...shown,
    folder,
    busy:
      reading > 0 ||
      shown.files.some((file) => file.progress !== null && file.failed === undefined),
    coming,
    now: () => ({ ...held.current, reading: readingNow.current > 0 }),
    change,
    add,
    removePicture: (place) => {
      change((now) => ({ ...now, pictures: now.pictures.filter((_, index) => index !== place) }));
      const gone = place + 1;
      box.change(
        renumberImageMarkers(box.now(), (n) => (n === gone ? null : n > gone ? n - 1 : n)),
      );
    },
    removeFile: (file) => {
      endUpload(file.id);
      change((now) => ({ ...now, files: now.files.filter((each) => each.id !== file.id) }));
      if (file.own && file.progress === null && folder !== null)
        void folder()
          .then((from) =>
            client
              .port(WorkspaceFilesPort)
              .trash({ folder: from, path: WorkspaceRelativePath.parse(file.name) }),
          )
          .catch(() => undefined);
    },
    again: (file) => {
      const upload = uploadOf(file.id);
      return upload === undefined ? null : () => upload.start();
    },
  };
}
