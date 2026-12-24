/** The field that finds in a list: a magnifier, then its words in the field itself, as iOS's own. */
import type { Ref } from "react";
import {
  type StyleProp,
  StyleSheet,
  TextInput,
  type TextInputInstance,
  View,
  type ViewStyle,
} from "react-native";
import { Icon } from "./chrome";
import { colors } from "./theme";

export function SearchField({
  words,
  field,
  style,
  onQuery,
}: {
  /** What it finds: "Find a model". */
  words: string;
  field?: Ref<TextInputInstance>;
  style?: StyleProp<ViewStyle>;
  onQuery: (query: string) => void;
}) {
  return (
    <View style={[styles.search, style]}>
      <Icon name="magnifyingglass" size={14} color={colors.muted} />
      <TextInput
        ref={field}
        style={styles.input}
        // Uncontrolled: a field given back its own text while the list re-filters lost letters typed fast.
        onChangeText={onQuery}
        placeholder={words}
        accessibilityLabel={words}
        placeholderTextColor={colors.muted}
        clearButtonMode="while-editing"
        autoCapitalize="none"
        autoCorrect={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  input: { flex: 1, color: colors.text, fontSize: 16, paddingVertical: 9 },
});
