/**
 * Messages that come back to a chat's box: Edit's, a queued one taken back, what Stop took out of the queue, one that
 * did not go. On a bad line that can be long after the tap, with the person in another chat by then; the box was gone,
 * and the words and pictures with it. They go into the chat's box when it is on screen, whichever screen of the chat
 * that is, else to what is kept of it (`ChatDraft`, `boxAttachments`), where its next opening finds them.
 */
import type { AppClient } from "@omp-app/client";
import { splitAttached, type ThreadId } from "@omp-app/contracts";
import type { ChatHostImage } from "@omp-app/contracts/chat-host";
import { ChatDraft } from "../../ui/src/chat/drafts";
import { renumberImageMarkers } from "../../ui/src/chat/imageMarkers";
import { typedOf } from "../../ui/src/chat/mentionLabels";
import { type Attached, boxAttachments, fileChip, pictureChip } from "./boxAttachments";
import { spokenAt } from "./spoken";

export interface Returned {
  readonly text: string;
  readonly images?: readonly ChatHostImage[] | undefined;
  /** What was attached to it, when it never left the phone: its pictures and files, in place of `images`. */
  readonly attached?: readonly Attached[];
}

/** The chat a message belongs to: its id, and where its box's attachments are kept (`NativeChat.box`). */
export interface BoxOwner {
  readonly threadId: ThreadId | null;
  readonly box: string;
}

/**
 * A message in front of what a box holds: what was typed of it (`typedOf`) and the box's text, the markers of the box's own
 * pictures moved up behind the message's, and the chips that come back with it.
 */
export function inFront(
  { text, images = [], attached = images.map(pictureChip) }: Returned,
  held: string,
): { readonly text: string; readonly attached: readonly Attached[] } {
  const pictures = attached.filter(({ kind }) => kind === "image").length;
  const rest = renumberImageMarkers(held, (n) => n + pictures);
  // Its files stood in the box as the lines the message has for omp.
  const { text: typed, files } = splitAttached(typedOf(text));
  return {
    text: held.trim() === "" ? typed : typed === "" ? rest : `${typed}\n\n${rest}`,
    attached: [...attached, ...files.map(fileChip)],
  };
}

/**
 * A chat's box on screen: `take` puts messages in front of what it holds, `hear` puts what was said in at the caret (and
 * sends it).
 */
export interface BoxOnScreen {
  readonly chat: BoxOwner;
  readonly take: (message: Returned) => void;
  readonly hear: (words: string, send: boolean) => void;
}
const onScreen = new Set<BoxOnScreen>();

export function showsBox(box: BoxOnScreen): () => void {
  onScreen.add(box);
  return () => void onScreen.delete(box);
}

const boxOf = (chat: BoxOwner): BoxOnScreen | undefined =>
  [...onScreen].find(
    (box) =>
      box.chat === chat ||
      box.chat.box === chat.box ||
      (chat.threadId !== null && box.chat.threadId === chat.threadId),
  );

/**
 * A new chat's is under its box's name alone until something was said in it, an id or not: `box` is the id from then on.
 * (Under its id may stand what New chat had before it was sent from the next one.)
 */
const draftOf = (client: AppClient, { threadId, box }: BoxOwner): ChatDraft =>
  threadId === box ? new ChatDraft(client, threadId) : ChatDraft.forNewChat(client, box);

/**
 * Puts what was said into the box it was recorded for, or after what is kept of it once the person left its chat: false
 * then, and nothing is sent.
 */
export async function saidTo(
  client: AppClient,
  chat: BoxOwner,
  words: string,
  send: boolean,
): Promise<boolean> {
  const shown = boxOf(chat);
  if (shown !== undefined) {
    shown.hear(words, send);
    return true;
  }
  const draft = draftOf(client, chat);
  const held = await draft.load();
  const next = spokenAt(held, held.length, words).text;
  if (next !== held) draft.change(next);
  draft.dispose();
  return false;
}

/** Puts `messages` back into the chat's box, in their order. */
export async function backToBox(
  client: AppClient,
  chat: BoxOwner,
  messages: readonly Returned[],
): Promise<void> {
  if (messages.length === 0) return;
  // Each in front of what is there: the last one first.
  const from = [...messages].reverse();
  const shown = boxOf(chat);
  if (shown !== undefined) {
    for (const message of from) shown.take(message);
    return;
  }
  const draft = draftOf(client, chat);
  const held = await draft.load();
  // Its chat was opened again while the server said what it holds.
  const since = boxOf(chat);
  if (since === undefined) {
    let text = held;
    for (const message of from) {
      const back = inFront(message, text);
      text = back.text;
      boxAttachments.change(chat.box, (now) => [...back.attached, ...now]);
    }
    draft.change(text);
  } else for (const message of from) since.take(message);
  draft.dispose();
}
