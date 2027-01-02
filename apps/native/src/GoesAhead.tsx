/**
 * Under a question that goes ahead by itself (`questionClocks.ts`): when and with what, how that is taken back, and
 * "Wait for me", which has it wait as any other. Nothing for a question that waits.
 */
import type { AppClient } from "@omp-app/client";
import { asSentence, type WorkThreadId } from "@omp-app/contracts";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import {
  clockWords,
  useQuestionClocks,
  waitForMe,
} from "../../ui/src/panels/workbench/questionClocks";
import { useMinutes } from "./inView";
import { colors } from "./theme";
import { useThreadsNamed } from "./threadIds";

export function GoesAhead({
  client,
  thread,
  ask,
  question,
}: {
  client: AppClient;
  thread: WorkThreadId;
  ask: string;
  question: string;
}) {
  useMinutes();
  const named = useThreadsNamed();
  const [problem, setProblem] = useState<string | null>(null);
  const place = { thread, ask, question };
  const clock = useQuestionClocks(client)(place);
  if (clock === null) return null;
  return (
    <View style={styles.box}>
      <Text style={styles.words}>
        {named(clockWords(clock, Date.now()))}{" "}
        <Text style={styles.undo}>To undo: {named(clock.undo)}</Text>
      </Text>
      {problem === null ? null : (
        <Text style={styles.problem}>Could not update the question. {asSentence(problem)}</Text>
      )}
      <Pressable
        accessibilityRole="button"
        hitSlop={8}
        onPress={() => {
          setProblem(null);
          waitForMe(client, place).catch((error: unknown) =>
            setProblem(error instanceof Error ? error.message : String(error)),
          );
        }}
        style={({ pressed }) => [styles.wait, pressed && styles.pressed]}
      >
        <Text style={styles.waitText}>Wait for my answer</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { gap: 4, alignItems: "flex-start" },
  words: { color: colors.text, fontSize: 14, lineHeight: 19 },
  undo: { color: colors.muted },
  problem: { color: colors.danger, fontSize: 13 },
  wait: { minHeight: 36, justifyContent: "center" },
  waitText: { color: colors.accent, fontSize: 15, fontWeight: "500" },
  pressed: { opacity: 0.5 },
});
