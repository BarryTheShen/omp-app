import { expandMentions, splitAttached } from "@omp-app/contracts";
import type { ChatHostImage } from "@omp-app/contracts/chat-host";
import { asAttachedFile } from "./attachedFiles";
import { asAttachment } from "./attachments";
import type { ChatDraft } from "./drafts";
import { renumberImageMarkers } from "./imageMarkers";
import { giveBackTo } from "./keptBoxes";
import { shortenMentions, typedOf } from "./mentionLabels";
import { withRestored } from "./restored";
import type { ChatStore } from "./store";

/** The chat whose box a message comes back to (`ChatController`). */
interface BoxOwner {
  readonly store: Pick<ChatStore, "handBack">;
  readonly draft: ChatDraft;
  readonly boxNames: readonly string[];
}

/**
 * Messages that come back to a chat's box (Edit's, a queued one taken back, what Stop took out of the queue) once the box
 * they were asked in is gone: over a slow line that is seconds after the press, with another chat shown by then. They go
 * into the chat's box when it is on the screen again, else in front of what is kept of it, where it finds them.
 */
export function backToBox(
  chat: BoxOwner,
  messages: readonly { readonly text: string; readonly images?: readonly ChatHostImage[] }[],
): void {
  const { store, draft, boxNames } = chat;
  // Each in front of what is there: the last one first.
  for (const { text, images = [] } of [...messages].reverse()) {
    if (store.handBack({ text, images })) continue;
    const part = splitAttached(typedOf(text));
    // With its mentions as links, as the message has them: what the box holds already is not put in twice.
    const held = renumberImageMarkers(
      expandMentions(draft.shown, draft.links),
      (n) => n + images.length,
    );
    draft.change(shortenMentions(withRestored([part.text], held), 0, draft.links).text);
    if (images.length + part.files.length > 0)
      giveBackTo(boxNames, {
        pictures: images.map(asAttachment),
        files: part.files.map(asAttachedFile),
      });
  }
}
