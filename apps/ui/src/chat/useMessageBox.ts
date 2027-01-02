import type { AppClient } from "@omp-app/client";
import { asSentence, expandMentions, withAttached } from "@omp-app/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import type { AttachedFile } from "./attachedFiles";
import type { Attachment } from "./attachments";
import type { BoxFolder } from "./boxUploads";
import { endUpload } from "./boxUploads";
import { compactImageMarkers, imageMarker, renumberImageMarkers } from "./imageMarkers";
import { giveBackTo, type KeptBox, wentWithMessage, without } from "./keptBoxes";
import { withRestored } from "./restored";
import { type BoxFiles, useBoxFiles } from "./useBoxFiles";
import { type BoxText, useBoxText } from "./useBoxText";
import { usePicturesAhead } from "./usePicturesAhead";

/** Enter, or Ctrl+Enter, which queues a follow-up while omp works. */
export type SendMode = "auto" | "followUp";

/** What a press of Send takes along. */
export interface Outgoing {
  /** The text, its markers numbered as the pictures it takes, and each mention's label as its link. */
  readonly text: string;
  /** Only the pictures the text still names (one that names none takes them all), as omp's terminal sends them. */
  readonly pictures: readonly Attachment[];
  readonly files: readonly AttachedFile[];
  /** The text with the paragraph that names the files by their `local://` addresses (#2830). */
  readonly message: string;
  /** The text as it was typed. */
  readonly typed: string;
  /**
   * Takes it out of the box, which is the person's again at once: over a slow link the answer can take many seconds, and
   * a box still holding the message looked unsent. With `textOnly` the pictures and files stay for the next message.
   */
  readonly take: (textOnly?: boolean) => void;
  /** Puts what was taken back, before anything typed or added since: it was not sent. */
  readonly back: () => void;
}

export interface MessageBoxState {
  readonly client: AppClient;
  readonly text: BoxText;
  readonly files: BoxFiles;
  /** Whether files go with a message too, not pictures alone. */
  readonly takesFiles: boolean;
  /** Something to send: text, a picture or a file. */
  readonly typed: boolean;
  readonly problem: string | null;
  readonly setProblem: (problem: string | null) => void;
  readonly send: (mode: SendMode) => void;
  /** Sends what the box holds once nothing holds it up any more. */
  readonly sendOnce: (mode: SendMode) => void;
  /** What a message that was sent waits for; null while none waits. */
  readonly waitsFor: string | null;
  /** Whether the phone's ＋ sheet is open (`PlusMenu`). */
  readonly plusOpen: boolean;
  readonly setPlusOpen: (open: boolean) => void;
}

export interface MessageBoxOptions {
  readonly client: AppClient;
  readonly text: string;
  readonly onText: (next: string) => void;
  /**
   * Puts a text that was not sent, and that so many pictures come back with, in front of what the box holds by then;
   * absent: into the box itself, which is there as long as its owner.
   */
  readonly giveBack?: ((typed: string, pictures: number) => void) | undefined;
  readonly links: Map<string, string>;
  /** The text as its owner has it once this box is gone, and another one of its chat may be shown. */
  readonly kept?: (() => string) | undefined;
  readonly keptAs: unknown;
  readonly names: () => readonly string[];
  readonly folder: BoxFolder | null;
  readonly room?: number | undefined;
  /** Nothing goes: its chat could not be opened. */
  readonly closed?: boolean;
  /** Its chat does not take everything yet (it starts): what `takesEarly` turns down waits in the box. */
  readonly starting?: boolean;
  readonly takesEarly?: (text: string) => boolean;
  readonly onSend: (out: Outgoing, mode: SendMode) => void;
}

/**
 * A message box: a chat's, a Workbench thread's, and Workbench's own. Its text, the pictures and files that go with it,
 * and what a press of Send takes along; `MessageBox` draws it. What only one kind of box does with a message
 * (commands, a queue, a thread's title) is its owner's, in `onSend`.
 */
