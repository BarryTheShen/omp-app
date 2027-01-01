/** What the banner at the top tells (`InboxBanner.tsx`), and for how long. */
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Front, News } from "./inboxFeed";

const SHOWN_MS = 6_000;

/**
 * The banner's news, newest wins: `tell` hands it in, `news` is the one shown, `clear` puts it away. Once what it tells
 * of is in front (`front`) it goes, as it says nothing new there and lies over that chat's buttons (a turn that ended
 * while one swiped back to it: the next tap on "Chats" hit the banner).
 */
export function useBannerNews(front: Front): {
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
  useEffect(() => {
    if (news === null) return;
    const { threadId } = news.chat;
    if (threadId === front.chat || (news.state === "done" && front.near.includes(threadId)))
      clear();
  }, [news, front, clear]);
  useEffect(() => stop, [stop]);
  return { news, tell, clear };
}
