/**
 * A sheet, and the one head every sheet has: its title in the middle and at most one key at each side. Which key stands
 * where is the same in all of them, as in iOS's own:
 *
 * - Cancel, at the left: the sheet makes, changes or picks something, and leaves it as it was.
 * - The deed, at the right: Save, Add, Open.
 * - Done, at the right: the sheet only shows something, or each change in it counted at once.
 */
import type { ReactNode } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useAsShown } from "./asShown";
import { KeyboardKeyPlace } from "./KeyboardKey";
import { colors } from "./theme";

export interface SheetKey {
  readonly label: string;
  /** What VoiceOver says, where the word alone does not tell what it does. */
  readonly says?: string;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}

export function Sheet({
  visible = true,
  onClose,
  children,
}: {
  visible?: boolean;
  /** Also what pulling the sheet down does. */
  onClose: () => void;
  children: ReactNode;
}) {
  const shown = useAsShown(visible, children);
  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={styles.sheet}>
        <KeyboardKeyPlace>{shown}</KeyboardKeyPlace>
      </View>
    </Modal>
  );
}

export function SheetHead({
  title,
  left,
  right,
}: {
  title: string;
  left?: SheetKey | undefined;
  right?: SheetKey | undefined;
}) {
  return (
    <View style={styles.head}>
      <View style={styles.side}>{left === undefined ? null : <HeadKey {...left} />}</View>
      <Text
        style={styles.title}
        accessibilityRole="header"
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
        maxFontSizeMultiplier={1.3}
      >
        {title}
      </Text>
      <View style={[styles.side, styles.right]}>
        {right === undefined ? null : <HeadKey {...right} strong />}
      </View>
    </View>
  );
}

function HeadKey({
  label,
  says,
  disabled = false,
  onPress,
  strong = false,
}: SheetKey & { strong?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={says ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={10}
      style={({ pressed }) => [styles.key, pressed && styles.pressed, disabled && styles.off]}
    >
      <Text
        style={[styles.label, strong && styles.strong]}
        numberOfLines={1}
        maxFontSizeMultiplier={1.3}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  sheet: { flex: 1, backgroundColor: colors.background },
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 54,
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  // Both sides as wide as each other keep the title in the middle; a long title takes all but room for the keys.
  side: { flexGrow: 1, flexBasis: 0, minWidth: 88, alignItems: "flex-start" },
  right: { alignItems: "flex-end" },
  title: {
    flexShrink: 1,
    textAlign: "center",
    color: colors.text,
    fontSize: 17,
    fontWeight: "600",
  },
  key: { minHeight: 44, justifyContent: "center" },
  label: { color: colors.accent, fontSize: 17 },
  strong: { fontWeight: "600" },
  pressed: { opacity: 0.6 },
  off: { opacity: 0.4 },
});
