import { Pressable, StyleSheet, Text, View } from "react-native";
import type { AboutState } from "../../../../ui/src/settings/about";
import { Icon } from "../../chrome";
import { Button, kit } from "../../dashboard/kit";
import { colors } from "../../theme";

/** One program of About and updates: its name, its version under it, and at the end whether it is the newest or Update. */
export function AboutRow({
  name,
  version,
  state,
  action,
  fold,
}: {
  name: string;
  version: string;
  state: AboutState;
  /** What there is to install. `label` says it whole, for a screen reader. */
  action?: { title: string; label: string; disabled?: boolean; onPress: () => void } | undefined;
  /** The row opens what can be set for it. */
  fold?: { open: boolean; onToggle: () => void } | undefined;
}) {
  const words = (
    <>
      <View style={kit.grow}>
        <Text style={kit.text}>{name}</Text>
        <Text style={kit.note}>{version}</Text>
      </View>
      {state.text === "" ? null : <Text style={kit.muted}>{state.text}</Text>}
      {state.newest ? <Icon name="checkmark" size={13} color={colors.accent} /> : null}
    </>
  );
  if (fold === undefined)
    return (
      <View style={styles.row}>
        {words}
        {action === undefined ? null : (
          <Button
            label={action.title}
            accessibilityLabel={action.label}
            primary
            tall
            disabled={action.disabled ?? false}
            onPress={action.onPress}
          />
        )}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[name, version, state.text].filter((each) => each !== "").join(", ")}
      accessibilityState={{ expanded: fold.open }}
      onPress={fold.onToggle}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      {words}
      <Icon name={fold.open ? "chevron.down" : "chevron.right"} size={12} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 52,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pressed: { opacity: 0.6 },
});
