/**
 * A part of a page behind its title, closed until it is opened: what is seldom needed, out of the way of the rest.
 * `aside` is what it holds in a word or two (the theme in use, how many settings), beside the title.
 */
import { type ReactNode, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Icon } from "./chrome";
import { colors } from "./theme";

export function Fold({
  title,
  words,
  aside,
  inset = false,
  children,
}: {
  title: string;
  words?: string;
  aside: string;
  /** With the page's margin of its own, where nothing around it has one. */
  inset?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${aside}`}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen(!open)}
        style={({ pressed }) => [styles.head, inset && styles.inset, pressed && styles.pressed]}
      >
        <View style={styles.words}>
          <Text style={styles.title}>{title}</Text>
          {words === undefined ? null : <Text style={styles.about}>{words}</Text>}
        </View>
        <Text style={styles.aside}>{aside}</Text>
        <Icon name={open ? "chevron.up" : "chevron.down"} size={12} color={colors.muted} />
      </Pressable>
      {open ? children : null}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, paddingVertical: 8 },
  inset: { paddingHorizontal: 16 },
  pressed: { opacity: 0.6 },
  words: { flex: 1, gap: 3 },
  title: { color: colors.text, fontSize: 15 },
  about: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  aside: { color: colors.muted, fontSize: 14, flexShrink: 1, textAlign: "right" },
});
