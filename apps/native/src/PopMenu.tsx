/**
 * The app's own menu (in place of iOS's grey action sheet): a rounded card under what opened it or, over a whole
 * window, where a finger held a row; each row an icon and its words, a destructive one in red. It fades in with a light
 * tap of haptics, and a tap anywhere outside it or on a row closes it.
 */
import * as Haptics from "expo-haptics";
import { useEffect } from "react";
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";
import { Icon, type IconName } from "./chrome";
import { colors } from "./theme";

export interface PopMenuItem {
  readonly icon: IconName;
  readonly label: string;
  readonly onPress: () => void;
  readonly destructive?: boolean;
}

export interface HeldAt {
  readonly x: number;
  readonly y: number;
}

/** A menu of a row, for the one who draws it over the whole window. */
export interface RowMenu {
  readonly title: string;
  readonly items: readonly PopMenuItem[];
  readonly at: HeldAt;
}

const WIDTH = 250;
const ROW = 46;
const TITLE = 34;
/** From the window's edges, and from the finger. */
const CLEAR = 12;

export function PopMenu({
  open,
  top,
  title,
  items,
  onClose,
}: {
  open: boolean;
  /** Where the card's top sits, under what opened it; or the place in the window that was held. */
  top: number | HeldAt;
  /** A line over the rows (the chat's name). */
  title?: string;
  items: readonly PopMenuItem[];
  onClose: () => void;
}) {
  useEffect(() => {
    if (open) Haptics.selectionAsync().catch(() => undefined);
  }, [open]);
  const { width, height, fontScale } = useWindowDimensions();
  if (!open) return null;
  // Whole in the window: for a row far down the card begins above it.
  const tall = (TITLE + items.length * ROW) * Math.max(1, fontScale);
  const place =
    typeof top === "number"
      ? { top }
      : {
          top: Math.max(2 * CLEAR, Math.min(top.y + CLEAR, height - tall - 2 * CLEAR)),
          left: Math.max(CLEAR, Math.min(top.x - WIDTH / 2, width - WIDTH - CLEAR)),
          right: undefined,
        };
  return (
    <View style={StyleSheet.absoluteFill}>
      <Pressable
        style={StyleSheet.absoluteFill}
        accessibilityRole="button"
        accessibilityLabel="Close the menu"
        onPress={onClose}
      />
      <View style={[styles.place, place]} pointerEvents="box-none">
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
    width: WIDTH,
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
    minHeight: ROW,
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
