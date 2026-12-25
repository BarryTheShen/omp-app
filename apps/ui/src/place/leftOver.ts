import { newChatText } from "../chat/drafts";
import { keptBoxes } from "../chat/keptBoxes";
import { newChatHome } from "../chat/unsent";

/** The first of these new chats' boxes that holds something: words, pictures or files. */
export async function firstWritten(boxes: readonly string[]): Promise<string | null> {
  for (const box of boxes) {
    if ((await newChatText(box)).trim() !== "") return box;
    const kept = await keptBoxes().load([newChatHome(box)]);
    if (kept !== undefined) return box;
  }
  return null;
}
