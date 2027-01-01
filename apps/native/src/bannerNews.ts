/** What the banner at the top tells (`InboxBanner.tsx`), and for how long. */
import type { ThreadId } from "@omp-app/contracts";
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useRef, useState } from "react";
import type { News } from "./inboxFeed";

const SHOWN_MS = 6_000;

/**
 * The banner's news, newest wins: `tell` hands it in, `news` is the one shown, `clear` puts it away. `onScreen` is the
 * chat being looked at: the banner that tells of it goes, as it says nothing new there and lies over that chat's buttons
 * (a turn that ended while one swiped back to it: the next tap on "Chats" hit the banner).
 */
export function useBannerNews(onScreen: ThreadId | null): {
  readonly news: News | null;
  readonly tell: (news: News) => void;
  readonly clear: () => void;
} {
  const [news, setNews] = useState<News | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stop = useCallback((): void => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }, []);
  const clear = useCallback((): void => {
    stop();
    setNews(null);
  }, [stop]);
  const tell = (next: News): void => {
    stop();
    setNews(next);
    void Haptics.notificationAsync(
      next.state === "waiting"
        ? Haptics.NotificationFeedbackType.Warning
        : Haptics.NotificationFeedbackType.Success,
    );
    timer.current = setTimeout(clear, SHOWN_MS);
  };
  const about = news?.chat.threadId ?? null;
  useEffect(() => {
    if (about !== null && about === onScreen) clear();
  }, [about, onScreen, clear]);
  useEffect(() => stop, [stop]);
  return { news, tell, clear };
}
