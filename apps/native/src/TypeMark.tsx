/**
 * What a question needs of the person (`questionTypes.ts`), as a small pill beside it; a tap opens iOS's sheet to say that
 * it needs something else.
 */
import type { WorkThreadQuestionType } from "@omp-app/contracts";
import { Pressable, StyleSheet, Text } from "react-native";
import { QUESTION_TYPES, typeName } from "../../ui/src/panels/workbench/questionTypes";
import { showSheet } from "./actionSheet";
import { Icon } from "./chrome";
import { colors } from "./theme";

export function TypeMark({
  type,
  onPick,
}: {
  type: WorkThreadQuestionType;
  onPick: (type: WorkThreadQuestionType) => void;
}) {
  const open = () =>
    showSheet(
      {
        title: "What this needs of you",
        message: QUESTION_TYPES.map(({ name, says }) => `${name}: ${says}`).join("\n"),
        options: [
          ...QUESTION_TYPES.map((each) => `${each.type === type ? "✓ " : ""}${each.name}`),
          "Cancel",
        ],
        cancelButtonIndex: QUESTION_TYPES.length,
      },
      (index) => {
        const picked = QUESTION_TYPES[index]?.type;
        if (picked !== undefined && picked !== type) onPick(picked);
      },
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Needs of you: ${typeName(type)}`}
      accessibilityHint="Says that it needs something else"
      hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
      onPress={open}
      style={({ pressed }) => [styles.mark, pressed && styles.pressed]}
    >
      <Text style={styles.name} numberOfLines={1} maxFontSizeMultiplier={1.6}>
        {typeName(type)}
      </Text>
      <Icon name="chevron.down" size={9} color={colors.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  mark: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 26,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: colors.border,
  },
  name: { color: colors.text, fontSize: 13, fontWeight: "500" },
  pressed: { opacity: 0.5 },
});
