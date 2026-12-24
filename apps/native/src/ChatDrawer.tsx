/**
 * The chats in a drawer from the left (☰ or the edge swipe), as the ChatGPT, Claude and Notion apps keep them, with the
 * omp app's folder, sections and menu: the folder at the top (a tap picks another), a search field, New chat; "Needs
 * you" (chats waiting for your answer), "Pinned", "Running in other folders" and "Chats", each row marked by what its
 * chat does now; a touch-and-hold opens a chat's menu (Pin, Rename, Stop running, Add to the to-do list, Delete…). The
 * server is at the bottom. A search also asks the server for chats close in meaning (the web's `useMeaningSearch`):
 * those the titles did not find show under "By meaning", each with the passage that matched. In a wide window
 * (`layout.ts`) the same list is a column beside the chats: a button at its head hides it, a tap opens a chat in the
 * window in front, and a chat's menu can open it beside the others.
 */

import type { AppClient } from "@omp-app/client";
import type { ChatSearchMatch, FolderPath, ThreadId } from "@omp-app/contracts";
import { useDrawerStatus } from "@react-navigation/drawer";
import { FlashList } from "@shopify/flash-list";
import * as Haptics from "expo-haptics";
import { type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";
import {
  ActionSheetIOS,
  ActivityIndicator,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { dashboardLabel } from "../../ui/src/dashboard/waiting";
import { useInbox } from "../../ui/src/inbox/inbox";
import { useDrawn } from "../../ui/src/perf/drawn";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { snippet, useMeaningSearch } from "../../ui/src/sidebar/meaning";
import { chatActions, confirmDelete } from "./chatActions";
import type { ChatMark, ChatRow } from "./chatRows";
import { Icon } from "./chrome";
import { drawerItems } from "./drawerItems";
import { FolderPicker } from "./FolderPicker";
import { useFolded } from "./foldedSections";
import { type Place, placesFound } from "./goTo";
import { InboxSheet } from "./InboxSheet";
import { SwipeRow } from "./SwipeRow";
import { colors } from "./theme";
import type { ChatList } from "./useChatList";
import { useViewJumps } from "./viewJumps";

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

const MARK_WORDS: Record<NonNullable<ChatMark>, string> = {
  waiting: "waits for you",
  paused: "paused",
  running: "working",
  continuing: "continues after its usage limit",
};

type ChatDrawerProps = Omit<Parameters<typeof ChatDrawer>[0], "shown" | "column">;

/** The chats in the drawer over the chat, as the phone has them. */
export function SlidingChats(props: ChatDrawerProps) {
  const status = useDrawerStatus();
  return <ChatDrawer {...props} shown={status === "open"} column={null} />;
}

export function ChatDrawer({
  client,
  list,
  shown,
  column,
  currentId,
  onOpen,
  onNew,
  onServer,
  waiting,
  onDashboard,
  onOpenChatId,
  onSettings,
  onGo,
}: {
  /** The server, for the search by meaning. */
  client: AppClient;
  list: ChatList;
  /** The list is on the screen. */
  shown: boolean;
  /** As a column of a wide window; null in the drawer. */
  column: {
    readonly onHide: () => void;
    /** Opens a chat in a window of its own beside those there (its menu's Open beside). */
    readonly onBeside: (row: ChatRow) => void;
    /** The chats open now: marked, and without Open beside. */
    readonly openIds: ReadonlySet<string>;
  } | null;
  currentId: string | null;
  onOpen: (row: ChatRow) => void;
  onNew: () => void;
  onServer: () => void;
  /** What waits for you on the dashboard: questions, threads asking you, to-dos due. */
  waiting: number;
  onDashboard: () => void;
  /** A chat by its id: an inbox row, a match by meaning. */
  onOpenChatId: (threadId: ThreadId, folder?: FolderPath) => void;
  onSettings: () => void;
  /** One of the app's own places, which the search finds too (`goTo.ts`). */
  onGo: (place: Place) => void;
}) {
  const insets = useSafeAreaInsets();
  useDrawn("chat list");
  useWaitProbe(client, "chats: list", shown && !list.loaded && list.problem === null, "chats");
  const inboxRows = useInbox();
  const [inboxOpen, setInboxOpen] = useState(false);
  // A light tick when the drawer settles open or closed (a swipe or ☰), as iOS's own sidebars do; not at the start.
  const was = useRef(shown);
  useEffect(() => {
    if (was.current === shown) return;
    was.current = shown;
    void Haptics.selectionAsync();
  }, [shown]);
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [folded, fold] = useFolded();
  const items = drawerItems(list, query, folded);
  const meaning = useMeaningSearch(client, query);
  const places = placesFound(query, column !== null);
  // Whether the reader is scrolling the list: its rows' moves are then theirs.
  const scrolling = useRef(false);
  const firstJumps = useViewJumps(client, "chat-list-first", {
    scrolling: () => scrolling.current,
  });
  const shownByTitle = new Set(
    items.flatMap((item) => (item.kind === "header" || item.kind === "note" ? [] : [item.row.id])),
  );

  const run = (what: string, action: () => Promise<void>) => {
    setProblem(null);
    action().then(
      () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
      (error: unknown) =>
        setProblem(`${what}: ${error instanceof Error ? error.message : String(error)}`),
    );
  };

  /** Pin or unpin: the menu's first item, and a row's swipe action. */
  const togglePin = (row: ChatRow) =>
    run("Could not pin it", () => list.setPinned(row.id, !row.pinned));
  /** Delete, after asking: the menu's last item, and a row's swipe action. */
  const askDelete = (row: ChatRow) => confirmDelete(row, list, run);

  /** A chat's menu, as the omp app's touch-and-hold on a phone. In a wide window it points at the row (`anchor`). */
  const openMenu = (row: ChatRow, anchor: number | null) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const options = [
      ...(column === null || column.openIds.has(row.id)
        ? []
        : [{ label: "Open beside", destructive: false, act: () => column.onBeside(row) }]),
      ...chatActions(row, list, run),
    ];
    const labels = [...options.map((option) => option.label), "Cancel"];
    const destructive = options.findIndex((option) => option.destructive === true);
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: row.title,
        options: labels,
        cancelButtonIndex: options.length,
        ...(destructive === -1 ? {} : { destructiveButtonIndex: destructive }),
        ...(column === null || anchor === null ? {} : { anchor }),
      },
      (index) => options[index]?.act(),
    );
  };

  return (
    <View style={[styles.drawer, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 4 }]}>
      {column === null ? (
        <FolderPicker list={list} />
      ) : (
        <View style={styles.head}>
          <View style={styles.grow}>
            <FolderPicker list={list} />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Hide the chat list"
            onPress={column.onHide}
            hitSlop={4}
            style={({ pressed }) => [styles.hide, pressed && styles.pressed]}
          >
            <Icon name="sidebar.left" size={18} color={colors.muted} />
          </Pressable>
        </View>
      )}
      <View style={styles.search}>
        <Icon name="magnifyingglass" size={15} color={colors.muted} />
        <TextInput
          style={styles.searchInput}
          // Uncontrolled: a field given back its own text while the list re-filters lost letters typed fast.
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
      {places.map(({ label, icon, place }) => (
        <Pressable
          key={label}
          accessibilityRole="button"
          accessibilityLabel={`Go to ${label}`}
          onPress={() => onGo(place)}
          style={({ pressed }) => [styles.item, styles.place, pressed && styles.pressed]}
        >
          <Icon name={icon} size={17} color={colors.muted} />
          <Text style={styles.itemText} numberOfLines={1}>
            {label}
          </Text>
        </Pressable>
      ))}
      {problem === null ? null : (
        <Text style={styles.problem} numberOfLines={3}>
          {problem}
        </Text>
      )}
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
            automaticallyAdjustsScrollIndicatorInsets={false}
            data={items}
            // Read from the top: a row added above (a chat pinned, one waiting for you) shows instead of pushing the
            // view down, as FlashList's default keeps the rows on screen in place.
            maintainVisibleContentPosition={{ disabled: true }}
            keyExtractor={(item) => item.key}
            getItemType={(item) => item.kind}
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
                {query.trim() === "" ? "No chats in this folder yet." : "No chats match."}
              </Text>
            }
            ListFooterComponent={
              <ByMeaning
                search={meaning}
                query={query}
                shownByTitle={shownByTitle}
                onOpen={onOpenChatId}
                onSettings={onSettings}
              />
            }
            onScrollBeginDrag={() => {
              scrolling.current = true;
            }}
            onScrollEndDrag={({ nativeEvent }) => {
              if (Math.abs(nativeEvent.velocity?.y ?? 0) < 0.01) scrolling.current = false;
            }}
            onMomentumScrollEnd={() => {
              scrolling.current = false;
            }}
            renderItem={({ item, index }) => {
              const drawn = ((): ReactElement | null => {
                if (item.kind === "header")
                  return (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: !item.folded }}
                      accessibilityLabel={
                        item.folded ? `${item.title}, ${item.count} folded` : item.title
                      }
                      onPress={() => fold(item.title)}
                      style={styles.sectionHead}
                    >
                      <Icon
                        name={item.folded ? "chevron.right" : "chevron.down"}
                        size={10}
                        color={colors.muted}
                      />
                      <Text style={styles.section}>{item.title}</Text>
                      {item.folded ? <Text style={styles.section}>{item.count}</Text> : null}
                    </Pressable>
                  );
                if (item.kind === "note") return <Text style={styles.empty}>{item.text}</Text>;
                const row = item.row;
                const state = row.mark === null ? ago(row.updatedAt) : MARK_WORDS[row.mark];
                return (
                  <ChatSwipe
                    key={row.id}
                    pinned={row.pinned}
                    deletable={row.file !== null}
                    onPin={() => togglePin(row)}
                    onDelete={() => askDelete(row)}
                  >
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${row.title}, ${state}`}
                      accessibilityHint="Swipe right for Pin and Delete; touch and hold for the chat's menu"
                      onPress={() => onOpen(row)}
                      onLongPress={({ nativeEvent }) =>
                        openMenu(row, Number(nativeEvent.target) || null)
                      }
                      delayLongPress={350}
                      style={({ pressed }) => [
                        styles.row,
                        row.id === currentId && styles.current,
                        pressed && styles.pressed,
                      ]}
                    >
                      {column !== null && column.openIds.size > 1 && column.openIds.has(row.id) ? (
                        <View style={styles.openBeside} />
                      ) : null}
                      <View style={styles.rowText}>
                        <Text style={styles.title} numberOfLines={1}>
                          {row.title}
                        </Text>
                        {row.elsewhere === null ? null : (
                          <Text style={styles.folder} numberOfLines={1}>
                            {row.elsewhere.slice(row.elsewhere.lastIndexOf("/") + 1)}
                          </Text>
                        )}
                      </View>
                      <Mark mark={row.mark} />
                      {row.mark === null ? (
                        <Text style={styles.when}>{ago(row.updatedAt)}</Text>
                      ) : null}
                    </Pressable>
                  </ChatSwipe>
                );
              })();
              // The list's top row: the whole list moving while chats load in shows as it moving (`viewJumps.ts`).
              return index === 0 ? (
                <Animated.View ref={firstJumps.ref} onLayout={firstJumps.onLayout}>
                  {drawn}
                </Animated.View>
              ) : (
                drawn
              );
            }}
          />
        )}
      </View>
      <View style={styles.footRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={dashboardLabel(waiting)}
          onPress={onDashboard}
          style={({ pressed }) => [
            styles.item,
            styles.foot,
            styles.grow,
            pressed && styles.pressed,
          ]}
        >
          <Icon name="gauge.with.dots.needle.50percent" size={16} color={colors.muted} />
          <Text style={styles.footText} numberOfLines={1}>
            Dashboard
          </Text>
          {waiting > 0 ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{waiting}</Text>
            </View>
          ) : null}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={inboxRows.length === 0 ? "Inbox" : `Inbox: ${inboxRows.length}`}
          onPress={() => setInboxOpen(true)}
          style={({ pressed }) => [styles.item, styles.foot, pressed && styles.pressed]}
        >
          <Icon
            name="bell"
            size={16}
            color={inboxRows.some((row) => row.state === "waiting") ? colors.warning : colors.muted}
          />
          {inboxRows.length > 0 ? (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{inboxRows.length}</Text>
            </View>
          ) : null}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Settings"
          onPress={onSettings}
          style={({ pressed }) => [styles.item, styles.foot, pressed && styles.pressed]}
        >
          <Icon name="gearshape" size={16} color={colors.muted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Forget server"
          onPress={onServer}
          style={({ pressed }) => [styles.item, styles.foot, pressed && styles.pressed]}
        >
          <Icon name="server.rack" size={16} color={colors.muted} />
        </Pressable>
      </View>
      <InboxSheet
        visible={inboxOpen}
        onClose={() => setInboxOpen(false)}
        onOpenChat={onOpenChatId}
      />
    </View>
  );
}

/** The search by meaning's part of the list: its state, or the chats the titles did not find, each with its passage. */
function ByMeaning({
  search,
  query,
  shownByTitle,
  onOpen,
  onSettings,
}: {
  search: ReturnType<typeof useMeaningSearch>;
  query: string;
  shownByTitle: ReadonlySet<string>;
  onOpen: (threadId: ThreadId, folder: FolderPath) => void;
  onSettings: () => void;
}) {
  if (search.kind === "idle") return null;
  if (search.kind === "searching") return <Text style={styles.empty}>Searching by meaning…</Text>;
  if (search.kind === "off")
    return (
      <Pressable accessibilityRole="button" onPress={onSettings}>
        <Text style={styles.empty}>
          Search by meaning is off. <Text style={styles.link}>Settings</Text>
        </Text>
      </Pressable>
    );
  if (search.kind === "failed")
    return <Text style={styles.empty}>Search by meaning failed: {search.message}</Text>;
  const matches: readonly ChatSearchMatch[] = search.matches.filter(
    (match) => !shownByTitle.has(match.threadId),
  );
  if (matches.length === 0) return null;
  return (
    <View>
      <Text style={styles.section}>By meaning</Text>
      {matches.map((match) => (
        <Pressable
          key={match.threadId}
          accessibilityRole="button"
          accessibilityLabel={match.title === "" ? "Untitled chat" : match.title}
          onPress={() => onOpen(match.threadId, match.folder)}
          style={({ pressed }) => [styles.meaningRow, pressed && styles.pressed]}
        >
          <Text style={styles.title} numberOfLines={1}>
            {match.title === "" ? "Untitled chat" : match.title}
          </Text>
          <Text style={styles.passage} numberOfLines={2}>
            {snippet(match.passage, query).map((part, index) =>
              part.marked ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text, in order
                <Text key={index} style={styles.marked}>
                  {part.text}
                </Text>
              ) : (
                part.text
              ),
            )}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/**
 * A chat's row, which a swipe to the right opens on Pin (or Unpin) and Delete at its left; a tap on one shuts the row
 * and does it (Delete asks first). To the right, as the chats list shuts with a swipe to the left (owner's phone,
 * 2026-12-04: the two clashed).
 */
function ChatSwipe({
  pinned,
  deletable,
  onPin,
  onDelete,
  children,
}: {
  pinned: boolean;
  deletable: boolean;
  onPin: () => void;
  onDelete: () => void;
  children: ReactNode;
}) {
  return (
    <SwipeRow
      side="left"
      // The row's own layer is opaque: the actions sit behind it and showed through every shut row (2026-12-02).
      faceStyle={styles.swipeFace}
      actions={(shut) => (
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              shut();
              onPin();
            }}
            style={[styles.action, styles.actionPin]}
          >
            <Icon name={pinned ? "pin.slash" : "pin"} size={16} color={colors.onAccent} />
            <Text style={styles.actionText}>{pinned ? "Unpin" : "Pin"}</Text>
          </Pressable>
          {deletable ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                shut();
                onDelete();
              }}
              style={[styles.action, styles.actionDelete]}
            >
              <Icon name="trash" size={16} color={colors.onAccent} />
              <Text style={styles.actionText}>Delete</Text>
            </Pressable>
          ) : null}
        </View>
      )}
    >
      {children}
    </SwipeRow>
  );
}

/**
 * A row's mark: amber when the chat waits for you, a pause sign when paused, the accent dot while it works, a clock
 * when the app continues it after its usage limit.
 */
function Mark({ mark }: { mark: ChatMark }) {
  if (mark === "waiting")
    return <Icon name="questionmark.circle.fill" size={16} color={colors.warning} />;
  if (mark === "paused") return <Icon name="pause.circle" size={16} color={colors.muted} />;
  if (mark === "running") return <View style={styles.dot} />;
  if (mark === "continuing") return <Icon name="clock" size={14} color={colors.muted} />;
  return null;
}

const styles = StyleSheet.create({
  drawer: { flex: 1, backgroundColor: colors.background, paddingHorizontal: 10 },
  head: { flexDirection: "row", alignItems: "flex-start" },
  hide: { width: 40, height: 40, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  // Open among several; the one in front is filled as well (`current`).
  openBeside: {
    position: "absolute",
    left: 0,
    top: 13,
    bottom: 13,
    width: 3,
    borderRadius: 1.5,
    backgroundColor: colors.accent,
  },
  actions: { flexDirection: "row", alignItems: "stretch", marginRight: 8 },
  action: {
    width: 72,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    borderRadius: 10,
    marginRight: 4,
  },
  actionPin: { backgroundColor: colors.accent },
  actionDelete: { backgroundColor: colors.danger },
  actionText: { color: colors.onAccent, fontSize: 12, fontWeight: "600" },
  swipeFace: { backgroundColor: colors.background },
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
  /** One of the places a search found, close under the others. */
  place: { marginTop: 0 },
  itemText: { color: colors.text, fontSize: 16, fontWeight: "500" },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingTop: 14,
    paddingBottom: 4,
  },
  section: { color: colors.muted, fontSize: 13, fontWeight: "600" },
  list: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  problem: { color: colors.danger, fontSize: 14, paddingHorizontal: 8, paddingTop: 6 },
  empty: { color: colors.muted, fontSize: 15, padding: 8 },
  link: { color: colors.accent },
  meaningRow: { paddingHorizontal: 8, paddingVertical: 8, borderRadius: 10, gap: 2 },
  passage: { color: colors.muted, fontSize: 13, lineHeight: 18 },
  marked: { color: colors.text, fontWeight: "600" },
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
  rowText: { flex: 1, gap: 1 },
  title: { color: colors.text, fontSize: 16 },
  folder: { color: colors.muted, fontSize: 12 },
  when: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
  footRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
  foot: { borderRadius: 10 },
  grow: { flex: 1 },
  footText: { color: colors.muted, fontSize: 15 },
  badge: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.warning,
  },
  badgeText: { color: colors.onAccent, fontSize: 12, fontWeight: "700" },
});
