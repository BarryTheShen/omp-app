/** The chats, newest first and pinned on top; a tap opens one. */
import { FlashList } from "@shopify/flash-list";
import { useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { colors } from "./theme";
import type { ChatList, ChatRow } from "./useChatList";

/** "now", "5 min", "3 h", "Yesterday", or the date: how long ago a chat last changed. */
export function ago(iso: string | null, now = Date.now()): string {
  if (iso === null) return "now";
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
  if (minutes < 48 * 60) return "Yesterday";
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function ChatListScreen({
  list,
  onOpen,
}: {
  list: ChatList;
  onOpen: (row: ChatRow) => void;
}) {
  const [refreshing, setRefreshing] = useState(false);

  if (!list.loaded)
    return (
      <View style={styles.center}>
        {list.problem === null ? (
          <ActivityIndicator color={colors.muted} />
        ) : (
          <Text style={styles.problem}>{list.problem}</Text>
        )}
      </View>
    );

  return (
    <FlashList
      data={list.rows}
      keyExtractor={(row) => row.id}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={
        <RefreshControl
          tintColor={colors.muted}
          refreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void list.refresh().finally(() => setRefreshing(false));
          }}
        />
      }
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      ListEmptyComponent={<Text style={styles.empty}>No chats in this folder yet.</Text>}
      renderItem={({ item }) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={item.title}
          onPress={() => onOpen(item)}
          style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        >
          <View style={styles.rowTop}>
            <Text style={styles.title} numberOfLines={1}>
              {item.pinned ? "📌 " : ""}
              {item.title}
            </Text>
            <Text style={styles.when}>{ago(item.updatedAt)}</Text>
          </View>
          {item.running ? <Text style={styles.running}>● Working</Text> : null}
        </Pressable>
      )}
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  problem: { color: colors.danger, fontSize: 15 },
  empty: { color: colors.muted, fontSize: 15, padding: 24 },
  separator: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border, marginLeft: 16 },
  row: { paddingHorizontal: 16, paddingVertical: 13, gap: 3 },
  pressed: { backgroundColor: colors.surface },
  rowTop: { flexDirection: "row", alignItems: "baseline", gap: 10 },
  title: { flex: 1, color: colors.text, fontSize: 17 },
  when: { color: colors.muted, fontSize: 14, fontVariant: ["tabular-nums"] },
  running: { color: colors.accent, fontSize: 14 },
});
