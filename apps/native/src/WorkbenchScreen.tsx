/**
 * One chat's Workbench, as the omp app's: its threads on Open and Closed tabs (open ones that wait on you first), each
 * marked by its kind and lit amber when it waits on you or in the accent with news, how far its work is and its
 * sub-threads under it; a search (words, or kind:bug tag:ios is:waiting, which the Filter menu writes); New thread; and
 * a box at the foot that opens a thread from what is typed.
 */
import type { AppClient } from "@omp-app/client";
import { type ThreadId, type WorkThreadSummary, WorkThreadsPort } from "@omp-app/contracts";
import { FlashList } from "@shopify/flash-list";
import { useMemo, useState } from "react";
import {
  ActionSheetIOS,
  ActivityIndicator,
  KeyboardAvoidingView,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  emptyQuery,
  hasFilter,
  matchesQuery,
  parseQuery,
  toggleFilter,
  useThreadSearch,
} from "../../ui/src/panels/workbench/search";
import {
  FILTERS,
  type Filter,
  filtered,
  isNew,
  litOf,
  nested,
  sinceText,
  subsOf,
  tabName,
  threadFromMessage,
  useMinute,
  useWorkThreadList,
  waitsOnYou,
} from "../../ui/src/panels/workbench/threads";
import { KINDS, kindLabel, tagsInUse, titleOf } from "../../ui/src/panels/workbench/words";
import { Icon } from "./chrome";
import { NewThreadSheet } from "./NewThreadSheet";
import { ThreadBox } from "./ThreadBox";
import { colors } from "./theme";
import { KindMark, litTint, ProgressLine } from "./threadMarks";

