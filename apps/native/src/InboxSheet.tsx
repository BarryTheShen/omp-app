/**
 * The inbox, from the bell at the foot of the chat list (`docs/using.md`, "The inbox"): the chats that wait for you,
 * then the turns that ended while you were in another chat, the newest first. A row takes you to its chat; Clear
 * empties the finished rows (a chat that waits for your answer stays until you answer it).
 */
import type { ThreadId } from "@omp-app/contracts";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { INBOX_SAID, type InboxEntry, inbox, useInbox } from "../../ui/src/inbox/inbox";
import { Sheet, SheetHead } from "./Sheet";
import { colors } from "./theme";

const DOT: Record<InboxEntry["state"], string> = {
  waiting: colors.warning,
  done: colors.accent,
  error: colors.danger,
  crashed: colors.danger,
  unstarted: colors.danger,
};

const time = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export function InboxSheet({
  visible,
  onClose,
  onOpenChat,
}: {
  visible: boolean;
  onClose: () => void;
  onOpenChat: (threadId: ThreadId) => void;
}) {
  const entries = useInbox();
  const settled = entries.some((entry) => entry.state !== "waiting");
  return (
    <Sheet visible={visible} onClose={onClose}>
      <SheetHead
        title="Inbox"
        left={{ label: "Clear", disabled: !settled, onPress: () => inbox.clear() }}
        right={{ label: "Done", onPress: onClose }}
      />
      {entries.length === 0 ? (
        <Text style={styles.empty}>Nothing needs you.</Text>
      ) : (
        <ScrollView
          automaticallyAdjustsScrollIndicatorInsets={false}
          keyboardShouldPersistTaps="handled"
          accessibilityLabel="Chats that need a look"
        >
          {entries.map((entry) => (
            <Pressable
              key={entry.threadId + entry.state}
              accessibilityRole="button"
              accessibilityLabel={`${entry.title}, ${INBOX_SAID[entry.state]}`}
              onPress={() => {
                onClose();
                onOpenChat(entry.threadId);
              }}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <View style={styles.line}>
                <View style={[styles.dot, { backgroundColor: DOT[entry.state] }]} />
                <Text style={styles.name} numberOfLines={1}>
                  {entry.title}
                </Text>
                <Text style={styles.when}>{time(entry.at)}</Text>
              </View>
              <Text style={styles.said}>{INBOX_SAID[entry.state]}</Text>
              {entry.reason === "" ? null : (
                <Text style={styles.reason} numberOfLines={2}>
                  {entry.reason}
                </Text>
              )}
            </Pressable>
          ))}
        </ScrollView>
      )}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  empty: { color: colors.muted, fontSize: 15, padding: 16 },
  row: {
    gap: 2,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pressed: { backgroundColor: colors.surface },
  line: { flexDirection: "row", alignItems: "center", gap: 10 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  name: { flex: 1, color: colors.text, fontSize: 16 },
  when: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  said: { color: colors.muted, fontSize: 13, paddingLeft: 18 },
  reason: { color: colors.muted, fontSize: 12, paddingLeft: 18 },
});
