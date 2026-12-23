/**
 * What waits above the box, as the omp app shows it: the messages in omp's queues (a steer goes in after the running
 * step, a follow-up after the turn; Edit takes one back into the box, pictures included; a notice is not yours to
 * take), and the paused row (how long, what waits, Resume).
 */
import { attachedSummary } from "@omp-app/contracts";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { pauseClock } from "../../ui/src/chat/pauseClock";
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
      <Text style={styles.count}>
        {items.length} {items.length === 1 ? "message waits" : "messages wait"} for the reply's end
      </Text>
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

/**
 * omp's pause: how long, why when the app paused the chat (its usage pause: "At 95% of anthropic's 5-hour limit ·
 * resumes at 14:01"), what waits, and Resume.
 */
export function PausedRow({
  pausedAt,
  held,
  reason,
  onResume,
}: {
  pausedAt: number;
  held: readonly string[];
  reason?: string | undefined;
  onResume: () => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <View style={styles.paused} accessibilityRole="summary">
      <Icon name="pause.fill" size={12} color={colors.warning} />
      <Text style={styles.pausedHead}>Paused</Text>
      <Text style={styles.clock}>{pauseClock(now - pausedAt)}</Text>
      <Text style={styles.pausedWords} numberOfLines={2}>
        {[
          reason,
          held.length === 0
            ? reason === undefined
              ? "Every agent holds at its next step"
              : undefined
            : held.length === 1
              ? "1 message waits"
              : `${held.length} messages wait`,
        ]
          .filter((part) => part !== undefined)
          .join(" · ")}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Resume"
        onPress={onResume}
        hitSlop={8}
        style={({ pressed }) => [styles.resume, pressed && styles.pressed]}
      >
        <Text style={styles.resumeText}>Resume</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  rows: { gap: 4 },
  // About six rows; more than that scroll, so the chat stays in sight above them.
  list: { flexGrow: 0, maxHeight: 220 },
  count: { alignSelf: "center", color: colors.muted, fontSize: 12 },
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
  paused: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 36,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  pausedHead: { color: colors.text, fontSize: 14, fontWeight: "600" },
  clock: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  pausedWords: { flex: 1, color: colors.muted, fontSize: 13 },
  resume: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: colors.border,
  },
  pressed: { opacity: 0.7 },
  resumeText: { color: colors.text, fontSize: 14, fontWeight: "500" },
});
