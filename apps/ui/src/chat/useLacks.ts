import { useSyncExternalStore } from "react";
import type { ChatController } from "./controller";
import { LACKS_NOTHING, type Lacks } from "./harness";

const NO_CHAT = () => () => undefined;

/** What `chat` lacks of the app's features (`ChatFeature`); with no chat, nothing. */
export const useLacks = (chat: ChatController | null): Lacks =>
  useSyncExternalStore(
    chat?.store.subscribe ?? NO_CHAT,
    () => chat?.store.getSnapshot().lacks ?? LACKS_NOTHING,
  );
