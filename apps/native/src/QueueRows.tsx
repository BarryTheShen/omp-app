/**
 * What waits above the box, as the omp app shows it: the messages in omp's queues (a steer goes in after the running
 * step, a follow-up after the turn; Edit takes one back into the box, pictures included; a notice is not yours to
 * take). Each says what it is; no line over them counts them (the owner, 2026-12-26: too much room).
 */
import { attachedSummary } from "@omp-app/contracts";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { ChatQueue, GoingMessage } from "../../ui/src/chat/store";
import { useLate } from "../../ui/src/late";
import { Icon } from "./chrome";
import { queuedMessages } from "./queued";
import { colors } from "./theme";

/** The rows shown until all are asked for; the rest are counted. */
const SHOWN = 3;

/** A message still on its way into the queue says so once that takes longer than on a good line. */
function Sending() {
  return useLate() ? <Text style={styles.kind}>Sending…</Text> : null;
}

export function QueueRows({
  queue,
  going,
  onEdit,
}: {
  queue: ChatQueue;
  going: readonly GoingMessage[];
  onEdit: (message: string, queue: "steering" | "followUp") => void;
}) {
  const items = queuedMessages(queue, going);
  // All of them, in a box that scrolls once it is full.
  const [all, setAll] = useState(false);
  if (items.length === 0) return null;
  return (
    <View style={styles.rows}>
      <ScrollView
        automaticallyAdjustsScrollIndicatorInsets={false}
        style={styles.list}
        contentContainerStyle={styles.rows}
        keyboardShouldPersistTaps="handled"
      >
        {(all ? items : items.slice(0, SHOWN)).map((item) => {
          const words = item.notice !== null ? item.notice.text : attachedSummary(item.message);
          return (
            <View key={item.key} style={styles.row}>
              <Text style={styles.kind}>
                {item.notice !== null
                  ? "Notice"
                  : item.queue === "steering"
                    ? "Steer"
                    : "Follow-up"}
              </Text>
              <Text style={styles.words} numberOfLines={1}>
                {words}
                {item.pictures > 0 ? `  · ${item.pictures} 🖼` : ""}
              </Text>
              {item.going ? <Sending /> : null}
              {item.notice === null ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Edit queued message: ${words}`}
                  onPress={() => onEdit(item.message, item.queue)}
                  hitSlop={8}
                  style={styles.edit}
                >
                  <Icon name="pencil" size={13} color={colors.muted} />
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </ScrollView>
      {items.length > SHOWN ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: all }}
          onPress={() => setAll(!all)}
          hitSlop={8}
        >
          <Text style={styles.more}>{all ? "Show fewer" : `and ${items.length - SHOWN} more`}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rows: { gap: 4 },
  // About six rows; more than that scroll, so the chat stays in sight above them.
  list: { flexGrow: 0, maxHeight: 220 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 34,
    paddingLeft: 12,
    paddingRight: 4,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  kind: { color: colors.muted, fontSize: 12 },
  words: { flex: 1, color: colors.text, fontSize: 14 },
  edit: { width: 30, height: 30, alignItems: "center", justifyContent: "center" },
  more: { alignSelf: "center", color: colors.muted, fontSize: 12 },
});
