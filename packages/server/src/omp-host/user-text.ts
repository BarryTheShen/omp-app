import { richTextToPlainCopy } from "@oh-my-pi/pi-coding-agent/atoms/format";
import { isRecord } from "@oh-my-pi/pi-utils";

/**
 * A person's message as the app shows it. When Hide Secrets is on, omp reads a saved secret's placeholder typed into a
 * message (`$$NAME_SUFFIX$$`) into a chip of the message's `richText` (`{type: "secret", id: "", ref}`) and keeps its
 * text as the chip's plain copy, which for such a chip is empty (`richTextToPlainCopy`): the AI still gets the
 * placeholder, but the saved text read "is the key" where the person wrote "$$APIKEY_…$$ is the key". The text is given
 * back with each such chip as its placeholder, which the app draws as a lock and the secret's name. Any other message,
 * or one without such a chip, is returned as it is.
 */
export function withSecretPlaceholders<Message>(message: Message): Message {
  if (!isRecord(message) || message.role !== "user" || !hasSecretRef(message.richText))
    return message;
  const text = richTextToPlainCopy(
    withRefs(message.richText) as Parameters<typeof richTextToPlainCopy>[0],
  );
  const content = message.content;
  if (typeof content === "string") return { ...message, content: text };
  if (!Array.isArray(content)) return message;
  const first = content.findIndex((block) => isRecord(block) && block.type === "text");
  const others = content.filter((block) => !(isRecord(block) && block.type === "text"));
  const at =
    first < 0
      ? 0
      : content.slice(0, first).filter((block) => !(isRecord(block) && block.type === "text"))
          .length;
  return {
    ...message,
    content: [...others.slice(0, at), { type: "text", text }, ...others.slice(at)],
  };
}

function isSecretRef(part: unknown): part is { type: "secret"; ref: string } {
  return isRecord(part) && part.type === "secret" && !part.id && typeof part.ref === "string";
}

function hasSecretRef(rich: unknown): boolean {
  if (Array.isArray(rich)) return rich.some(hasSecretRef);
  if (isSecretRef(rich)) return true;
  return isRecord(rich) && rich.type === "paste" && hasSecretRef(rich.content);
}

function withRefs(rich: unknown): unknown {
  if (Array.isArray(rich)) return rich.map(withRefs);
  if (isSecretRef(rich)) return `$$${rich.ref}$$`;
  if (isRecord(rich) && rich.type === "paste") return { ...rich, content: withRefs(rich.content) };
  return rich;
}
