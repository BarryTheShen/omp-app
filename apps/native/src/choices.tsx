/**
 * Picks one of several choices: a few from iOS's own sheet, many from a sheet of the app's with a field that finds one
 * (Image URL Backends has 50, which iOS's sheet only scrolls through).
 */
import { type ReactNode, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { showSheet } from "./actionSheet";
import { Icon } from "./chrome";
import { SearchField } from "./SearchField";
import { Sheet, SheetHead } from "./Sheet";
import { colors } from "./theme";

/** As many as iOS's sheet shows without scrolling. */
const FEW = 12;
/** The text in a row grows with the system's size up to this. */
const LARGEST = 1.6;

export interface Choice<T> {
  readonly value: T;
  readonly label: string;
}

interface Choosing<T> {
  /** What is chosen: the sheet's title. */
  readonly title: string;
  readonly choices: readonly Choice<T>[];
  /** The one in force; picking it again changes nothing. */
  readonly chosen?: T | undefined;
  readonly onPick: (value: T) => void;
}

/** `open` shows the choices; `sheet` is drawn beside what opens them. */
export function useChoices<T>(choosing: Choosing<T>): {
  readonly open: () => void;
  readonly sheet: ReactNode;
} {
  const { title, choices, chosen, onPick } = choosing;
  const [shown, setShown] = useState(false);
  const at = choices.findIndex((each) => each.value === chosen);
  const open = () => {
    if (choices.length > FEW) {
      setShown(true);
      return;
    }
    showSheet(
      {
        title,
        options: [
          ...choices.map((each, index) => `${index === at ? "✓ " : ""}${each.label}`),
          "Cancel",
        ],
        cancelButtonIndex: choices.length,
      },
      (index) => {
        const picked = choices[index];
        if (picked !== undefined && index !== at) onPick(picked.value);
      },
    );
  };
  return { open, sheet: shown ? <Many {...choosing} onClose={() => setShown(false)} /> : null };
}

function Many<T>({
  title,
  choices,
  chosen,
  onPick,
  onClose,
}: Choosing<T> & { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const { fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const height = Math.round(26 + 20 * Math.min(fontScale, LARGEST));
  const wanted = query.trim().toLowerCase();
  const found = choices.filter(({ label }) => label.toLowerCase().includes(wanted));
  const at = choices.findIndex((each) => each.value === chosen);
  return (
    <Sheet onClose={onClose}>
      <SheetHead title={title} left={{ label: "Cancel", onPress: onClose }} />
      <SearchField words="Search the choices" style={styles.search} onQuery={setQuery} />
      <FlatList
        data={found}
        // (Two models can have one name.)
        keyExtractor={({ label }, index) => `${label} ${index}`}
        // The one in force is on the screen as the sheet opens, some choices above it.
        initialScrollIndex={at > 3 ? at - 3 : 0}
        getItemLayout={(_, index) => ({ length: height, offset: height * index, index })}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ paddingBottom: insets.bottom + 16 }}
        ListEmptyComponent={<Text style={styles.none}>No choice matches.</Text>}
        renderItem={({ item }) => {
          const on = item.value === chosen;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => {
                onClose();
                if (!on) onPick(item.value);
              }}
              style={({ pressed }) => [styles.row, { height }, pressed && styles.pressed]}
            >
              <Text style={styles.label} numberOfLines={1} maxFontSizeMultiplier={LARGEST}>
                {item.label}
              </Text>
              {on ? <Icon name="checkmark" size={15} color={colors.accent} /> : null}
            </Pressable>
          );
        }}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  search: { margin: 16, marginBottom: 8 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pressed: { opacity: 0.6 },
  label: { flex: 1, color: colors.text, fontSize: 16 },
  none: { color: colors.muted, fontSize: 14, padding: 16 },
});
