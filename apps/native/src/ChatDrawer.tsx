/**
 * The chats in a drawer from the left (☰ or the edge swipe), as the ChatGPT, Claude and Notion apps keep them: a search
 * field, New chat, the chats newest first with the pinned on top, and the server at the bottom.
 */
import { FlashList } from "@shopify/flash-list";
import { useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "./chrome";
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

export function ChatDrawer({
  list,
  currentId,
  onOpen,
  onNew,
  onServer,
}: {
  list: ChatList;
  currentId: string | null;
  onOpen: (row: ChatRow) => void;
  onNew: () => void;
  onServer: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const words = query.trim().toLowerCase();
  const rows =
    words === "" ? list.rows : list.rows.filter((row) => row.title.toLowerCase().includes(words));

  return (
    <View style={[styles.drawer, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 4 }]}>
      <View style={styles.search}>
        <Icon name="magnifyingglass" size={15} color={colors.muted} />
        <TextInput
          style={styles.searchInput}
          value={query}
          onChangeText={setQuery}
          placeholder="Search chats"
          accessibilityLabel="Search chats"
          placeholderTextColor={colors.muted}
          clearButtonMode="while-editing"
          returnKeyType="search"
          autoCorrect={false}
        />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Start a new chat"
        onPress={onNew}
        style={({ pressed }) => [styles.item, pressed && styles.pressed]}
      >
        <Icon name="square.and.pencil" size={17} />
        <Text style={styles.itemText}>New chat</Text>
      </Pressable>
      <Text style={styles.section}>Recent</Text>
      <View style={styles.list}>
        {!list.loaded ? (
          <View style={styles.center}>
            {list.problem === null ? (
              <ActivityIndicator color={colors.muted} />
            ) : (
              <Text style={styles.problem}>{list.problem}</Text>
            )}
          </View>
        ) : (
          <FlashList
            data={rows}
            keyExtractor={(row) => row.id}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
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
            ListEmptyComponent={
              <Text style={styles.empty}>
                {words === "" ? "No chats in this folder yet." : "No chats match."}
              </Text>
            }
            renderItem={({ item }) => (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${item.title}, ${item.running ? "working" : ago(item.updatedAt)}`}
                onPress={() => onOpen(item)}
                style={({ pressed }) => [
                  styles.row,
                  item.id === currentId && styles.current,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.title} numberOfLines={1}>
                  {item.pinned ? "📌 " : ""}
                  {item.title}
                </Text>
                {item.running ? (
                  <View style={styles.dot} />
                ) : (
                  <Text style={styles.when}>{ago(item.updatedAt)}</Text>
                )}
              </Pressable>
            )}
          />
        )}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Forget server"
        onPress={onServer}
        style={({ pressed }) => [styles.item, styles.foot, pressed && styles.pressed]}
      >
        <Icon name="server.rack" size={16} color={colors.muted} />
        <Text style={styles.footText}>Forget server…</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  drawer: { flex: 1, backgroundColor: colors.background, paddingHorizontal: 10 },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 40,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: 16 },
  item: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: 10,
    marginTop: 6,
  },
  itemText: { color: colors.text, fontSize: 16, fontWeight: "500" },
  section: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: "600",
    paddingHorizontal: 8,
    paddingTop: 14,
    paddingBottom: 4,
  },
  list: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  problem: { color: colors.danger, fontSize: 15 },
  empty: { color: colors.muted, fontSize: 15, padding: 8 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  current: { backgroundColor: colors.surface },
  pressed: { backgroundColor: colors.surface, opacity: 0.8 },
  title: { flex: 1, color: colors.text, fontSize: 16 },
  when: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
  foot: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    borderRadius: 0,
  },
  footText: { color: colors.muted, fontSize: 15 },
});