export function useMessageBox({
  client,
  text: shown,
  onText,
  giveBack,
  links,
  kept,
  keptAs,
  names,
  folder,
  room,
  closed = false,
  starting = false,
  takesEarly = () => false,
  onSend,
}: MessageBoxOptions): MessageBoxState {
  const [problem, setProblem] = useState<string | null>(null);
  const [waiting, setWaiting] = useState<SendMode | null>(null);
  const [plusOpen, setPlusOpen] = useState(false);
  const text = useBoxText(shown, onText, links, kept);
  /** Puts them in front of what the box holds by now, on the screen or not. */
  const comesBack = (typed: string, { pictures, files }: KeptBox): void => {
    // What was added since follows the pictures that come back, and the markers typed since move along with them.
    const count = pictures.length;
    if (giveBack !== undefined) giveBack(typed, count);
    else
      text.change(
        withRestored(
          [typed],
          renumberImageMarkers(text.now(), (n) => n + count),
        ),
      );
    if (count > 0 || files.length > 0) giveBackTo(names(), { pictures, files });
  };
  const files = useBoxFiles({
    client,
    box: text,
    keptAs,
    names,
    folder,
    room,
    onProblem: setProblem,
    onLate: (pictures) =>
      comesBack(pictures.map(({ size }, at) => imageMarker(at + 1, size)).join(" "), {
        pictures,
        files: [],
      }),
    onStuck: () => setWaiting(null),
  });
  usePicturesAhead(
    client,
    useMemo(() => files.pictures.map(({ image }) => image), [files.pictures]),
  );

  const send = (mode: SendMode): void => {
    const coming = text.now().trim() === "" ? null : files.coming();
    if (coming !== null) {
      void coming.then((isThere) => isThere && sendNow.current(mode));
      return;
    }
    const typed = text.now();
    const held = files.now();
    const compacted = compactImageMarkers(
      expandMentions(typed.trim(), links),
      held.pictures.length,
    );
    const pictures = compacted.keep.flatMap((place) => held.pictures[place] ?? []);
    if (
      compacted.text === "" &&
      pictures.length === 0 &&
      held.files.length === 0 &&
      !held.reading
    ) {
      // Emptied while it waited: what is added next does not go by itself.
      setWaiting(null);
      return;
    }
    const missing = held.files.find((file) => file.failed !== undefined);
    if (missing !== undefined) {
      setProblem(`${missing.name} is not uploaded. ${asSentence(missing.failed ?? "")}`);
      return;
    }
    if (closed) return;
    if (
      (starting && !takesEarly(compacted.text)) ||
      held.reading ||
      held.files.some((file) => file.progress !== null)
    ) {
      setWaiting(mode);
      return;
    }
    setWaiting(null);
    const mentions = [...text.fileMentions];
    let taken = { pictures: held.pictures, files: held.files };
    onSend(
      {
        text: compacted.text,
        pictures,
        files: held.files,
        message: withAttached(compacted.text, held.files),
        typed,
        take: (textOnly = false) => {
          text.change("");
          if (textOnly) {
            taken = { pictures: [], files: [] };
            return;
          }
          const gone = new Set([...held.pictures, ...held.files].map((each) => each.id));
          files.change((now) => without(now, gone));
          wentWithMessage(gone);
          for (const file of held.files) endUpload(file.id);
        },
        back: () => {
          comesBack(typed, taken);
          for (const mention of mentions) text.fileMentions.add(mention);
        },
      },
      mode,
    );
  };
  const sendNow = useRef(send);
  sendNow.current = send;
  // biome-ignore lint/correctness/useExhaustiveDependencies: sends once, when the chat is ready and the files are up
  useEffect(() => {
    if (!starting && !files.busy && waiting !== null) send(waiting);
  }, [starting, files.busy, waiting]);

  return {
    client,
    text,
    files,
    takesFiles: folder !== null,
    typed: shown.trim() !== "" || files.pictures.length > 0 || files.files.length > 0,
    problem,
    setProblem,
    send,
    sendOnce: setWaiting,
    waitsFor:
      waiting === null
        ? null
        : starting
          ? "Sends when the chat is open"
          : files.busy
            ? "Sends when the files are uploaded"
            : null,
    plusOpen,
    setPlusOpen,
  };
}
