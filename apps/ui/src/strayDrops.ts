/** What the page hears of a drag, given by the browser or a test. */
type DropTarget = Pick<EventTarget, "addEventListener">;

/**
 * A file let go of beside the box or the folder it was meant for does nothing. The browser opened it in the app's place:
 * the chat was gone from the window, and with it a recording under way. What takes a file there says so by itself first.
 */
export function ignoreStrayDrops(page: DropTarget = window): void {
  const stay = (event: Event): void => {
    const data = (event as DragEvent).dataTransfer;
    if (event.defaultPrevented || !data?.types.includes("Files")) return;
    event.preventDefault();
    data.dropEffect = "none";
  };
  page.addEventListener("dragover", stay);
  page.addEventListener("drop", stay);
}
