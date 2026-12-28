/**
 * Whether an event came from inside the element that hears it, as the page has it. React hands a press in a menu or
 * dialog also to what it was opened from, though it stands elsewhere in the page: Delete in a file's menu was a press of
 * the file's row too, which opened the file.
 */
export function ownEvent(event: {
  readonly currentTarget: Pick<Node, "contains">;
  readonly target: EventTarget;
}): boolean {
  return event.currentTarget.contains(event.target as Node);
}
