import { Pressable, StyleSheet, Text } from "react-native";
import { colors } from "./theme";

/** A button of the pairing screens, as wide as they are; `quiet` is only its words. */
export function PairButton({
  label,
  onPress,
  disabled = false,
  quiet = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  quiet?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        quiet ? styles.quiet : styles.primary,
        (disabled || pressed) && styles.dim,
      ]}
    >
      <Text style={quiet ? styles.quietLabel : styles.primaryLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { borderRadius: 10, paddingVertical: 13, alignItems: "center" },
  primary: { backgroundColor: colors.accent },
  quiet: { backgroundColor: "transparent" },
  dim: { opacity: 0.5 },
  primaryLabel: { color: colors.onAccent, fontSize: 17, fontWeight: "600" },
  quietLabel: { color: colors.accent, fontSize: 17 },
});
