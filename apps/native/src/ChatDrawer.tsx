/**
 * The chats in a drawer from the left (☰ or the edge swipe), as the ChatGPT, Claude and Notion apps keep them, with the
 * omp app's folder, sections and menu: the folder at the top (a tap picks another), a search field, New chat; "Agents"
 * (the persistent ones, of every folder), "Pinned" and "Chats" (those that wait for your answer first, then those at
 * work), each row marked by what it does now; a touch-and-hold opens a chat's menu (Pin, Move to Agents, Rename, Stop
 * running, Add to the to-do list, Delete…). A search also finds the chats of other
 * folders by their names, and asks the server for chats close in meaning (the web's
 * `useMeaningSearch`): those the titles did not find show under "By meaning", each with the passage that matched. In a
 * wide window (`layout.ts`) the same list is a column beside the chats: a button at its head hides it, a tap opens a
 * chat in the window in front, and a chat's menu can open it beside the others.
 */

import type { AppClient } from "@omp-app/client";
import {
  type AgentId,
  type AgentRow,
  asSentence,
  type ChatHelpers,
  type ChatSearchMatch,
  type FolderPath,
  type ThreadId,
} from "@omp-app/contracts";
import { useDrawerProgress, useDrawerStatus } from "@react-navigation/drawer";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import * as Haptics from "expo-haptics";
import {
  memo,
  type ReactElement,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated, { runOnJS, useAnimatedReaction } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { HELPER_ROWS, helpersSaid } from "../../ui/src/agents/helpers";
import { useNewChatsOn } from "../../ui/src/chat/newChatsOn";
import { dashboardLabel, useDashboardWaiting } from "../../ui/src/dashboard/waiting";
import { type InboxEntry, inbox } from "../../ui/src/inbox/inbox";
import { sinceText } from "../../ui/src/panels/workbench/threads";
import { useDrawn } from "../../ui/src/perf/drawn";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { useHeldOrder, useOpenHold } from "../../ui/src/sidebar/heldOrder";
import { ListHold } from "../../ui/src/sidebar/listHold";
import { snippet, useMeaningSearch } from "../../ui/src/sidebar/meaning";
import { SEARCH_FAILED, useOtherFolders } from "../../ui/src/sidebar/otherFolders";
import { useHelperCounts } from "../../ui/src/sidebar/useHelpers";
import { TO_ALL } from "../../ui/src/standing/toAll";
import { useAgents } from "../../ui/src/standing/useAgents";
import { hasToAll } from "../../ui/src/standing/useToAll";
import { markOf, rowLabel, rowLine, weekWords } from "../../ui/src/standing/words";
import { FAILED_FOR_MS, usePassing } from "../../ui/src/usePassing";
import { hasWakeUps } from "../../ui/src/wakeUps/useWakeUps";
import { showSheet } from "./actionSheet";
import { chatActions, confirmDelete } from "./chatActions";
import type { ChatMark, ChatRow } from "./chatRows";
import { Icon, type IconName } from "./chrome";
import { type DrawerItem, drawerItems, helpersKey, noChats } from "./drawerItems";
import { FolderPicker } from "./FolderPicker";
import { useFolded, useUnfoldedHelpers } from "./foldedSections";
import { type Place, placesFound } from "./goTo";
import { HelperLines, HelpersArrow } from "./HelperLines";
import type { HelperPlace } from "./HelperScreen";
import { type HelpersOf, helperRooms } from "./helperRooms";
import { InboxSheet } from "./InboxSheet";
import { SightContext, useInSight, useMinutes, usePart } from "./inView";
import { useLatest } from "./latest";
import type { HeldAt, RowMenu } from "./PopMenu";
import { SwipeRow } from "./SwipeRow";
import { partOf } from "./settings/appParts";
import { PanelScroll } from "./sideSwipeScroll";
import { Sight } from "./sight";
import { AgentLine, JobLine } from "./standing/AgentLines";
import { MessageToAllSheet } from "./standing/MessageToAllSheet";
import { colors } from "./theme";
import { useToTop } from "./toTop";
import { TourTarget } from "./tours/targets";
import { useNameLines } from "./typeSize";
import type { ChatList } from "./useChatList";
import { useViewJumps } from "./viewJumps";
import { type WakeUpsFor, WakeUpsSheet } from "./wakeUps/WakeUpsSheet";

/** This long after a tap the list's moves are that tap's. */
const OWN_TOUCH_MS = 500;

const MARK_WORDS: Record<NonNullable<ChatMark>, string> = {
  waiting: "waiting for you",
  paused: "paused",
  running: "working",
  continuing: "continues when the usage limit resets",
};

/** What the list's own buttons and rows do: the same functions for as long as the list is there. */
export interface ChatListCalls {
  readonly onOpen: (row: ChatRow) => void;
  readonly onNew: () => void;
  readonly onDashboard: () => void;
  /** An agent's page. */
  readonly onAgent: (id: AgentId) => void;
  /** One of a chat's helpers. */
  readonly onHelper: (helper: HelperPlace) => void;
  /** A chat with its details at the list of all its helpers. */
  readonly onAllHelpers: (threadId: ThreadId, folder: FolderPath | null) => void;
  /** A chat by its id: an inbox row, a match by meaning. */
  readonly onOpenChatId: (threadId: ThreadId, folder?: FolderPath) => void;
  readonly onSettings: () => void;
  /** One of the app's own places, which the search finds too (`goTo.ts`). */
  readonly onGo: (place: Place) => void;
}

/** What it does as a column of a wide window. */
export interface ColumnCalls {
  readonly onHide: () => void;
  /** Opens a chat in a window of its own beside those there (its menu's Open beside). */
  readonly onBeside: (row: ChatRow) => void;
  /** Shows a row's menu at the row, over the whole window. */
  readonly onMenu: (menu: RowMenu) => void;
}

interface ChatDrawerProps {
  /** The server, for the search by meaning. */
  readonly client: AppClient;
  readonly list: ChatList;
  /** The server's agents that work job by job, in the order they were made. */
  readonly agents: readonly AgentRow[];
  /** How many helpers each chat had in the last day; none on a server from before them. */
  readonly helpers: ReadonlyMap<ThreadId, ChatHelpers>;
  readonly currentId: string | null;
  readonly calls: ChatListCalls;
  /** As a column of a wide window; null in the drawer. */
  readonly column:
    | (ColumnCalls & {
        /** The chats open now: marked, and without Open beside. */
        readonly openIds: ReadonlySet<string>;
        /** What is searched for, kept while the column gives its room to the chat's details: it is made anew after. */
        readonly search: { current: string };
      })
    | null;
}

/** The chats as a column of a wide window. */
export function ChatColumn(props: Omit<ChatDrawerProps, "agents" | "helpers">) {
  return (
    <ChatDrawer
      {...props}
      agents={useAgents(props.client).agents}
      helpers={useHelperCounts(props.client)}
    />
  );
}

/**
 * The chats in the drawer over the chat, as the phone has them. Shut, the list stays as it was seen last, and is drawn
 * again as a finger begins to pull it in or ☰ opens it: it was drawn for every thread that changed and with every chat
 * opened from it, unseen (Dec 24). From the tap that shuts it on, it only slides away.
 */
export function SlidingChats(props: Omit<ChatDrawerProps, "column" | "agents" | "helpers">) {
  // Followed here, around the list: one that changes draws nothing in a shut drawer.
  const { agents } = useAgents(props.client);
  const helpers = useHelperCounts(props.client);
  const open = useDrawerStatus() === "open";
  const progress = useDrawerProgress();
  const [pulled, setPulled] = useState(false);
  const pulls = useLatest((out: boolean) => {
    if (!open) setPulled(out);
  });
  useAnimatedReaction(
    () => progress.value > 0,
    (out, was) => {
      if (was !== null && out !== was) runOnJS(pulls)(out);
    },
  );
  // Shut by a tap or a finger let go: what is left of its slide shows it as it is.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each time it opens or shuts
  useLayoutEffect(() => setPulled(false), [open]);
  const seen = open || pulled;
  const [sight] = useState(() => {
    const made = new Sight();
    made.hide("shut", !seen);
    return made;
  });
  useLayoutEffect(() => sight.hide("shut", !seen), [sight, seen]);
  // A light tick when the drawer settles open or closed (a swipe or ☰), as iOS's own sidebars do; not at the start.
  const was = useRef(open);
  useEffect(() => {
    if (was.current === open) return;
    was.current = open;
    void Haptics.selectionAsync();
  }, [open]);
  const drawn = useRef<ReactElement | null>(null);
  if (seen || drawn.current === null)
    drawn.current = <ChatDrawer {...props} agents={agents} helpers={helpers} column={null} />;
  return <SightContext.Provider value={sight}>{drawn.current}</SightContext.Provider>;
}

/** Times how long its person looks at a list not read yet; a part of its own, so nothing is drawn as it shows. */
function ListWait({ client, reading }: { client: AppClient; reading: boolean }) {
  useWaitProbe(client, "chats: list", useInSight() && reading, "chats");
  return null;
}

/**
 * The chats' helpers as the list shows them. While a finger is on the list, or it still runs from one, every count, row
 * and room stays what it was, so nothing moves under the finger; and a block that begins above the view keeps its room
 * until it is seen from its top, so what is read below it stays where it is.
 */
function useListedHelpers(told: ReadonlyMap<ThreadId, ChatHelpers>) {
  const [unfolded, fold] = useUnfoldedHelpers();
  const [touched] = useState(() => new ListHold());
  const [, drawAgain] = useReducer((times: number) => times + 1, 0);
  const list = useRef<FlashListRef<DrawerItem>>(null);
  const counts = useRef(told);
  const rooms = useRef<ReadonlyMap<string, number>>(new Map());
  /** The items as last drawn, by which the list knows its places. */
  const drawn = useRef<readonly DrawerItem[]>([]);
  if (!touched.get()) counts.current = told;
  const helpers = counts.current;
  const wanted = new Map(
    [...helpers.values()].flatMap(({ threadId, recent }) =>
      unfolded.has(threadId) ? [[threadId as string, Math.min(HELPER_ROWS, recent)] as const] : [],
    ),
  );
  rooms.current = helperRooms(rooms.current, wanted, (chat) => {
    if (touched.get()) return true;
    const at = drawn.current.findIndex(({ key }) => key === helpersKey(chat));
    const top = at === -1 ? undefined : list.current?.getLayout(at)?.y;
    return top !== undefined && top < (list.current?.getAbsoluteLastScrollOffset() ?? 0);
  });
  const waits = useRef(false);
  waits.current =
    helpers !== told || [...wanted].some(([chat, rows]) => rooms.current.get(chat) !== rows);
  const rests = useLatest(() => {
    touched.set(false);
    if (waits.current) drawAgain();
  });
  // A finger that shut the list was not seen to leave it.
  const seen = useInSight();
  useEffect(() => {
    if (!seen) rests();
  }, [seen, rests]);
  return {
    list,
    drawn,
    touched,
    rests,
    fold,
    said: (chat: ThreadId): string | null => {
      const count = helpers.get(chat);
      return count === undefined ? null : helpersSaid(count.working, count.recent);
    },
    /** Those unfolded, each with the room it has. */
    under: new Map(
      [...rooms.current].flatMap(([id, room]) => {
        const chat = helpers.get(id as ThreadId);
        return chat === undefined ? [] : [[id, { chat, room }] as const];
      }),
    ),
  };
}

const ChatDrawer = memo(function ChatDrawer({
  client,
  list,
  agents,
  helpers: told,
  column,
  currentId,
  calls,
}: ChatDrawerProps) {
  const { onOpen, onNew, onDashboard, onAgent, onOpenChatId, onSettings, onGo } = calls;
  const { onHelper, onAllHelpers } = calls;
  const allHelpers = useLatest(({ chat, folder }: HelpersOf) =>
    onAllHelpers(chat.threadId, folder ?? list.folder),
  );
  const insets = useSafeAreaInsets();
  const atTop = useToTop();
  useDrawn("chat list");
  // How long ago each chat changed is said anew each minute it is looked at, and as the drawer is opened again; only the
  // rows whose words change are drawn for it (`ChatLine`).
  const minute = useMinutes();
  const inboxRows = usePart(inbox, wholeInbox);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [toAll, setToAll] = useState(false);
  /** The chat whose wake-ups are open. */
  const [waking, setWaking] = useState<WakeUpsFor | null>(null);
  const [searched] = useState(() => column?.search.current ?? "");
  const [query, setQuery] = useState(searched);
  const [refreshing, setRefreshing] = useState(false);
  const [problem, setProblem] = usePassing(FAILED_FOR_MS);
  const [folded, fold] = useFolded();
  const open = column?.openIds ?? new Set(currentId === null ? [] : [currentId]);
  const helpers = useListedHelpers(told);
  const others = useOtherFolders(client, query, list.folder);
  const opened = useOpenHold(useInSight() && column === null);
  const heldOrder = useHeldOrder(column === null ? opened : helpers.touched, list.folder ?? "");
  const items = drawerItems(list, agents, query, folded, open, helpers.under, others, heldOrder);
  helpers.drawn.current = items;
  // A search looks through the chats older than the list's too: read as it starts.
  const searching = query.trim() !== "";
  const { readOlder } = list;
  useEffect(() => {
    if (searching) readOlder();
  }, [searching, readOlder]);
  const meaning = useMeaningSearch(client, query);
  const { programs } = useNewChatsOn(client);
  const places = placesFound(query, { wide: column !== null, programs: programs.length > 0 });
  // Whether the reader is scrolling the list: its rows' moves are then theirs.
  const scrolling = useRef(false);
  const finger = useRef(false);
  const touchedAt = useRef(Number.NEGATIVE_INFINITY);
  /** The finger left the list, or the list came to rest. */
  const mayRest = useLatest(() => {
    if (!finger.current && !scrolling.current) helpers.rests();
  });
  // Another folder's chats that are still to be read take the list away, and with it the end of a flick.
  useEffect(() => {
    if (list.loaded) return;
    scrolling.current = false;
    mayRest();
  }, [list.loaded, mayRest]);
  const firstJumps = useViewJumps(client, "chat-list-first", {
    // While they search, the list is what their words find: it moves with each letter. What a tap folds or opens moves
    // the rest of it.
    scrolling: () =>
      scrolling.current || searching || performance.now() - touchedAt.current < OWN_TOUCH_MS,
    // A section folded at its end makes it shorter, and it goes down to its new end.
    of: searching ? "found" : ["all", ...folded].join(" "),
  });
  const shownByTitle = new Set(
    items.flatMap((item) =>
      item.kind === "row"
        ? [item.row.id]
        : item.kind === "job"
          ? [item.job.chat]
          : item.kind === "found"
            ? [item.chat.id]
            : [],
    ),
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
  const togglePin = useLatest((row: ChatRow) =>
    run("Could not pin the chat", () => list.setPinned(row.id, !row.pinned)),
  );
  /** Delete, after asking: the menu's last item, and a row's swipe action. */
  const askDelete = useLatest((row: ChatRow) => confirmDelete(row, list, run));

  /** A chat's menu, as the omp app's touch-and-hold on a phone. In a wide window it stands at the row. */
  const openMenu = useLatest((row: ChatRow, at: HeldAt) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const options = [
      ...(column === null || column.openIds.has(row.id)
        ? []
        : [
            {
              label: "Open beside",
              icon: "rectangle.split.2x1" as const,
              act: () => column.onBeside(row),
            },
          ]),
      ...chatActions(row, list, run, hasWakeUps(client) ? () => setWaking(row) : null),
    ];
    if (column !== null) {
      column.onMenu({
        title: row.title,
        at,
        items: options.map(({ label, icon, destructive = false, act }) => ({
          label,
          icon,
          destructive,
          onPress: act,
        })),
      });
      return;
    }
    const labels = [...options.map((option) => option.label), "Cancel"];
    const destructive = options.findIndex((option) => option.destructive === true);
    showSheet(
      {
        title: row.title,
        options: labels,
        cancelButtonIndex: options.length,
        ...(destructive === -1 ? {} : { destructiveButtonIndex: destructive }),
      },
      (index) => options[index]?.act(),
    );
  });

  return (
    <View style={[styles.drawer, { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 4 }]}>
      <ListWait client={client} reading={!list.loaded && list.problem === null} />
      {column === null ? (
        <FolderPicker client={client} list={list} />
      ) : (
        <View style={styles.head}>
          <View style={styles.grow}>
            <FolderPicker client={client} list={list} />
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
          {...(searched === "" ? {} : { defaultValue: searched })}
          onChangeText={(words) => {
            if (column !== null) column.search.current = words;
            setQuery(words);
          }}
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
      <View
        style={styles.list}
        onTouchStart={() => {
          finger.current = true;
          helpers.touched.set(true);
          if (column === null) opened.set(true);
        }}
        onTouchEnd={({ nativeEvent }) => {
          finger.current = nativeEvent.touches.length > 0;
          touchedAt.current = performance.now();
          mayRest();
        }}
        onTouchCancel={() => {
          finger.current = false;
          mayRest();
        }}
      >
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
            ref={helpers.list}
            renderScrollComponent={PanelScroll}
            automaticallyAdjustsScrollIndicatorInsets={false}
            scrollsToTop={atTop}
            data={items}
            extraData={minute}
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
                  // Asked for what is new: in its own order too.
                  opened.set(false);
                  void list.refresh().finally(() => setRefreshing(false));
                }}
              />
            }
            ListEmptyComponent={
              others.failed ? null : (
                <Text style={styles.empty}>
                  {noChats(query, list.readingOlder || others.asking)}
                </Text>
              )
            }
            ListFooterComponent={
              <>
                {others.failed ? <Text style={styles.empty}>{SEARCH_FAILED}</Text> : null}
                <ByMeaning
                  search={meaning}
                  query={query}
                  shownByTitle={shownByTitle}
                  onOpen={onOpenChatId}
                  onSettings={() => onGo({ to: "SettingsPart", part: partOf("search") })}
                />
              </>
            }
            onScrollBeginDrag={() => {
              scrolling.current = true;
              helpers.touched.set(true);
            }}
            onScrollEndDrag={({ nativeEvent }) => {
              finger.current = false;
              if (Math.abs(nativeEvent.velocity?.y ?? 0) < 0.01) scrolling.current = false;
              mayRest();
            }}
            onMomentumScrollEnd={() => {
              scrolling.current = false;
              mayRest();
            }}
            renderItem={({ item, index }) => {
              const drawn = ((): ReactElement | null => {
                if (item.kind === "header") {
                  const head = (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: !item.folded }}
                      accessibilityLabel={
                        item.folded ? `${item.title}, ${item.count} collapsed` : item.title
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
                  if (item.title !== "Agents") return head;
                  return (
                    <View style={styles.agentsHead}>
                      <TourTarget name="agents" style={styles.grow}>
                        {head}
                      </TourTarget>
                      {hasToAll(client) ? (
                        <TourTarget name="to-all">
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={TO_ALL.title}
                            onPress={() => setToAll(true)}
                            style={({ pressed }) => [styles.toAll, pressed && styles.pressed]}
                          >
                            <Icon name="megaphone" size={15} color={colors.muted} />
                          </Pressable>
                        </TourTarget>
                      ) : null}
                    </View>
                  );
                }
                if (item.kind === "note")
                  // Held in size: in the largest type it filled the list, and no chat was on the screen.
                  return (
                    <Text style={styles.empty} maxFontSizeMultiplier={1.6}>
                      {item.text}
                    </Text>
                  );
                if (item.kind === "agent") {
                  const { agent } = item;
                  return (
                    <AgentLine
                      id={agent.id}
                      name={agent.name}
                      line={rowLine(agent, minute * 60_000)}
                      used={weekWords(agent)}
                      label={rowLabel(agent, minute * 60_000)}
                      mark={markOf(agent)}
                      onOpen={onAgent}
                    />
                  );
                }
                if (item.kind === "job")
                  return (
                    <JobLine
                      {...item.job}
                      current={item.job.chat === currentId}
                      helpers={helpers.said(item.job.chat)}
                      unfolded={helpers.under.has(item.job.chat)}
                      onOpen={onOpenChatId}
                      onHelpers={helpers.fold}
                    />
                  );
                if (item.kind === "helpers")
                  return (
                    <HelperLines
                      // One chat's rows are not another's as the list uses its views again.
                      key={item.key}
                      client={client}
                      of={item.of}
                      room={item.room}
                      touched={helpers.touched}
                      onOpen={onHelper}
                      onAll={allHelpers}
                    />
                  );
                if (item.kind === "found") {
                  const { chat } = item;
                  const since = sinceText(Date.parse(chat.at.updatedAt));
                  const folder = nameOfFolder(chat.at.folder);
                  return (
                    <FoundLine
                      title={chat.name}
                      shown={<Marked text={chat.name} query={query} />}
                      under={`${folder} · ${since}`}
                      onPress={() => onOpenChatId(chat.id, chat.at.folder)}
                    />
                  );
                }
                const { row } = item;
                return (
                  <ChatLine
                    key={row.id}
                    row={row}
                    when={
                      row.mark === null && row.updatedAt !== null
                        ? sinceText(Date.parse(row.updatedAt))
                        : null
                    }
                    current={row.id === currentId}
                    beside={
                      column !== null && column.openIds.size > 1 && column.openIds.has(row.id)
                    }
                    helpers={helpers.said(row.id)}
                    unfolded={helpers.under.has(row.id)}
                    onOpen={onOpen}
                    onHelpers={helpers.fold}
                    onMenu={openMenu}
                    onPin={togglePin}
                    onDelete={askDelete}
                  />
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
        <DashboardKey client={client} onPress={onDashboard} />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={inboxRows.length === 0 ? "Inbox" : `Inbox: ${inboxRows.length}`}
          onPress={() => setInboxOpen(true)}
          style={({ pressed }) => [styles.item, styles.foot, pressed && styles.pressed]}
        >
          <CountedIcon
            name="bell"
            color={inboxRows.some((row) => row.state === "waiting") ? colors.warning : colors.muted}
            count={inboxRows.length}
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Settings"
          onPress={onSettings}
          style={({ pressed }) => [styles.item, styles.foot, pressed && styles.pressed]}
        >
          <Icon name="gearshape" size={16} color={colors.muted} />
        </Pressable>
      </View>
      <InboxSheet
        visible={inboxOpen}
        onClose={() => setInboxOpen(false)}
        onOpenChat={onOpenChatId}
      />
      <MessageToAllSheet
        client={client}
        visible={toAll}
        onOpen={() => setToAll(true)}
        onClose={() => setToAll(false)}
        onOpenChat={onOpenChatId}
      />
      <WakeUpsSheet client={client} chat={waking} onClose={() => setWaking(null)} />
    </View>
  );
});

const wholeInbox = (rows: readonly InboxEntry[]): readonly InboxEntry[] => rows;

/** The dashboard's button, with what waits there for you: questions, threads asking you, to-dos due. */
function DashboardKey({ client, onPress }: { client: AppClient; onPress: () => void }) {
  const waiting = useDashboardWaiting(client);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={dashboardLabel(waiting)}
      onPress={onPress}
      style={({ pressed }) => [styles.item, styles.foot, styles.grow, pressed && styles.pressed]}
    >
      <CountedIcon name="square.grid.2x2" color={colors.muted} count={waiting} />
      <Text
        style={styles.footText}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.8}
        maxFontSizeMultiplier={1.6}
      >
        Dashboard
      </Text>
    </Pressable>
  );
}

/**
 * The picture of one of the foot's keys, with how many wait there at its corner. Beside it, two of them left the list's
 * column on an iPad too little room: "Dashbo…", with its number over the bell.
 */
function CountedIcon({ name, color, count }: { name: IconName; color: string; count: number }) {
  return (
    <View>
      <Icon name={name} size={16} color={color} />
      {count > 0 ? (
        <View style={styles.badge}>
          <Text style={styles.badgeText} maxFontSizeMultiplier={1.2}>
            {count}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const nameOfFolder = (folder: FolderPath): string => folder.slice(folder.lastIndexOf("/") + 1);

/** One chat of the list. Drawn again only when what its row says changes (`keepRows`). */
const ChatLine = memo(function ChatLine({
  row,
  when,
  current,
  beside,
  helpers,
  unfolded,
  onOpen,
  onHelpers,
  onMenu,
  onPin,
  onDelete,
}: {
  row: ChatRow;
  /** How long ago it changed; null while a mark says what it does, and for one of another folder. */
  when: string | null;
  /** The chat in front. */
  current: boolean;
  /** It is one of several open now. */
  beside: boolean;
  /** "3 subagents, 2 working"; null: it had none lately. */
  helpers: string | null;
  /** They show under it. */
  unfolded: boolean;
  onOpen: (row: ChatRow) => void;
  onHelpers: (chat: ThreadId) => void;
  onMenu: (row: ChatRow, at: HeldAt) => void;
  onPin: (row: ChatRow) => void;
  onDelete: (row: ChatRow) => void;
}) {
  const folder = row.elsewhere === null ? null : nameOfFolder(row.elsewhere);
  const under = [folder, helpers].filter((part) => part !== null).join(" · ");
  const nameLines = useNameLines();
  return (
    <ChatSwipe
      pinned={row.persistent ? null : row.pinned}
      deletable={row.file !== null}
      onPin={() => onPin(row)}
      onDelete={() => onDelete(row)}
    >
      <View style={[styles.line, current && styles.current]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={[row.title, row.mark === null ? when : MARK_WORDS[row.mark], helpers]
            .filter((part) => part !== null)
            .join(", ")}
          accessibilityHint={`Swipe right for ${row.persistent ? "Delete" : "Pin and Delete"}. Touch and hold for the chat's menu`}
          onPress={() => onOpen(row)}
          onLongPress={({ nativeEvent }) =>
            onMenu(row, { x: nativeEvent.pageX, y: nativeEvent.pageY })
          }
          delayLongPress={350}
          style={({ pressed }) => [styles.row, styles.grow, pressed && styles.pressed]}
        >
          {beside ? <View style={styles.openBeside} /> : null}
          <View style={styles.rowText}>
            <Text style={styles.title} numberOfLines={nameLines}>
              {row.title}
            </Text>
            {under === "" ? null : (
              <Text style={styles.folder} numberOfLines={1}>
                {under}
              </Text>
            )}
          </View>
          <Mark mark={row.mark} />
          {when === null ? null : (
            <Text style={styles.when} maxFontSizeMultiplier={1.6}>
              {when}
            </Text>
          )}
        </Pressable>
        {helpers === null ? null : (
          <HelpersArrow said={helpers} open={unfolded} onFold={() => onHelpers(row.id)} />
        )}
      </View>
    </ChatSwipe>
  );
});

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
    return (
      <Text style={styles.empty}>Could not search by meaning. {asSentence(search.message)}</Text>
    );
  const matches: readonly ChatSearchMatch[] = search.matches.filter(
    (match) => !shownByTitle.has(match.threadId),
  );
  if (matches.length === 0) return null;
  return (
    <View>
      <Text style={styles.section}>By meaning</Text>
      {matches.map((match) => (
        <FoundLine
          key={match.threadId}
          title={match.title === "" ? "Untitled chat" : match.title}
          under={<Marked text={match.passage} query={query} />}
          onPress={() => onOpen(match.threadId, match.folder)}
        />
      ))}
    </View>
  );
}

/** `text`, cut around the words of `query` and with them marked. */
const Marked = ({ text, query }: { text: string; query: string }) =>
  snippet(text, query).map((part, index) =>
    part.marked ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text, in order
      <Text key={index} style={styles.marked}>
        {part.text}
      </Text>
    ) : (
      part.text
    ),
  );

/** A chat a search found outside the list: its title and what is said under it. */
function FoundLine({
  title,
  shown = title,
  under,
  onPress,
}: {
  title: string;
  /** The title with the words of the search marked. */
  shown?: ReactNode;
  under: ReactNode;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={({ pressed }) => [styles.meaningRow, pressed && styles.pressed]}
    >
      <Text style={styles.title} numberOfLines={useNameLines()}>
        {shown}
      </Text>
      <Text style={styles.passage} numberOfLines={2}>
        {under}
      </Text>
    </Pressable>
  );
}

/**
 * A chat's row, which a swipe to the right opens on Pin (or Unpin; `pinned` null: none) and Delete at its left; a tap on one shuts the row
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
  pinned: boolean | null;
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
          {pinned === null ? null : (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                shut();
                onPin();
              }}
              style={[styles.action, styles.actionPin]}
            >
              <Icon name={pinned ? "pin.slash" : "pin"} size={16} color={colors.onAccent} />
              <Text style={styles.actionText} maxFontSizeMultiplier={1.6}>
                {pinned ? "Unpin" : "Pin"}
              </Text>
            </Pressable>
          )}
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
              <Text style={styles.actionText} maxFontSizeMultiplier={1.6}>
                Delete
              </Text>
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
  agentsHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  toAll: {
    width: 44,
    height: 44,
    // The head's words stand 5 pt under its middle.
    paddingTop: 10,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 10,
  },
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
  /** A chat's row with the arrow of its helpers. */
  line: { flexDirection: "row", alignItems: "center", borderRadius: 10 },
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
  /** The number at a picture's corner ends before the word. */
  foot: { borderRadius: 10, gap: 16 },
  grow: { flex: 1 },
  footText: { color: colors.muted, fontSize: 15, flexShrink: 1 },
  badge: {
    position: "absolute",
    top: -8,
    left: 8,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.warning,
  },
  badgeText: { color: colors.onAccent, fontSize: 11, fontWeight: "700" },
});
