/**
 * The dashboard's button to every question that waits, one at a time (`QuestionRound.tsx`), and under it the way to what
 * the person has to do themselves first (`ToDoScreen.tsx`); nothing with none waiting.
 */
import { Pressable, StyleSheet, Text } from "react-native";
import {
  askedNow,
  offerWords,
  thingsToDo,
  type WaitingItems,
} from "../../../ui/src/panels/workbench/round";
import { Icon } from "../chrome";
import { colors } from "../theme";
import { useToDoAsked } from "../toDoAsked";

export function AnswerQuestions({
  waiting,
  onOpen,
  onToDo,
}: {
  /** What waits (`useWaitingItems`); null while it is not known, and on a server that cannot say. */
  waiting: WaitingItems | null;
  onOpen: () => void;
  onToDo: () => void;
}) {
  const toDoAsked = useToDoAsked();
  if (waiting === null) return null;
  const items = askedNow(waiting, toDoAsked);
  const { title, from } = offerWords(items);
  return (
    <>
      {items.length === 0 ? null : (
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
      )}
      {waiting.toDo.length === 0 ? null : (
        <Pressable
          accessibilityRole="button"
          onPress={onToDo}
          style={({ pressed }) => [styles.toDo, pressed && styles.pressed]}
        >
          <Text style={styles.toDoText}>{thingsToDo(waiting.toDo.length)}</Text>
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
