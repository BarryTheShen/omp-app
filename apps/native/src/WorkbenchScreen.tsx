/**
 * One chat's Workbench, as the omp app's: its threads on Open and Closed tabs (open ones that wait on you first), each
 * marked by its kind and lit amber when it waits on you or in the accent with news, how far its work is and its
 * sub-threads under it; a search (words, or kind:bug tag:ios is:waiting, which the Filter menu writes); New thread; and
 * a box at the foot that opens a thread from what is typed. On top the button that asks the chat's questions one at a time
 * (`AnswerQuestions`). On the dashboard (no chat): every chat's threads under the chat's name with Open chat, a menu to
 * show one chat, and the day's briefing on top.
 */

import type { AppClient } from "@omp-app/client";
import type { FolderPath, ThreadId, WorkThreadSummary } from "@omp-app/contracts";
import { FlashList } from "@shopify/flash-list";
import * as Haptics from "expo-haptics";
import { memo, type ReactNode, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { atMoment } from "../../ui/src/clock";
import { useBriefingFold } from "../../ui/src/panels/workbench/briefingFold";
import { dueOf, useThreadEtas } from "../../ui/src/panels/workbench/etas";
import { chatFolder, threadOpened } from "../../ui/src/panels/workbench/messages";
import { isStandIn, OPENS_WITHIN_MS, SENDING } from "../../ui/src/panels/workbench/outbox";
import {
  answerWords,
  sortsQuestions,
  toDoWords,
  useQuestionTypes,
  waitsFor,
} from "../../ui/src/panels/workbench/questionTypes";
import { chatOffer } from "../../ui/src/panels/workbench/round";
import {
  emptyQuery,
  hasFilter,
  matchesQuery,
  parseQuery,
  toggleFilter,
  useThreadSearch,
} from "../../ui/src/panels/workbench/search";
import { chatName, isOf, sharedWith, withWords } from "../../ui/src/panels/workbench/shares";
import { threadEdits } from "../../ui/src/panels/workbench/threadEdits";
import {
  FILTERS,
  type Filter,
  filtered,
  isNew,
  leftOf,
  litOf,
  nested,
  outboxOf,
  sinceText,
  subsOf,
  tabName,
  useEveryThread,
  waitsOnYou,
} from "../../ui/src/panels/workbench/threads";
import {
  KINDS,
  kindLabel,
  SORTED_KINDS,
  tagsInUse,
  titleOf,
} from "../../ui/src/panels/workbench/words";
import { useDrawn } from "../../ui/src/perf/drawn";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { showSheet } from "./actionSheet";
import { type OpenAsks, useAsked, useChatAsks } from "./chatAsks";
import { Icon } from "./chrome";
import { AnswerQuestions } from "./dashboard/AnswerQuestions";
import { useFocusedChat } from "./focusedChat";
import { useMinutes, useStillHere, useThreads } from "./inView";
import { useKeyboardRoom, useRoomBelow } from "./keyboard";
import { useLatest } from "./latest";
import { NewThreadSheet } from "./NewThreadSheet";
import { Md } from "./Rows";
import { SwipeRow } from "./SwipeRow";
import { PanelScroll } from "./sideSwipeScroll";
import { ThreadBox } from "./ThreadBox";
import { colors } from "./theme";
import { DueText, KindMark, litTint, ProgressLine } from "./threadMarks";
import { useToTop } from "./toTop";
import { TourTarget } from "./tours/targets";

/** All of Workbench's list. */
const whole = <T,>(threads: T): T => threads;

type Item =
  | { readonly type: "head"; readonly owner: ThreadId | null }
  | { readonly type: "thread"; readonly thread: WorkThreadSummary; readonly under: boolean };

export function WorkbenchScreen({
  client,
  chatId,
  onOpen,
  onAsks,
  onOpenChat,
}: {
  client: AppClient;
  /** The chat whose Workbench this is; null for every chat's (the dashboard). */
  chatId: ThreadId | null;
  onOpen: (thread: WorkThreadSummary) => void;
  /** To the chat's questions (`Asks`); the dashboard has a button of its own to every chat's. */
  onAsks?: OpenAsks;
  /** Open chat, beside a chat's name on the dashboard. */
  onOpenChat?: (threadId: ThreadId, folder: FolderPath | null) => void;
}) {
  const { list, missing, shares } = useThreads(client, whole);
  const etas = useThreadEtas(client);
  const types = useQuestionTypes(client);
  useDrawn("Workbench");
  useWaitProbe(client, "workbench: list", list === null && !missing, "workbench");
  // This chat's Workbench: `@` in its box offers the chat's files and extensions' rows.
  const focused = useFocusedChat();
  const mentionChat = chatId !== null && focused?.threadId === chatId ? focused : null;
  useMinutes();
  const now = Date.now();
  // The files sent from its box go into the chat's own folder.
  const canFile = client.hasCapability("host.chat-folder");
  // biome-ignore lint/correctness/useExhaustiveDependencies: another server may answer for its folders after an update
  const localFolder = useMemo(() => chatFolder(client, chatId), [client, chatId, canFile]);
  // The view rides the keyboard frame by frame, as the chat's and a thread's do: `KeyboardAvoidingView` moved it a whole
  // keyboard's height in one frame (the box-jump detector's 357 pt, 2026-12-02). Only the keyboard over this view
  // counts: in the details panel or on the dashboard its bottom is not the window's.
  const insets = useSafeAreaInsets();
  const atTop = useToTop();
  // The panel ends above the home indicator: that is the room below it until it is measured.
  const room = useRoomBelow(insets.bottom);
  const keyboardRoom = useKeyboardRoom(insets.bottom, 0, room.below);
  const [tab, setTab] = useState<Filter>("Open");
  const [text, setText] = useState("");
  const [creating, setCreating] = useState(false);
  // (The form of a new thread, opened again, is in front of the list.)
  const stillHere = useStillHere(creating ? null : chatId);
  // On the dashboard: the one chat shown (undefined: every chat; null: the threads no chat owns).
  const [only, setOnly] = useState<ThreadId | null | undefined>(undefined);
  const every = chatId === null;
  const query = useMemo(() => parseQuery(text), [text]);
  const found = useThreadSearch(client, query.words);
  // The app starts with open threads and recent closed ones: the Closed tab, a search or every chat's Workbench (the
  // dashboard's) reads every thread.
  useEveryThread(client, every || tab === "Closed" || !emptyQuery(query));
  /** The chat whose threads show, those shared with it too; undefined: every chat's. */
  const shown = every ? only : chatId;
  const own = useMemo(
    () =>
      (list?.threads ?? []).filter((thread) => shown === undefined || isOf(thread, shown, shares)),
    [list, shares, shown],
  );
  const matched = emptyQuery(query)
    ? own
    : own.filter((thread) => matchesQuery(thread, query, found));
  const rows = nested(filtered(matched, tab));
  const nameOf = (owner: ThreadId | null): string =>
    owner === null
      ? "No chat"
      : (list?.chats?.find((each) => each.threadId === owner)?.title ?? "A chat");
  const sharedNames = (thread: WorkThreadSummary): string | null => {
    const chats = sharedWith(thread, shares, shown === undefined ? thread.owner : shown);
    return chats.length === 0 ? null : withWords(chats.map((chat) => chatName(list, chat)));
  };
  const folderOf = (owner: ThreadId): FolderPath | null =>
    list?.chats?.find((each) => each.threadId === owner)?.folder ?? null;
  // On the dashboard each chat's threads go under its name, the chats in the order their first thread comes.
  const items: Item[] = [];
  if (every) {
    const groups = new Map<ThreadId | null, Item[]>();
    for (const row of rows) {
      // One chat's threads all stand under its name, those shared with it too.
      const under = shown === undefined ? row.thread.owner : shown;
      const group = groups.get(under) ?? [];
      if (group.length === 0) groups.set(under, group);
      group.push({ type: "thread", thread: row.thread, under: row.under });
    }
    for (const [owner, group] of groups) items.push({ type: "head", owner }, ...group);
  } else
    for (const row of rows) items.push({ type: "thread", thread: row.thread, under: row.under });

  const chatMenu = () => {
    const owners = [...new Set((list?.threads ?? []).map((thread) => thread.owner))];
    const options: { label: string; pick: ThreadId | null | undefined }[] = [
      { label: "All chats", pick: undefined },
      ...owners.map((owner) => ({ label: nameOf(owner), pick: owner })),
    ];
    showSheet(
      {
        title: "Show",
        options: [
          ...options.map((one) => `${one.pick === only ? "✓ " : ""}${one.label}`),
          "Cancel",
        ],
        cancelButtonIndex: options.length,
      },
      (index) => {
        const chosen = options[index];
        if (chosen !== undefined) setOnly(chosen.pick);
      },
    );
  };

  const filterMenu = () => {
    const tags = tagsInUse(own);
    const options = [
      { label: "Waiting for me", token: "is:waiting" },
      ...KINDS.map((one) => ({
        label: one.kind === "new" ? "New (unsorted)" : one.label,
        token: `kind:${one.kind}`,
      })),
      ...tags.map((tag) => ({ label: `#${tag}`, token: `tag:${tag}` })),
    ];
    showSheet(
      {
        title: "Filter",
        message: tags.length === 0 ? "No tags yet. Add one in a thread." : undefined,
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

  /** A thread from the box's words (its first line the title), pictures and files, kind New: this chat sorts it. */
  const openFromMessage = async (
    words: string,
    images: { data: string; mimeType: "image/png" | "image/jpeg" | "image/gif" | "image/webp" }[],
  ) => {
    if (chatId === null) return undefined;
    const { title, text } = threadOpened(words, images.length);
    const pressed = Date.now();
    const summary = await outboxOf(client).send({
      kind: "thread",
      chat: chatId,
      title,
      text,
      images,
      box: `compose:${chatId}`,
    });
    // It is in the list since the press; opening by itself seconds later, or over what was gone to since, it would come
    // as a surprise.
    return Date.now() - pressed < OPENS_WITHIN_MS && stillHere(chatId)
      ? () => onOpen(summary)
      : undefined;
  };

  const edits = threadEdits(client);
  /** A row's change through the server, shown at the press; a refusal puts the row back and is said. */
  const edit = (change: () => Promise<unknown>): void => {
    void Haptics.selectionAsync();
    change().catch((failure: unknown) =>
      Alert.alert("Not changed", failure instanceof Error ? failure.message : String(failure)),
    );
  };

  /** Touch and hold a row: rename it, give it its kind, pin it or close it, without opening it (as the web's row). */
  const rowMenu = (thread: WorkThreadSummary): void => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const pinned = thread.pinnedAt !== undefined;
    const sortable = thread.kind !== "briefing";
    const actions: { label: string; run: () => void }[] = [
      ...(sortable
        ? [
            {
              label: "Rename…",
              run: () =>
                Alert.prompt(
                  "Rename thread",
                  undefined,
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Rename",
                      onPress: (value?: string) => {
                        const title = value?.trim() ?? "";
                        if (title !== "" && title !== thread.title)
                          edit(() => edits.rename(thread.id, title));
                      },
                    },
                  ],
                  "plain-text",
                  thread.title,
                ),
            },
            {
              label: "Kind…",
              run: () =>
                showSheet(
                  {
                    title: "Kind",
                    options: [
                      ...SORTED_KINDS.map(
                        (kind) => `${kind === thread.kind ? "✓ " : ""}${kindLabel(kind)}`,
                      ),
                      "Cancel",
                    ],
                    cancelButtonIndex: SORTED_KINDS.length,
                  },
                  (index) => {
                    const kind = SORTED_KINDS[index];
                    if (kind !== undefined && kind !== thread.kind)
                      edit(() => edits.setKind(thread.id, kind));
                  },
                ),
            },
          ]
        : []),
      {
        label: pinned ? "Unpin" : "Pin to top",
        run: () => edit(() => edits.pin(thread.id, !pinned)),
      },
      {
        label: thread.state === "open" ? "Close" : "Reopen",
        run: () =>
          edit(() => edits.setState(thread.id, thread.state === "open" ? "closed" : "open")),
      },
    ];
    showSheet(
      {
        title: thread.title,
        options: [...actions.map((one) => one.label), "Cancel"],
        cancelButtonIndex: actions.length,
      },
      (index) => actions[index]?.run(),
    );
  };

  const openRow = useLatest(onOpen);
  const rowMenuNow = useLatest(rowMenu);
  const pinRow = useLatest((thread: WorkThreadSummary) =>
    edit(() => edits.pin(thread.id, thread.pinnedAt === undefined)),
  );
  const closeRow = useLatest((thread: WorkThreadSummary) =>
    edit(() => edits.setState(thread.id, thread.state === "open" ? "closed" : "open")),
  );

  if (list === null)
    return (
      <View style={styles.center}>
        {missing ? (
          <Text style={styles.empty}>
            This server does not support the Workbench yet. Update the server.
          </Text>
        ) : (
          <ActivityIndicator color={colors.muted} />
        )}
      </View>
    );
  return (
    <Animated.View
      ref={room.ref}
      onLayout={room.onLayout}
      style={[styles.screen, keyboardRoom.screenStyle]}
    >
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
        {every ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Show: ${only === undefined ? "All chats" : nameOf(only)}`}
            onPress={chatMenu}
            hitSlop={8}
          >
            <Icon name="bubble.left.and.bubble.right" size={20} color={colors.text} />
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="New thread"
            onPress={() => setCreating(true)}
            hitSlop={8}
          >
            <Icon name="plus.circle" size={20} color={colors.text} />
          </Pressable>
        )}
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
              {tabName(
                name,
                matched,
                list === null || !emptyQuery(query) ? 0 : leftOf(list, every ? only : chatId),
              )}
            </Text>
          </Pressable>
        ))}
      </View>
      <TourTarget name="workbench-list" style={styles.listArea}>
        <FlashList<Item>
          renderScrollComponent={PanelScroll}
          automaticallyAdjustsScrollIndicatorInsets={false}
          scrollsToTop={atTop}
          data={items}
          // Read from the top: a thread added above shows, rather than the threads on screen held in place.
          maintainVisibleContentPosition={{ disabled: true }}
          keyExtractor={(item) =>
            item.type === "head" ? `head-${item.owner ?? "none"}` : item.thread.id
          }
          getItemType={(item) => item.type}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          ListHeaderComponent={
            every ? (
              <Briefing
                briefing={list.briefing ?? null}
                only={only === undefined ? null : nameOf(only)}
              />
            ) : onAsks === undefined || tab === "Closed" || !emptyQuery(query) ? null : (
              <ChatQuestions client={client} chat={chatId} onAsks={onAsks} />
            )
          }
          ListEmptyComponent={
            <Text style={styles.empty}>
              {emptyQuery(query)
                ? every
                  ? `No ${tab.toLowerCase()} threads.`
                  : tab === "Open"
                    ? "No open threads in this chat."
                    : "No closed threads in this chat."
                : `No matching ${tab.toLowerCase()} threads.`}
            </Text>
          }
          renderItem={({ item: entry }) => {
            if (entry.type === "head") {
              const owner = entry.owner;
              return (
                <View style={styles.group}>
                  <Text style={styles.groupName} numberOfLines={1}>
                    {nameOf(owner)}
                  </Text>
                  {owner === null || onOpenChat === undefined ? null : (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Open chat ${nameOf(owner)}`}
                      onPress={() => onOpenChat(owner, folderOf(owner))}
                      hitSlop={8}
                    >
                      <Text style={styles.openChat}>Open chat</Text>
                    </Pressable>
                  )}
                </View>
              );
            }
            const { thread, under } = entry;
            const subs = subsOf(own, thread.id);
            const due = dueOf(thread, etas, now);
            const waits = waitsFor(thread, types);
            return (
              <ThreadRow
                // One swiped open is not another's as the list uses its views again.
                key={thread.id}
                thread={thread}
                under={under}
                questions={answerWords(waits.answer)}
                toDo={toDoWords(waits.toDo)}
                dueText={due?.text ?? null}
                late={due?.late ?? false}
                since={isStandIn(thread.id) ? SENDING : sinceText(thread.updatedAt, now)}
                subs={subs.total}
                closedSubs={subs.closed}
                parent={under ? null : (titleOf(own, thread.parent) ?? null)}
                shared={sharedNames(thread)}
                onOpen={openRow}
                onMenu={rowMenuNow}
                onPin={pinRow}
                onState={closeRow}
              />
            );
          }}
        />
      </TourTarget>
      {chatId === null ? null : (
        <>
          <ThreadBox
            client={client}
            box="workbench"
            below={room.below}
            title="Workbench"
            label="Message the Workbench"
            placeholder="Describe what you want…"
            sendLabel="Create thread"
            kept={`compose:${chatId}`}
            sent={null}
            localFolder={localFolder}
            onSend={openFromMessage}
            chat={mentionChat}
            to={chatId}
            testID="workbench-message"
          />
          <NewThreadSheet
            client={client}
            chatId={chatId}
            visible={creating}
            onClose={() => setCreating(false)}
            onOpened={(summary) => {
              if (stillHere(chatId)) onOpen(summary);
            }}
          />
        </>
      )}
    </Animated.View>
  );
}

