/**
 * The header of a chat with others beside it, 40 pt under the clock: its name (a tap opens the chat's menu), its Details
 * and a cross; the chat in front has the accent's line under it. The leftmost chat's has the button that shows the chat
 * list while the list is hidden. Solid, where a chat alone has floating buttons: with two or three beside each other the
 * headers read as one row.
 */
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, type IconName } from "./chrome";
import { CHAT_HEAD } from "./layout";
import { colors } from "./theme";

export function PaneHead({
  words,
  title,
  front,
  badge,
  onChats,
  onName,
  onDetails,
  onClose,
}: {
  /** What stands in the header: the chat's name, or how the link is while it is not open. */
  words: string;
  title: string;
  front: boolean;
  /** What waits in this chat's Workbench (`litOf`). */
  badge: { readonly kind: "waits"; readonly count: number } | { readonly kind: "news" } | null;
  onChats: (() => void) | null;
  onName: () => void;
  onDetails: () => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.head, { paddingTop: insets.top, height: insets.top + CHAT_HEAD }]}>
      {onChats === null ? null : (
        <HeadButton icon="sidebar.left" label="Show the chat list" onPress={onChats} />
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${words}, chat menu`}
        accessibilityState={{ selected: front }}
        onPress={onName}
        style={({ pressed }) => [styles.name, pressed && styles.pressed]}
      >
        <Text
          style={[styles.words, front && styles.wordsFront]}
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
        >
          {words}
        </Text>
        <Icon name="chevron.down" size={9} color={colors.muted} />
      </Pressable>
      <View>
        <HeadButton
          icon="sidebar.right"
          label={
            badge === null
              ? `Details of ${title}`
              : badge.kind === "waits"
                ? `Details of ${title}, ${badge.count} waiting for you`
                : `Details of ${title}, something new`
          }
          onPress={onDetails}
        />
        {badge === null ? null : (
          <View
            pointerEvents="none"
            style={[styles.dot, badge.kind === "waits" && styles.dotWaits]}
          />
        )}
      </View>
      <HeadButton icon="xmark" label={`Close ${title}`} size={13} onPress={onClose} />
      <View style={[styles.line, front && styles.lineFront]} />
    </View>
  );
}

function HeadButton({
  icon,
  label,
  size = 16,
  onPress,
}: {
  icon: IconName;
  label: string;
  size?: number;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={2}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Icon name={icon} size={size} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  head: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 6,
    backgroundColor: colors.background,
  },
  button: { width: 40, height: CHAT_HEAD, alignItems: "center", justifyContent: "center" },
  name: {
    flex: 1,
    height: CHAT_HEAD,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
  },
  words: { flexShrink: 1, color: colors.muted, fontSize: 14, fontWeight: "500" },
  wordsFront: { color: colors.text, fontWeight: "600" },
  pressed: { opacity: 0.6 },
  dot: {
    position: "absolute",
    top: 8,
    right: 7,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.accent,
  },
  dotWaits: { backgroundColor: colors.warning },
  line: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.border,
  },
  lineFront: { height: 2, backgroundColor: colors.accent },
});
