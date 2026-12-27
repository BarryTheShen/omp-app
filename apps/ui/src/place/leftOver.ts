import { newChatText } from "../chat/drafts";
import { keptBoxes } from "../chat/keptBoxes";
import { newChatHome, unsentMessages } from "../chat/unsent";

/**
 * The first of these new chats' boxes that holds something: words, pictures or files. Not one whose first message is on
 * its way: what is in its box is that chat's next message.
 */
export async function firstWritten(boxes: readonly string[]): Promise<string | null> {
  for (const box of boxes) {
    if ((await unsentMessages.of(newChatHome(box))).length > 0) continue;
    if ((await newChatText(box)).trim() !== "") return box;
    const kept = await keptBoxes().load([newChatHome(box)]);
    if (kept !== undefined) return box;
  }
  return null;
}
