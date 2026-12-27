/**
 * The button to the questions that wait, one at a time (`QuestionRound.tsx`): every chat's on the dashboard, one chat's in
 * its Workbench. Under it the way to what the person has to do themselves first (`ToDoScreen.tsx`); nothing with none
 * waiting.
 */
import { Pressable, StyleSheet, Text } from "react-native";
import { type Offer, thingsToDo } from "../../../ui/src/panels/workbench/round";
import { Icon } from "../chrome";
import { colors } from "../theme";

export function AnswerQuestions({
  offer,
  toDo,
  onOpen,
  onToDo,
}: {
  /** Null with nothing to answer. */
  offer: Offer | null;
  /** How many things the person has to do themselves. */
  toDo: number;
  onOpen: () => void;
  onToDo: () => void;
}) {
  return (
    <>
      {offer === null ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={offer.title}
          accessibilityHint={offer.from}
          onPress={onOpen}
          style={({ pressed }) => [styles.button, pressed && styles.pressed]}
        >
          <Text style={styles.title}>{offer.title}</Text>
          {offer.from === "" ? null : <Text style={styles.from}>{offer.from}</Text>}
        </Pressable>
      )}
      {toDo === 0 ? null : (
        <Pressable
          accessibilityRole="button"
          onPress={onToDo}
          style={({ pressed }) => [styles.toDo, pressed && styles.pressed]}
        >
          <Text style={styles.toDoText}>{thingsToDo(toDo)}</Text>
          <Icon name="chevron.right" size={12} color={colors.muted} />
        </Pressable>
      )}
    </>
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
  toDo: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: 52,
    marginHorizontal: 16,
    marginTop: 10,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 16,
    backgroundColor: colors.surface,
  },
  toDoText: { flexShrink: 1, color: colors.text, fontSize: 16, fontWeight: "500" },
  pressed: { opacity: 0.8 },
});
