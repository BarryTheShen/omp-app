import { useSyncExternalStore } from "react";
import { LACKS_NOTHING, type Lacks } from "./harness";
import type { ChatStore } from "./store";

const NO_CHAT = () => () => undefined;

/** What `chat` lacks of the app's features (`ChatFeature`); with no chat, nothing. */
export const useLacks = (chat: { readonly store: ChatStore } | null): Lacks =>
  useSyncExternalStore(
    chat?.store.subscribe ?? NO_CHAT,
    () => chat?.store.getSnapshot().lacks ?? LACKS_NOTHING,
  );
