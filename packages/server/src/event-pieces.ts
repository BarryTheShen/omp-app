/** What a chat's frames carry, read without their types: the frames of every stream pass here. */
export type Json = Record<string, unknown>;

export const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The omp event in a chat's frame; undefined for any other payload. */
export function eventOf(payload: unknown): Json | undefined {
  return isObject(payload) && isObject(payload.event) ? payload.event : undefined;
}

/** Whether a `message_update` carries the message so far, not only its increment. */
export const isWhole = (update: Json): boolean =>
  isObject(update.message) && "content" in update.message;

/**
 * Two updates of a streamed message as one, when the second only goes on with the text, the thinking or the call's
 * arguments of the first; undefined for any other two events.
 */
export function joinedUpdate(before: Json, after: Json): Json | undefined {
  if (before.type !== "message_update" || after.type !== "message_update") return undefined;
  if (after.messageId !== before.messageId || isWhole(after) !== isWhole(before)) return undefined;
  const first = before.assistantMessageEvent;
  const second = after.assistantMessageEvent;
  if (
    !isObject(first) ||
    !isObject(second) ||
    first.type !== second.type ||
    first.contentIndex !== second.contentIndex ||
    typeof first.delta !== "string" ||
    typeof second.delta !== "string"
  )
    return undefined;
  return { ...after, assistantMessageEvent: { ...second, delta: first.delta + second.delta } };
}
