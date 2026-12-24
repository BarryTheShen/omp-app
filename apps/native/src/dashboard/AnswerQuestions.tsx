/** The dashboard's button to every question that waits, one at a time (`QuestionRound.tsx`); nothing with none waiting. */
import { Pressable, StyleSheet, Text } from "react-native";
import { offerWords, type RoundItem } from "../../../ui/src/panels/workbench/round";
import { colors } from "../theme";

export function AnswerQuestions({
  items,
  onOpen,
}: {
  /** What waits (`useRoundItems`); null while it is not known, and on a server that cannot say. */
  items: readonly RoundItem[] | null;
  onOpen: () => void;
}) {
  if (items === null || items.length === 0) return null;
  const { title, from } = offerWords(items);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={from}
      onPress={onOpen}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.from}>{from}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 72,
    marginHorizontal: 16,
    marginTop: 16,
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderRadius: 16,
    justifyContent: "center",
    gap: 2,
    backgroundColor: colors.accent,
  },
  title: { color: colors.onAccent, fontSize: 19, fontWeight: "700" },
  from: { color: colors.onAccent, fontSize: 14, opacity: 0.8 },
  pressed: { opacity: 0.8 },
});
