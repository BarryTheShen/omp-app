import type { SessionEntry } from "@oh-my-pi/pi-wire";
import { splitAppNotice } from "@omp-app/contracts";

/**
 * The text of one of your messages; null for every other entry, notices included: a message something else put into
 * the chat (`splitAppNotice`) is not yours to copy, edit, recall with Up or name the chat by.
 */
export function userText(entry: SessionEntry): string | null {
  if (entry.type !== "message" || entry.message.role !== "user") return null;
  const { content } = entry.message;
  const text =
    typeof content === "string"
      ? content
      : content
          .flatMap((block) => (block.type === "text" ? [block.text] : []))
          .join("\n")
          .trim();
  return splitAppNotice(text) === null ? text : null;
}
