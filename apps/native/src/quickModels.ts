/**
 * The favorite and the last used models at the top of the model menu, as they were when it opened: a star or a list read
 * anew while it is open would move the rows under a finger, so they come with its next opening (a phone that has none yet
 * takes the first list).
 */
import { useEffectEvent, useLayoutEffect, useState } from "react";
import type { ChatModel } from "../../ui/src/chat/store";
import { type MenuSection, modelKey, quickModels } from "../../ui/src/models/menu";
import { modelPreferencesFor } from "../../ui/src/models/preferences";
import type { NativeChat } from "./chat";
import { type KeptMenu, modelCache } from "./modelCache";

export function useQuickModels(
  chat: Pick<NativeChat, "client" | "harness" | "modelMenu">,
  model: ChatModel | null,
  open: boolean,
  server: string,
): readonly MenuSection[] {
  const now = useEffectEvent((menu: KeptMenu | null): readonly MenuSection[] => {
    const marks = modelPreferencesFor(chat.client).getSnapshot();
    return menu === null
      ? []
      : quickModels(
          {
            ...menu,
            favorites: marks.kind === "ready" ? marks.preferences.favorites : [],
            hidden: marks.kind === "ready" ? marks.preferences.hidden : [],
          },
          model === null ? null : modelKey(model),
        );
  });
  const [shown, setShown] = useState<readonly MenuSection[]>([]);
  useLayoutEffect(() => {
    if (!open) return;
    const cache = modelCache(server);
    setShown(now(cache.menu(chat.harness)));
    chat.modelMenu().then(
      (read) => {
        cache.keepMenu(read, chat.harness);
        // Not inside the update: React may make that while it draws, where calling `now` closed the whole app.
        const first = now(read);
        setShown((was) => (was.length === 0 ? first : was));
      },
      () => undefined,
    );
  }, [open, chat, server]);
  return shown;
}
