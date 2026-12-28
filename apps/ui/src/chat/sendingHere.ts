/**
 * Which window sends the first message of a new chat. It is kept for every window of the browser (`unsent.ts`), and each
 * that finds it opens a chat of its own for it: the server takes the message once, so of two chats one stood there with
 * the message and no reply. The window that sends one holds a lock under its id until it is through; the browser frees
 * the lock of a window that is gone. Without locks (the phone, a page that is not secure) each window goes by itself.
 */
const locks = (): LockManager | undefined =>
  (globalThis.navigator as { readonly locks?: LockManager } | undefined)?.locks;
const lockOf = (sendId: string): string => `omp-app:sending:${sendId}`;

/** This window sends it, until the returned function is called. */
export function sendingHere(sendId: string): () => void {
  let through = (): void => undefined;
  const sending = new Promise<void>((resolve) => {
    through = resolve;
  });
  locks()
    ?.request(lockOf(sendId), () => sending)
    .catch(() => undefined);
  return () => through();
}

/** Once no window sends it any more. */
export async function sentByNone(sendId: string): Promise<void> {
  await locks()
    ?.request(lockOf(sendId), () => undefined)
    .catch(() => undefined);
}

/** Whether a window sends it now. */
export async function isSending(sendId: string): Promise<boolean> {
  const all = await locks()
    ?.query()
    .catch(() => undefined);
  return all?.held?.some(({ name }) => name === lockOf(sendId)) === true;
}
