/** One chat's Workbench: its threads, open first, each with what waits on the person and how far its work is. */
import type { AppClient } from "@omp-app/client";
import type { ThreadId, WorkThreadSummary } from "@omp-app/contracts";
import { FlashList } from "@shopify/flash-list";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { ago } from "./ChatDrawer";
import { colors } from "./theme";
import { useThreadList } from "./workbench";

export function WorkbenchScreen({
  client,
  chatId,
  onOpen,
}: {
  client: AppClient;
  chatId: ThreadId;
  onOpen: (thread: WorkThreadSummary) => void;
}) {
  const { threads, loaded, problem, retry } = useThreadList(client);
  const mine = threads.filter((thread) => thread.owner === chatId);
  const rows = [
    ...mine.filter((thread) => thread.state === "open"),
    ...mine.filter((thread) => thread.state !== "open"),
  ];
  if (!loaded)
    return (
      <View style={styles.center}>
        {problem === null ? (
          <ActivityIndicator color={colors.muted} />
        ) : (
          <Pressable accessibilityRole="button" onPress={retry} hitSlop={10}>
            <Text style={styles.empty}>{problem} Tap to retry.</Text>
          </Pressable>
        )}
      </View>
    );
  return (
    <FlashList
      data={rows}
      keyExtractor={(thread) => thread.id}
      contentInsetAdjustmentBehavior="automatic"
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      ListEmptyComponent={<Text style={styles.empty}>No threads in this chat yet.</Text>}
      renderItem={({ item }) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={item.title}
          onPress={() => onOpen(item)}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <View style={styles.top}>
            <Text style={[styles.title, item.state !== "open" && styles.closed]} numberOfLines={2}>
              {item.title}
            </Text>
            <Text style={styles.when}>{ago(new Date(item.updatedAt).toISOString())}</Text>
          </View>
          <Text style={styles.meta} numberOfLines={1}>
            {[
              item.kind,
              item.state === "open" ? null : "closed",
              item.progress === null ? null : `${item.progress.done}/${item.progress.total}`,
            ]
              .filter((part) => part !== null)
              .join(" · ")}
            {item.unanswered > 0 ? (
              <Text style={styles.waits}>
                {`  ${item.unanswered} ${item.unanswered === 1 ? "question waits" : "questions wait"} on you`}
              </Text>
            ) : null}
          </Text>
          {item.last === null ? null : (
            <Text style={styles.last} numberOfLines={2}>
              {item.last.text}
            </Text>
          )}
        </Pressable>
      )}
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  empty: { color: colors.muted, fontSize: 15, padding: 24 },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 16 },
  row: { paddingHorizontal: 16, paddingVertical: 12, gap: 3 },
  pressed: { backgroundColor: colors.surface },
  top: { flexDirection: "row", alignItems: "baseline", gap: 10 },
  title: { flex: 1, color: colors.text, fontSize: 17 },
  closed: { color: colors.muted },
  when: { color: colors.muted, fontSize: 14 },
  meta: { color: colors.muted, fontSize: 13 },
  waits: { color: colors.accent, fontWeight: "600" },
  last: { color: colors.muted, fontSize: 14 },
});
