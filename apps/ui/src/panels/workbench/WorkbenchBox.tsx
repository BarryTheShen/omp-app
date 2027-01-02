import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  splitAttached,
  type ThreadId,
  WORK_THREAD_IMAGES_MAX,
  type WorkDraftKey,
} from "@omp-app/contracts";
import { type ReactNode, useRef, useState } from "react";
import { asAttachedFile } from "../../chat/attachedFiles";
import { asAttachment } from "../../chat/attachments";
import type { ChatController } from "../../chat/controller";
import { chatHas } from "../../chat/harness";
import { giveBackTo, keptBoxes } from "../../chat/keptBoxes";
import { MessageBox, SendKey } from "../../chat/MessageBox";
import { type Outgoing, useMessageBox } from "../../chat/useMessageBox";
import { isPhone } from "../../phone";
import { AddSecretToggle } from "../../secrets/secrets";
import type { VoicePlace } from "../../voice/place";
import { homeOf, keepAttachedIn, useKeptText } from "./kept";
import { chatFolder } from "./messages";

// A thread's box keeps its pictures and files as a chat's does (`keptBoxes`), under the name its text is kept under.
keepAttachedIn({
  rename: (from, to) => void keptBoxes().rename(from, to),
  giveBack: ({ box, text, images }) => {
    const { text: words, files } = splitAttached(text);
    giveBackTo([homeOf(box)], {
      pictures: images.map((image, index) => asAttachment({ type: "image", ...image }, index)),
      files: files.map(asAttachedFile),
    });
    return words;
  },
});

/** A quick prompt goes as a message of its own: what is in the box stays there. */
const promptOf = (prompt: string): Outgoing => ({
  text: prompt,
  pictures: [],
  files: [],
  message: prompt,
  typed: prompt,
  take: () => undefined,
  back: () => undefined,
});

/**
 * The message box of a thread, and the one at the foot of a chat's Workbench: a chat's (`MessageBox`), for a chat that
 * need not be open here. Its text, pictures and files are kept until they are sent; the files go into the folder of the
 * chat that gets the message. What is sent leaves the box at once, as in a chat: on a slow link the server's answer can
 * take many seconds, and a box still holding the message looked unsent (Dec 19, on a cross-border link). What fails
 * comes back, in front of anything typed since.
 */
export function WorkbenchBox({
  client,
  kept,
  to,
  place,
  label,
  placeholder,
  sendLabel = "Send",
  hint,
  autoFocus = false,
  menuOf,
  sent,
  onSend,
}: {
  readonly client: AppClient;
  /** What it is kept under: `compose:<chat>` for Workbench's own box, `reply:<thread>` for a thread's. */
  readonly kept: WorkDraftKey;
  /** The chat that gets its messages; null: there is none, and it takes no files. */
  readonly to: ThreadId | null;
  /** Which box it is, for a recording begun in it. */
  readonly place: VoicePlace;
  readonly label: string;
  readonly placeholder: string;
  readonly sendLabel?: string;
  /** A short word on the box's foot (what Enter does), by how many of its sends are on their way. */
  readonly hint: (sending: number) => string | null;
  /** The box takes the keys when it appears. */
  readonly autoFocus?: boolean;
  /** The chat whose files and extensions `@` offers, while it is open here; none: only the other chats, by `to`. */
  readonly menuOf: ChatController | null;
  /** What the person wrote here before, oldest first (⚡'s Sent); null where each message opens a thread. */
  readonly sent: readonly string[] | null;
  /** Sends a message; `isFree` says whether nothing was typed, added or sent here since. */
  readonly onSend: (out: Outgoing, isFree: () => boolean) => Promise<unknown>;
}): ReactNode {
  const [text, setText, giveBack, links] = useKeptText(client, kept);
  const [secret] = useState(() => new AddSecretToggle());
  /** The sends under way: the box is the person's again meanwhile, for the next one too. */
  const onTheirWay = useRef(0);
  const [sending, setSending] = useState(0);
  const countSends = (by: 1 | -1): void => {
    onTheirWay.current += by;
    setSending(onTheirWay.current);
  };
  const box = useMessageBox({
    client,
    text,
    onText: setText,
    giveBack,
    links,
    keptAs: client,
    names: () => [homeOf(kept)],
    folder: chatFolder(client, to) ?? null,
    room: WORK_THREAD_IMAGES_MAX,
    onSend: (out) => send(out),
  });
  const isFree = (): boolean => {
    const { pictures, files, reading } = box.files.now();
    const attached = pictures.length > 0 || files.length > 0 || reading;
    return onTheirWay.current === 1 && !attached && box.text.now().trim() === "";
  };
  const send = (out: Outgoing): void => {
    out.take();
    countSends(1);
    box.setProblem(null);
    onSend(out, isFree)
      .catch((failure: unknown) => {
        out.back();
        box.setProblem(
          `Could not send the message. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
        );
      })
      .finally(() => countSends(-1));
    // On a computer the box keeps the keys for the next words; a phone's keyboard goes down after a send.
    if (!isPhone()) box.text.field.current?.focus({ preventScroll: true });
  };
  /** A message is on its way and the box is empty: the key says so. */
  const waiting = sending > 0 && !box.typed;
  return (
    <div>
      <MessageBox
        box={box}
        place={place}
        menuOf={menuOf}
        mentionsOnly
        to={to}
        namesChats={to !== null}
        label={label}
        placeholder={placeholder}
        autoFocus={autoFocus}
        hint={hint(sending)}
        sendKey={
          <SendKey
            label={sendLabel}
            {...(waiting ? { hint: "Sending…" } : {})}
            turning={waiting}
            disabled={!box.typed}
          />
        }
        secret={chatHas(client, to, "secrets") ? secret : null}
        quick={{ where: "thread", history: sent, onSend: (prompt) => send(promptOf(prompt)) }}
      />
    </div>
  );
}
