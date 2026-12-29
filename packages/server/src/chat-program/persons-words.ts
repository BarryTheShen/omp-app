import { splitAppNotice, splitAttached, splitHostContext } from "@omp-app/contracts";
import type { AssistantMessage, UserMessage } from "@omp-app/contracts/chat";

/** What a message in the chat says, without its pictures and tool calls. */
export const textOf = ({ content }: UserMessage | AssistantMessage): string =>
  typeof content === "string"
    ? content
    : content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");

/** What the person typed of a message, without what the app added to it; null for a program's notice. */
export const personsWords = (text: string): string | null =>
  splitAppNotice(text) === null ? splitAttached(splitHostContext(text).text).text.trim() : null;
