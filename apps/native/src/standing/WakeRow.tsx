/** One wake in its list, an agent's or a chat's: what it is and does, a tap opens its form, and its switch. */
import { Pressable, StyleSheet, Text, View } from "react-native";
import { AppSwitch } from "../AppSwitch";
import { Icon, type IconName } from "../chrome";
import { kit } from "../dashboard/kit";
import { colors } from "../theme";

export function WakeRow({
  icon,
  words,
  text,
  line,
  failing,
  on,
  onOpen,
  onTurn,
}: {
  icon: IconName;
  words: string;
  text: string;
  /** How it stands. */
  line?: string;
  /** Why it does not come. */
  failing?: string | null | undefined;
  on: boolean;
  onOpen: () => void;
  /** Answers once the server has it, for the switch to stay as it was pressed until then. */
  onTurn: (on: boolean) => Promise<void>;
}) {
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[words, text, line ?? "", failing ?? ""]
          .filter((part) => part !== "")
          .join(", ")}
        accessibilityHint="Opens its form"
        onPress={onOpen}
        style={({ pressed }) => [styles.words, pressed && styles.pressed]}
      >
        <View style={styles.icon}>
          <Icon name={icon} size={17} color={colors.muted} />
        </View>
        <View style={kit.grow}>
          <Text style={kit.text}>{words}</Text>
          {text === "" ? null : (
            <Text style={styles.text} numberOfLines={2}>
              {text}
            </Text>
          )}
          {line === undefined ? null : <Text style={styles.text}>{line}</Text>}
          {failing === undefined || failing === null ? null : (
            <Text style={styles.failing}>{failing}</Text>
          )}
        </View>
      </Pressable>
      <AppSwitch accessibilityLabel={`On: ${words}`} value={on} onValueChange={onTurn} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingRight: 12,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  words: {
    flex: 1,
    flexDirection: "row",
    gap: 10,
    minHeight: 52,
    paddingVertical: 12,
    paddingLeft: 12,
    borderRadius: 12,
  },
  pressed: { opacity: 0.6 },
  icon: { width: 20, alignItems: "center", paddingTop: 1 },
  text: { color: colors.muted, fontSize: 13, lineHeight: 18, marginTop: 2 },
  failing: { color: colors.warning, fontSize: 13, lineHeight: 18, marginTop: 2 },
});
