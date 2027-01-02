/** What an agent's jobs left for its next one: a line each, and under it when and by which job, whose thread a tap opens. */
import type { AgentJob, AgentNote } from "@omp-app/contracts";
import { memo } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { jobOf, noteWords } from "../../../ui/src/standing/words";
import { kit } from "../dashboard/kit";
import { useMinutes } from "../inView";
import { Md } from "../Rows";
import { colors } from "../theme";

export const Notes = memo(function Notes({
  notes,
  jobs,
  onOpen,
}: {
  notes: readonly AgentNote[];
  jobs: readonly AgentJob[];
  onOpen: (note: AgentNote) => void;
}) {
  const now = useMinutes() * 60_000;
  if (notes.length === 0) return <Text style={kit.muted}>No notes yet.</Text>;
  return (
    <View style={styles.list}>
      {notes.map((note) => {
        const words = noteWords(note, jobOf(note, jobs), now);
        return (
          <View key={note.id}>
            <Md text={note.text} />
            <Pressable
              disabled={note.thread === null}
              accessibilityRole={note.thread === null ? "text" : "button"}
              hitSlop={8}
              onPress={() => onOpen(note)}
              style={({ pressed }) => pressed && styles.pressed}
            >
              <Text style={styles.from} numberOfLines={1}>
                {words}
              </Text>
            </Pressable>
          </View>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  list: { gap: 14 },
  from: { color: colors.muted, fontSize: 13, paddingTop: 2 },
  pressed: { opacity: 0.6 },
});
