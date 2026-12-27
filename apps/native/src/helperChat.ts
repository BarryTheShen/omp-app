/**
 * The chat of a helper on the screen (`HelperScreen.tsx`): the one that is open already, else one opened for as long as
 * the helper is looked at, which need not be the chat under it.
 */
import type { AppClient } from "@omp-app/client";
import { useCallback, useEffect, useState } from "react";
import { type ChatTarget, NativeChat } from "./chat";
import { chatCache } from "./chatCache";
import { serverOrigin } from "./connection";
import { openAgain } from "./openAgain";
import { openChats } from "./openChats";

/** `problem`: why it could not be opened, until the next try; it is tried again as the link comes back. */
export function useChatOfHelper(
  client: AppClient,
  target: ChatTarget,
): { readonly chat: NativeChat; readonly problem: string | null; readonly retry: () => void } {
  const [{ chat, own }] = useState(() => {
    const id = target.kind === "existing" ? target.threadId : null;
    const open = [...openChats(client)].find(
      (each): each is NativeChat => each instanceof NativeChat && each.threadId === id,
    );
    return open === undefined
      ? { chat: new NativeChat(client, target, chatCache(serverOrigin())), own: true }
      : { chat: open, own: false };
  });
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<{ readonly why: unknown } | null>(null);
  useEffect(() => (own ? () => void chat.dispose() : undefined), [chat, own]);
  useEffect(() => {
    if (!own) return;
    // Each try is a new `attempt`.
    void attempt;
    let current = true;
    setFailure(null);
    chat.open().catch((why: unknown) => {
      if (current) setFailure({ why });
    });
    return () => {
      current = false;
    };
  }, [chat, own, attempt]);
  const retry = useCallback(() => setAttempt((count) => count + 1), []);
  useEffect(() => {
    if (failure !== null) return openAgain(client, failure.why, retry);
  }, [client, failure, retry]);
  const why = failure?.why;
  return {
    chat,
    problem: failure === null ? null : why instanceof Error ? why.message : String(why),
    retry,
  };
}
