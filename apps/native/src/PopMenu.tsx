/**
 * The app's own menu (in place of iOS's grey action sheet): a rounded card under what opened it, each row an icon and
 * its words, a destructive one in red; it fades in with a light tap of haptics, and a tap anywhere outside it or on a
 * row closes it.
 */
import * as Haptics from "expo-haptics";
import { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { Icon, type IconName } from "./chrome";
import { colors } from "./theme";

export interface PopMenuItem {
  readonly icon: IconName;
  readonly label: string;
  readonly onPress: () => void;
  readonly destructive?: boolean;
}

export function PopMenu({
  open,
  top,
  title,
  items,
  onClose,
}: {
  open: boolean;
  /** Where the card's top sits, under what opened it. */
  top: number;
  /** A line over the rows (the chat's name). */
  title?: string;
  items: readonly PopMenuItem[];
  onClose: () => void;
}) {
  useEffect(() => {
    if (open) Haptics.selectionAsync().catch(() => undefined);
  }, [open]);
  if (!open) return null;
  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable
        style={StyleSheet.absoluteFill}
        accessibilityRole="button"
        accessibilityLabel="Close the menu"
        onPress={onClose}
      />
      <View style={[styles.place, { top }]} pointerEvents="box-none">
        <Animated.View
          entering={FadeIn.duration(140)}
          exiting={FadeOut.duration(100)}
          style={styles.card}
          accessibilityRole="menu"
        >
          {title === undefined ? null : (
            <Text style={styles.title} numberOfLines={1}>
              {title}
            </Text>
          )}
          {items.map((item, at) => (
            <Pressable
              key={item.label}
              accessibilityRole="menuitem"
              accessibilityLabel={item.label}
              onPress={() => {
                onClose();
                item.onPress();
              }}
              style={({ pressed }) => [
                styles.row,
                (at > 0 || title !== undefined) && styles.divided,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.label, item.destructive === true && styles.danger]}>
                {item.label}
              </Text>
              <Icon
                name={item.icon}
                size={17}
                color={item.destructive === true ? colors.danger : colors.text}
              />
            </Pressable>
          ))}
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  place: { position: "absolute", left: 0, right: 0, alignItems: "center" },
  card: {
    width: 250,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.35,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
  },
  title: {
    color: colors.muted,
    fontSize: 13,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 8,
  },
  row: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    gap: 12,
  },
  divided: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  pressed: { backgroundColor: colors.border },
  label: { color: colors.text, fontSize: 16 },
  danger: { color: colors.danger },
});
