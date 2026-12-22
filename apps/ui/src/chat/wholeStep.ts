import type { SessionEntry } from "@oh-my-pi/pi-wire";
import type { ReadEntry, ReadStep } from "../vendor/collab-web/lib/whole";
import type { ToolResultLike } from "../vendor/collab-web/tool-render/types";

/** The message of the entry `id`, read whole. */
async function wholeMessage(
  read: ReadEntry,
  id: string | undefined,
): Promise<{ readonly content?: unknown } | undefined> {
  if (id === undefined) return undefined;
  return (await read(id))?.message as { readonly content?: unknown } | undefined;
}

/**
 * Reads a step whole for an opened card (`WholeStepContext`): its call from the reply that made it and its result from
 * the result's own entry, both among the chat's entries of its file (`entries`), each read whole with `read`.
 */
export function readStep(entries: () => readonly SessionEntry[], read: ReadEntry): ReadStep {
  return {
    args: async (toolCallId) => {
      const isCall = (part: unknown): boolean =>
        (part as { type?: unknown }).type === "toolCall" &&
        (part as { id?: unknown }).id === toolCallId;
      const reply = entries().find(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "assistant" &&
          entry.message.content.some(isCall),
      );
      const whole = await wholeMessage(read, reply?.id);
      const call = Array.isArray(whole?.content) ? whole.content.find(isCall) : undefined;
      return (call as { readonly arguments?: unknown } | undefined)?.arguments;
    },
    result: async (toolCallId) => {
      const result = entries().find(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          entry.message.toolCallId === toolCallId,
      );
      return (await wholeMessage(read, result?.id)) as ToolResultLike | undefined;
    },
  };
}