/** The button to the chat's questions, on top of its threads; nothing with none. */
function ChatQuestions({
  client,
  chat,
  onAsks,
}: {
  client: AppClient;
  chat: ThreadId;
  onAsks: OpenAsks;
}) {
  const counts = useChatAsks(client, () => chat);
  const offer = chatOffer(useAsked(counts), sortsQuestions(client));
  const toDo = counts?.do ?? 0;
  if (offer === null && toDo === 0) return null;
  return (
    <View style={styles.asks}>
      <AnswerQuestions
        offer={offer}
        toDo={toDo}
        onOpen={() => onAsks(chat, "answer")}
        onToDo={() => onAsks(chat, "toDo")}
      />
    </View>
  );
}

/** A thread's row, drawn again only for what it shows: the list is new with each thing any agent writes. */
const ThreadRow = memo(function ThreadRow({
  thread,
  under,
  questions,
  toDo,
  dueText,
  late,
  since,
  subs,
  closedSubs,
  parent,
  shared,
  onOpen,
  onMenu,
  onPin,
  onState,
}: {
  thread: WorkThreadSummary;
  /** It stands under the thread it is a part of. */
  under: boolean;
  /** "2 questions": what the person can answer; `toDo`: what they have to do themselves first. */
  questions: string | null;
  toDo: string | null;
  dueText: string | null;
  late: boolean;
  /** How long ago it moved. */
  since: string;
  subs: number;
  closedSubs: number;
  /** The thread it is a part of, when that one is not right above it. */
  parent: string | null;
  /** "with Research": the other chats that work in it. */
  shared: string | null;
  onOpen: (thread: WorkThreadSummary) => void;
  onMenu: (thread: WorkThreadSummary) => void;
  onPin: (thread: WorkThreadSummary) => void;
  onState: (thread: WorkThreadSummary) => void;
}) {
  const waiting = waitsOnYou(thread);
  const lit = litOf(waiting, isNew(thread));
  const due = dueText === null ? null : { text: dueText, late };
  // The server cannot change one it does not have yet: it only opens.
  const arriving = isStandIn(thread.id);
  return (
    <ThreadSwipe thread={thread} onPin={() => onPin(thread)} onState={() => onState(thread)}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${thread.title}, ${kindLabel(thread.kind)}${thread.pinnedAt === undefined ? "" : ", pinned"}${waiting ? ", waiting for you" : lit === "news" ? ", updated since you read it" : ""}${due === null ? "" : `, ${due.text}`}${under ? ", sub-thread" : ""}${shared === null ? "" : `, shared ${shared}`}`}
        accessibilityHint={
          arriving
            ? undefined
            : "Swipe left to pin or close the thread. Touch and hold to rename it or change its kind"
        }
        onPress={() => onOpen(thread)}
        onLongPress={arriving ? undefined : () => onMenu(thread)}
        style={({ pressed }) => [
          styles.row,
          under && styles.under,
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
          {thread.pinnedAt === undefined ? null : (
            <Icon name="pin.fill" size={11} color={colors.muted} />
          )}
          <Text style={styles.when}>{since}</Text>
        </View>
        {waiting || thread.progress !== null || due !== null ? (
          <View style={styles.line}>
            {waiting && questions !== null ? (
              <Text style={styles.waits}>{questions} for you</Text>
            ) : null}
            {waiting && toDo !== null ? <Text style={styles.toDo}>{toDo}</Text> : null}
            {thread.progress === null ? null : <ProgressLine progress={thread.progress} />}
            <DueText due={due} />
          </View>
        ) : null}
        {subs > 0 ? (
          <Text style={styles.meta}>
            {closedSubs}/{subs} sub-threads closed
          </Text>
        ) : null}
        {parent === null ? null : <Text style={styles.meta}>Part of {parent}</Text>}
        {shared === null ? null : (
          <View style={styles.line}>
            <Icon name="bubble.left.and.bubble.right" size={11} color={colors.muted} />
            <Text style={styles.shared} numberOfLines={1}>
              {shared}
            </Text>
          </View>
        )}
        {thread.last === null ? null : (
          <Text style={styles.last} numberOfLines={1}>
            {thread.last.text}
          </Text>
        )}
      </Pressable>
    </ThreadSwipe>
  );
});

/**
 * A thread's row that swipes left to show Pin (or Unpin) and Close (or Reopen), as the chat list's rows do; a tap on
 * one shuts the row and does it. A slanted swipe that is the list's scroll or the panel's own swipe goes to them
 * (`SwipeRow`).
 */
function ThreadSwipe({
  thread,
  onPin,
  onState,
  children,
}: {
  thread: WorkThreadSummary;
  onPin: () => void;
  onState: () => void;
  children: ReactNode;
}) {
  const pinned = thread.pinnedAt !== undefined;
  const open = thread.state === "open";
  if (isStandIn(thread.id)) return <View style={styles.swipeFace}>{children}</View>;
  return (
    <SwipeRow
      faceStyle={styles.swipeFace}
      actions={(shut) => (
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={pinned ? `Unpin ${thread.title}` : `Pin ${thread.title}`}
            onPress={() => {
              shut();
              onPin();
            }}
            style={[styles.action, styles.actionPin]}
          >
            <Icon name={pinned ? "pin.slash" : "pin"} size={16} color={colors.onAccent} />
            <Text style={styles.actionText}>{pinned ? "Unpin" : "Pin"}</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={open ? `Close ${thread.title}` : `Reopen ${thread.title}`}
            onPress={() => {
              shut();
              onState();
            }}
            style={[styles.action, styles.actionState]}
          >
            <Icon
              name={open ? "checkmark.circle" : "arrow.uturn.backward.circle"}
              size={16}
              color={colors.text}
            />
            <Text style={[styles.actionText, styles.actionStateText]}>
              {open ? "Close" : "Reopen"}
            </Text>
          </Pressable>
        </View>
      )}
    >
      {children}
    </SwipeRow>
  );
}

/** The day's briefing over every chat's threads, as the server wrote it at 9:00: one line once it was read. */
function Briefing({
  briefing,
  only,
}: {
  briefing: { at: number; text: string } | null;
  /** The chat shown alone, if one is. */
  only: string | null;
}) {
  const [open, press] = useBriefingFold(briefing?.at ?? null);
  if (briefing === null && only === null) return null;
  return (
    <View style={styles.briefing}>
      {briefing === null ? null : (
        <>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: open }}
            onPress={press}
            style={styles.briefingHead}
          >
            <Text style={styles.groupName}>Briefing</Text>
            <Text style={[styles.said, styles.briefingAt]} numberOfLines={1}>
              Written {atMoment(briefing.at)}
            </Text>
            <Icon name={open ? "chevron.down" : "chevron.right"} size={12} color={colors.muted} />
          </Pressable>
          {open ? <Md text={briefing.text} /> : null}
        </>
      )}
      {only === null ? null : <Text style={styles.said}>Showing threads of {only}.</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  asks: { paddingBottom: 12 },
  screen: { flex: 1 },
  listArea: { flex: 1 },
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
  // A row's swipe actions, styled as the chat list's (`ChatDrawer`'s ChatSwipe).
  swipeFace: { backgroundColor: colors.background },
  actions: { flexDirection: "row", alignItems: "stretch", marginLeft: 8 },
  action: {
    width: 72,
    alignItems: "center",
    justifyContent: "center",
    gap: 2,
    borderRadius: 10,
    marginLeft: 4,
  },
  actionPin: { backgroundColor: colors.accent },
  actionState: { backgroundColor: colors.surface },
  actionText: { color: colors.onAccent, fontSize: 12, fontWeight: "600" },
  actionStateText: { color: colors.text },
  top: { flexDirection: "row", alignItems: "center", gap: 8 },
  title: { flex: 1, color: colors.text, fontSize: 16 },
  fresh: { fontWeight: "600" },
  closed: { color: colors.muted },
  when: { color: colors.muted, fontSize: 13, fontVariant: ["tabular-nums"] },
  line: { flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 22 },
  waits: { color: colors.warning, fontSize: 13, fontWeight: "600" },
  toDo: { color: colors.text, fontSize: 13, fontWeight: "500" },
  // Under a thread's title, past its mark.
  meta: { color: colors.muted, fontSize: 13, paddingLeft: 22 },
  said: { color: colors.muted, fontSize: 13 },
  shared: { flex: 1, color: colors.muted, fontSize: 13 },
  last: { color: colors.muted, fontSize: 14, paddingLeft: 22 },
  group: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 6,
  },
  groupName: { flex: 1, color: colors.text, fontSize: 15, fontWeight: "700" },
  openChat: { color: colors.accent, fontSize: 14, fontWeight: "600" },
  briefingHead: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 44 },
  briefingAt: { flex: 1 },
  briefing: {
    gap: 6,
    margin: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
});
