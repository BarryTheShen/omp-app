/**
 * The other chats that work in a Workbench thread, by name, as the web app's `ThreadChats`: a tap opens the chat, its
 * cross takes it off the thread (never the one that owns it), and "+ Share" adds one. Both chats then post in the
 * thread, and each hears what the other and the person write there.
 */
import type { AppClient } from "@omp-app/client";
import {
  type ThreadId,
  WORK_THREAD_SHARES_MAX,
  type WorkThreadSummary,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { useState } from "react";
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { chatName, useChatsToShare } from "../../ui/src/panels/workbench/shares";
import { Icon } from "./chrome";
import { useThreads } from "./inView";
import { colors } from "./theme";

const NO_CHATS: readonly ThreadId[] = [];

/** The chats a thread is shared with, the one that owns it aside. */
export const useSharedWith = (
  client: AppClient,
  id: WorkThreadSummary["id"],
): readonly ThreadId[] => useThreads(client, ({ shares }) => shares[id]?.with ?? NO_CHATS);

export function ThreadChats({
  client,
  summary,
  chatId,
  busy,
  run,
  onOpenChat,
}: {
  client: AppClient;
  summary: WorkThreadSummary;
  /** The chat whose Workbench the thread is open in; null from the dashboard. */
  chatId: ThreadId | null;
  busy: boolean;
  run: (work: () => Promise<unknown>) => void;
  onOpenChat: (threadId: ThreadId) => void;
}) {
  const [picking, setPicking] = useState(false);
  const list = useThreads(client, (threads) => threads.list);
  const shared = useSharedWith(client, summary.id);
  const { id, owner } = summary;
  const share = (chat: ThreadId, on: boolean) =>
    run(() => client.port(WorkThreadsPort).share({ id, chat, on }));
  // Seen from a chat it was shared with, the one that owns it stands here too.
  const shown =
    owner !== null && shared.some((chat) => chat === chatId) ? [owner, ...shared] : shared;
  return (
    <View style={styles.chats} accessibilityLabel="Shared with">
      {shown.map((chat) => {
        const itself = chat === chatId;
        const name = itself ? "This chat" : chatName(list, chat);
        return (
          <View key={chat} style={styles.chat}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={itself ? "Shared with this chat" : `Open ${name}`}
              disabled={itself}
              onPress={() => onOpenChat(chat)}
              hitSlop={6}
              style={styles.name}
            >
              <Icon name="bubble.left.and.bubble.right" size={11} color={colors.muted} />
              <Text style={styles.nameText} numberOfLines={1}>
                {name}
              </Text>
            </Pressable>
            {chat === owner ? null : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Stop sharing with ${itself ? "this chat" : name}`}
                disabled={busy}
                onPress={() => share(chat, false)}
                hitSlop={8}
              >
                <Icon name="xmark" size={9} color={colors.muted} />
              </Pressable>
            )}
          </View>
        );
      })}
      {shared.length >= WORK_THREAD_SHARES_MAX ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share with a chat"
          disabled={busy}
          onPress={() => setPicking(true)}
          style={styles.chat}
        >
          <Text style={styles.nameText}>+ Share</Text>
        </Pressable>
      )}
      <Modal
        visible={picking}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setPicking(false)}
      >
        <ChatChoice
          client={client}
          summary={summary}
          shared={shared}
          onCancel={() => setPicking(false)}
          onPick={(chat) => {
            setPicking(false);
            share(chat, true);
          }}
        />
      </Modal>
    </View>
  );
}

/** The chats to pick one more from, found by name. */
function ChatChoice({
  client,
  summary,
  shared,
  onCancel,
  onPick,
}: {
  client: AppClient;
  summary: WorkThreadSummary;
  shared: readonly ThreadId[];
  onCancel: () => void;
  onPick: (chat: ThreadId) => void;
}) {
  const [words, setWords] = useState("");
  const list = useThreads(client, (threads) => threads.list);
  const { chats, reading } = useChatsToShare(client, list, summary.owner, shared, true);
  const wanted = words.trim().toLowerCase();
  const found = chats.filter(({ name }) => name.toLowerCase().includes(wanted));
  return (
    <View style={styles.sheet}>
      <View style={styles.head}>
        <Pressable accessibilityRole="button" onPress={onCancel} hitSlop={10}>
          <Text style={styles.cancel}>Cancel</Text>
        </Pressable>
        <Text style={styles.heading} accessibilityRole="header">
          Share with a chat
        </Text>
      </View>
      <Text style={styles.note}>
        Both chats then work in this thread, and each hears what the other and you write there.
      </Text>
      <TextInput
        style={styles.search}
        value={words}
        onChangeText={setWords}
        placeholder="Search chats"
        placeholderTextColor={colors.muted}
        accessibilityLabel="Search chats"
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
      />
      <FlatList
        data={found}
        keyExtractor={({ id }) => id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets
        ListEmptyComponent={
          <Text style={styles.note}>{reading ? "Reading the chats…" : "No chat matches."}</Text>
        }
        renderItem={({ item }) => (
          <Pressable
            accessibilityRole="button"
            onPress={() => onPick(item.id)}
            style={({ pressed }) => [styles.choice, pressed && styles.pressed]}
          >
            <Text style={styles.choiceText} numberOfLines={2}>
              {item.name}
            </Text>
          </Pressable>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  chats: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chat: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    maxWidth: "100%",
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  name: { flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 1 },
  nameText: { color: colors.text, fontSize: 12, flexShrink: 1 },
  sheet: { flex: 1, backgroundColor: colors.background, padding: 16, gap: 12 },
  head: { flexDirection: "row", alignItems: "center", gap: 14 },
  heading: { color: colors.text, fontSize: 17, fontWeight: "600" },
  cancel: { color: colors.accent, fontSize: 17 },
  note: { color: colors.muted, fontSize: 14 },
  search: {
    color: colors.text,
    fontSize: 16,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  choice: {
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  choiceText: { color: colors.text, fontSize: 16 },
  pressed: { opacity: 0.6 },
});