export function WorkbenchScreen({
  client,
  chatId,
  onOpen,
}: {
  client: AppClient;
  chatId: ThreadId;
  onOpen: (thread: WorkThreadSummary) => void;
}) {
  const { list, missing } = useWorkThreadList(client);
  const now = useMinute();
  const [tab, setTab] = useState<Filter>("Open");
  const [text, setText] = useState("");
  const [creating, setCreating] = useState(false);
  const query = useMemo(() => parseQuery(text), [text]);
  const found = useThreadSearch(client, query.words);
  const own = useMemo(
    () => (list?.threads ?? []).filter((thread) => thread.owner === chatId),
    [list, chatId],
  );
  const matched = emptyQuery(query)
    ? own
    : own.filter((thread) => matchesQuery(thread, query, found));
  const rows = nested(filtered(matched, tab));

  const filterMenu = () => {
    const tags = tagsInUse(own);
    const options = [
      { label: "Waiting on me", token: "is:waiting" },
      ...KINDS.map((one) => ({
        label: one.kind === "new" ? "New (not sorted)" : one.label,
        token: `kind:${one.kind}`,
      })),
      ...tags.map((tag) => ({ label: `#${tag}`, token: `tag:${tag}` })),
    ];
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: "Filter",
        message: tags.length === 0 ? "No tags yet: add one in a thread." : undefined,
        options: [
          ...options.map((one) => `${hasFilter(text, one.token) ? "✓ " : ""}${one.label}`),
          "Cancel",
        ],
        cancelButtonIndex: options.length,
      },
      (index) => {
        const chosen = options[index];
        if (chosen !== undefined) setText((was) => toggleFilter(was, chosen.token));
      },
    );
  };

  /** A thread from the box's words (its first line the title) and pictures, kind New: this chat sorts it. */
  const openFromMessage = async (
    words: string,
    images: { data: string; mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp" }[],
  ) => {
    const made = threadFromMessage(words);
    const title = made?.title ?? (images.length === 1 ? "An image" : `${images.length} images`);
    const summary = await client.port(WorkThreadsPort).open({
      title,
      kind: "new",
      text: made?.text ?? words.trim(),
      to: { kind: "chat", threadId: chatId },
      ...(images.length === 0 ? {} : { images }),
    });
    onOpen(summary);
  };

  if (list === null)
    return (
      <View style={styles.center}>
        {missing ? (
          <Text style={styles.empty}>
            This app server has no Workbench yet; it needs an update.
          </Text>
        ) : (
          <ActivityIndicator color={colors.muted} />
        )}
      </View>
    );
  return (
    <KeyboardAvoidingView style={styles.screen} behavior="padding" keyboardVerticalOffset={100}>
      <View style={styles.bar}>
        <View style={styles.search}>
          <Icon name="magnifyingglass" size={14} color={colors.muted} />
          <TextInput
            style={styles.searchInput}
            value={text}
            onChangeText={setText}
            placeholder="Search, or kind:bug tag:ios"
            placeholderTextColor={colors.muted}
            accessibilityLabel="Search threads"
            clearButtonMode="while-editing"
            autoCapitalize="none"
            autoCorrect={false}
          />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Filter"
          onPress={filterMenu}
          hitSlop={8}
        >
          <Icon name="line.3.horizontal.decrease.circle" size={20} color={colors.text} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New thread"
          onPress={() => setCreating(true)}
          hitSlop={8}
        >
          <Icon name="plus.circle" size={20} color={colors.text} />
        </Pressable>
      </View>
      <View style={styles.tabs} accessibilityRole="tablist">
        {FILTERS.map((name) => (
          <Pressable
            key={name}
            accessibilityRole="tab"
            accessibilityState={{ selected: name === tab }}
            onPress={() => setTab(name)}
            style={[styles.tab, name === tab && styles.tabOn]}
          >
            <Text style={[styles.tabText, name === tab && styles.tabTextOn]}>
              {tabName(name, matched)}
            </Text>
          </Pressable>
        ))}
      </View>
      <FlashList
        data={rows}
        keyExtractor={(row) => row.thread.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        ListEmptyComponent={
          <Text style={styles.empty}>
            {emptyQuery(query)
              ? tab === "Open"
                ? "No open thread in this chat."
                : "No closed thread in this chat."
              : `No ${tab.toLowerCase()} thread matches.`}
          </Text>
        }
        renderItem={({ item }) => {
          const thread = item.thread;
          const waiting = waitsOnYou(thread);
          const lit = litOf(waiting, isNew(thread));
          const subs = subsOf(own, thread.id);
          const parent = item.under ? null : titleOf(own, thread.parent);
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${thread.title}, ${kindLabel(thread.kind)}${waiting ? ", waiting on you" : lit === "news" ? ", new since you read it" : ""}${item.under ? ", sub-thread" : ""}`}
              onPress={() => onOpen(thread)}
              style={({ pressed }) => [
                styles.row,
                item.under && styles.under,
                waiting && styles.waitingRow,
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.top}>
                <KindMark kind={thread.kind} color={litTint(lit)} />
                <Text
                  style={[
                    styles.title,
                    lit !== "quiet" && styles.fresh,
                    thread.state !== "open" && styles.closed,
                  ]}
                  numberOfLines={2}
                >
                  {thread.title}
                </Text>
                <Text style={styles.when}>{sinceText(thread.updatedAt, now)}</Text>
              </View>
              {waiting || thread.progress !== null ? (
                <View style={styles.line}>
                  {waiting ? (
                    <Text style={styles.waits}>
                      {thread.unanswered} {thread.unanswered === 1 ? "question" : "questions"} for
                      you
                    </Text>
                  ) : null}
                  {thread.progress === null ? null : <ProgressLine progress={thread.progress} />}
                </View>
              ) : null}
              {subs.total > 0 ? (
                <Text style={styles.meta}>
                  {subs.closed}/{subs.total} sub-threads closed
                </Text>
              ) : null}
              {parent === null ? null : <Text style={styles.meta}>Part of {parent}</Text>}
              {thread.last === null ? null : (
                <Text style={styles.last} numberOfLines={1}>
                  {thread.last.text}
                </Text>
              )}
            </Pressable>
          );
        }}
      />
      <ThreadBox
        label="Message the Workbench"
        placeholder="Tell this chat what you want…"
        sendLabel="Open a thread for it"
        hint="Opens a thread"
        onSend={openFromMessage}
        testID="workbench-message"
      />
      <NewThreadSheet
        client={client}
        chatId={chatId}
        visible={creating}
        onClose={() => setCreating(false)}
        onOpened={(summary) => {
          setCreating(false);
          onOpen(summary);
        }}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  empty: { color: colors.muted, fontSize: 15, padding: 24 },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    paddingTop: 8,
  },
  search: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: 15 },
  tabs: { flexDirection: "row", gap: 6, paddingHorizontal: 12, paddingVertical: 8 },
  tab: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 16 },
  tabOn: { backgroundColor: colors.surface },
  tabText: { color: colors.muted, fontSize: 14, fontVariant: ["tabular-nums"] },
  tabTextOn: { color: colors.text, fontWeight: "600" },
  row: {
    paddingHorizontal: 16,
    paddingVertical: 11,
    gap: 3,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  under: { marginLeft: 16, borderLeftWidth: 1, borderLeftColor: colors.border },
  waitingRow: {
    backgroundColor: "rgba(226,168,59,0.06)",
    borderLeftWidth: 2,
    borderLeftColor: colors.warning,
  },
  pressed: { backgroundColor: colors.surface },
  top: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { flex: 1, color: colors.text, fontSize: 16 },
  fresh: { fontWeight: "600" },
  closed: { color: colors.muted },
  when: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  line: { flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 22 },
  waits: { color: colors.warning, fontSize: 13, fontWeight: "600" },
  meta: { color: colors.muted, fontSize: 13, paddingLeft: 22 },
  last: { color: colors.muted, fontSize: 14, paddingLeft: 22 },
});
