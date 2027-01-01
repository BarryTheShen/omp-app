import type { ChatController } from "../chat/controller";

const watched = new WeakSet<ChatController>();
/** Tells when a new chat's first message comes back. It may do so with another chat shown by then: it is watched on. */
export function watchFirst(
  controller: ChatController,
  onBack: (chat: ChatController) => void,
): void {
  if (watched.has(controller)) return;
  watched.add(controller);
  const { store } = controller;
  let goes = store.showsMessage;
  const stop = store.subscribe(() => {
    if (store.hasMessages) return stop();
    const isThere = store.showsMessage;
    // Once its words are in the box again.
    if (goes && !isThere) setTimeout(onBack, 0, controller);
    goes = isThere;
  });
}
