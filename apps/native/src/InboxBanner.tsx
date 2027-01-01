/**
 * The banner at the top while the app is open: another chat now waits for you, or its turn just ended. It slides in, a
 * tap opens that chat, a swipe up or six seconds put it away. A newer piece of news replaces the one shown. The same
 * news stays in the inbox (the bell) until looked at.
 */
import * as Haptics from "expo-haptics";
import { useEffect, useRef, useState } from "react";
import { PanResponder, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { INBOX_SAID } from "../../ui/src/inbox/inbox";
import { Icon } from "./chrome";
import type { News } from "./inboxFeed";
import { colors } from "./theme";

const SHOWN_MS = 6_000;

/** The banner's news, newest wins: `tell` hands it in, `news` is the one shown, `clear` puts it away. */
export function useBannerNews(): {
  readonly news: News | null;
  readonly tell: (news: News) => void;
  readonly clear: () => void;
} {
  const [news, setNews] = useState<News | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = (): void => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    setNews(null);
  };
  const tell = (next: News): void => {
    if (timer.current !== null) clearTimeout(timer.current);
    setNews(next);
    void Haptics.notificationAsync(
      next.state === "waiting"
        ? Haptics.NotificationFeedbackType.Warning
        : Haptics.NotificationFeedbackType.Success,
    );
    timer.current = setTimeout(() => {
      timer.current = null;
      setNews(null);
    }, SHOWN_MS);
  };
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  return { news, tell, clear };
}

export function InboxBanner({
  news,
  onOpen,
  onClose,
}: {
  news: News | null;
  onOpen: (news: News) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  // On Reanimated, as every other moving part of the app: with RN's own Animated (native driver), iOS kept reporting
  // the told banner at its start, above the screen, so the simulator's checks never found it on screen (f18, Dec 18 on).
  const drop = useSharedValue(-160);
  const dropStyle = useAnimatedStyle(() => ({ transform: [{ translateY: drop.value }] }));
  const shown = useRef<News | null>(null);
  if (news !== null) shown.current = news;
  useEffect(() => {
    // Reanimated's own mass is 4: the banner fell 50 pt too low, over what stands under the title, and bounced back.
    drop.value = withSpring(news === null ? -160 : 0, { damping: 20, stiffness: 220, mass: 1 });
  }, [news, drop]);
  const swipe = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_event, gesture) => gesture.dy < -8,
      onPanResponderRelease: (_event, gesture) => {
        if (gesture.dy < -20) onClose();
      },
    }),
  ).current;
  const item = shown.current;
  if (item === null) return null;
  return (
    <Animated.View
      pointerEvents={news === null ? "none" : "box-none"}
      style={[styles.wrap, { top: insets.top + 6 }, dropStyle]}
      {...swipe.panHandlers}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${item.chat.title}: ${INBOX_SAID[item.state]}. Open the chat`}
        onPress={() => onOpen(item)}
        style={({ pressed }) => [styles.banner, pressed && styles.pressed]}
      >
        <View style={[styles.mark, item.state === "waiting" ? styles.waiting : styles.done]}>
          <Icon
            name={item.state === "waiting" ? "questionmark" : "checkmark"}
            size={13}
            color={colors.onAccent}
          />
        </View>
        <View style={styles.words}>
          <Text style={styles.title} numberOfLines={1}>
            {item.chat.title}
          </Text>
          <Text style={styles.said}>{INBOX_SAID[item.state]}</Text>
        </View>
        <Text style={styles.open}>Open</Text>
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 10, right: 10, zIndex: 50 },
  // No wider than a large phone's: in the middle of a wide window.
  banner: {
    width: "100%",
    maxWidth: 480,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
  },
  pressed: { opacity: 0.8 },
  mark: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  waiting: { backgroundColor: colors.warning },
  done: { backgroundColor: colors.accent },
  words: { flex: 1, gap: 2 },
  title: { color: colors.text, fontSize: 15, fontWeight: "600" },
  said: { color: colors.muted, fontSize: 13 },
  open: { color: colors.accent, fontSize: 14, fontWeight: "600" },
});
