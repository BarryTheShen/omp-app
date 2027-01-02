/**
 * One Workbench thread, as the omp app shows it: its head (state, kind, tags, steps, links, the thread it is part of and
 * its sub-threads, Close or Reopen), its timeline (the chat's updates as Markdown with their pictures, every event in a
 * line, what the person wrote), its questions answered in place (the answers go to the chat once each has one, or
 * sooner with Send now), and a message box, whose words, pictures and files go to the chat that owns the thread.
 */
import type { AppClient } from "@omp-app/client";
import {
  type FolderPath,
  type SentFile,
  splitAttached,
  type ThreadId,
  type WorkspaceRelativePath,
  type WorkThreadAnswer,
  type WorkThreadEntry,
  type WorkThreadImageUpload,
  type WorkThreadQuestion,
  type WorkThreadQuestionType,
  type WorkThreadSummary,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { useNavigation } from "@react-navigation/native";
import { FlashList, type FlashListRef, useRecyclingState } from "@shopify/flash-list";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Pressable,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { dueOf, useThreadEtas } from "../../ui/src/panels/workbench/etas";
import { useKeptValue } from "../../ui/src/panels/workbench/kept";
import {
  type Draft,
  isOtherLabel,
  keptDrafts,
  NO_DRAFTS,
  withChoice,
  withOther,
  withoutSent,
} from "../../ui/src/panels/workbench/keptForms";
import { endedWithout, leftWith, withdrawnFor } from "../../ui/src/panels/workbench/leftWords";
import { chatFolder, sentIn, threadChat } from "../../ui/src/panels/workbench/messages";
import { isStandIn, SENDING } from "../../ui/src/panels/workbench/outbox";
import { usePlanWords } from "../../ui/src/panels/workbench/plans";
import { begunWith, useQuestionClocks } from "../../ui/src/panels/workbench/questionClocks";
import {
  setQuestionType,
  typeOf,
  useQuestionTypes,
} from "../../ui/src/panels/workbench/questionTypes";
import {
  ALL_FOLDED,
  askedText,
  earlierText,
  foldOf,
  referencesOf,
  rowWith,
  type TimelineRow,
  threadRows,
} from "../../ui/src/panels/workbench/rows";
import { hereOf } from "../../ui/src/panels/workbench/shares";
import { outboxOf, useRealThreadId } from "../../ui/src/panels/workbench/threads";
import { useLeftWords } from "../../ui/src/panels/workbench/useLeftWords";
import {
  asksIn,
  authorName,
  opensAt,
  questionsWait,
  waitingIn,
} from "../../ui/src/panels/workbench/words";
import { useDrawn } from "../../ui/src/perf/drawn";
import { timedSend } from "../../ui/src/perf/sends";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { ago } from "./ChatDrawer";
import { ClockTap } from "./ClockTap";
import { Icon } from "./chrome";
import { EntryImages } from "./EntryImages";
import { EntryQuotes } from "./EntryQuotes";
import { RowKeyContext } from "./FigureView";
import { useFocusedChat } from "./focusedChat";
import { GoesAhead } from "./GoesAhead";
import { useMinutes, useThreads } from "./inView";
import { useKeyboardKeyRoom } from "./KeyboardKey";
import { useKeyboardRoom } from "./keyboard";
import { useLatest } from "./latest";
import { LinkPlace, ThreadLinks } from "./links";
import { useTitleRoom } from "./panePlace";
import { Choice } from "./Questions";
import { Md } from "./Rows";
import { ReaderHand } from "./readerHand";
import { opensSent, SentFiles } from "./SentFiles";
import { OverBoxScroll } from "./sideSwipeScroll";
import { useSwingWatch } from "./swing";
import { ThreadBar, ThreadHeadSheet, ThreadTitleButton } from "./ThreadBar";
import { ThreadBox } from "./ThreadBox";
import { useSharedWith } from "./ThreadChats";
import { LinkLine, ThreadHead } from "./ThreadHead";
import { TypeMark } from "./TypeMark";
import { colors } from "./theme";
import { linkPieces, ThreadNamesContext, useThreadsNamed } from "./threadIds";
import { type ThreadToOpen, useThreadLinks } from "./threadLinks";
import { useToTop } from "./toTop";
import { WayToTop } from "./wayToTop";
import { useThread } from "./workbench";

type QuestionEntry = Extract<WorkThreadEntry, { type: "question" }>;
type AnswerEntry = Extract<WorkThreadEntry, { type: "answer" }>;
const NO_ANSWERS: ReadonlyMap<string, AnswerEntry> = new Map();
const NO_QUESTIONS: readonly WorkThreadQuestion[] = [];

/** This near its end (points) the thread counts as read at its end. */
const AT_END_WITHIN = 120;
const DRAWS_OF_END = 5;
const AT_END = { toEnd: true } as const;
/** A question with less than this in view (points) is not there to be read. */
const SEEN_FROM = 40;
/** The line that says a question waits, over the box: its height, and with the gap under it the room it takes. */
const AWAY_HEIGHT = 36;
const AWAY_ROOM = AWAY_HEIGHT + 6;

export function ThreadScreen({
  client,
  id: opened,
  at,
  chatId,
  folder,
  onOpenThread,
  onOpenChat,
  onOpenFile,
}: {
  client: AppClient;
  id: WorkThreadSummary["id"];
  /** The entry it opens at, where a quote's words stand; undefined: as `opensAt` says. */
  at: ThreadToOpen["at"];
  /** The chat the Workbench was opened from; null from the dashboard (every chat's Workbench). */
  chatId: ThreadId | null;
  /**
   * Where a thread's file links start: that chat's folder (used only for a thread it owns), or from the dashboard the
   * folder of the chat that owns the thread.
   */
  folder: FolderPath | null;
  onOpenThread: (thread: ThreadToOpen) => void;
  onOpenChat: (threadId: ThreadId) => void;
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
}) {
  // Opened while on its way to the server, it goes on under the id it got there, its reply box with it (`renameKept`).
  const id = useRealThreadId(client, opened);
  const replyBox = `reply:${id}` as const;
  const { summary: readSummary, entries, quotes, reread, problem, current } = useThread(client, id);
  useDrawn("thread");
  // Every thread has its opening entry: with none, its first read is on its way.
  useWaitProbe(
    client,
    "workbench: a thread",
    entries.length === 0 && problem === null,
    "workbench",
  );
  // Of Workbench's list only what is drawn from it: it is new with each thing any agent writes in any thread.
  const listed = useThreads(client, ({ list }) =>
    readSummary !== null ? undefined : list?.threads.find((thread) => thread.id === id),
  );
  const mainChat = useThreads(client, ({ list }) => list?.mainChat);
  // Until its read arrives, the thread's head shows the summary the list already has: its title, state and steps at once.
  const summary = readSummary ?? listed ?? null;
  const etas = useThreadEtas(client);
  const minute = useMinutes();
  const now = Date.now();
  const due = summary === null ? null : dueOf(summary, etas, now);
  const plan = usePlanWords(client, id, now);
  // The top bar's title follows the thread's (a rename here, on another device or by the chat shows there too), and a
  // tap on it opens the thread's head, as the bar under it does.
  const navigation = useNavigation();
  const title = summary?.title;
  const [details, setDetails] = useState(false);
  const titleRoom = useTitleRoom();
  useEffect(() => {
    if (title !== undefined)
      navigation.setOptions({
        title,
        headerTitle: () => (
          <ThreadTitleButton title={title} maxWidth={titleRoom} onPress={() => setDetails(true)} />
        ),
      });
  }, [navigation, title, titleRoom]);
  // A thread's id in an entry stands there as its name, which opens it (`nameThreadIds`, `ThreadLinks`).
  const { names: threadNames, open: openLinkedThread } = useThreadLinks(client, onOpenThread);
  const insets = useSafeAreaInsets();
  const atTop = useToTop();
  // The screen gives the keyboard its room frame by frame; the box keeps what is under it itself (`MessageBox`).
  const room = useKeyboardRoom(insets.bottom, 0);
  // The key that hides the keyboard stands over the list's foot, where one's own newest message would be under it.
  const keyRoom = useKeyboardKeyRoom();
  // The latest answer to each question of each ask, by `ask:questionId`, and what each ask sent already. The same ones
  // until an entry comes: with a list of its own at every drawing, each tap drew every entry in view again (0.1 s).
  /** What was read as it was opened: what newer updates replaced of that is folded, and nothing folds while you look. */
  const [readTo, setReadTo] = useState<number | null>(null);
  if (readTo === null && readSummary !== null) setReadTo(readSummary.seenAt ?? 0);
  const [unfolded, setUnfolded] = useState(ALL_FOLDED);
  const unfold = (row: string) => setUnfolded((now) => new Set([...now, row]));
  const { answers, asks, timeline, references } = useMemo(() => {
    const answers = new Map<string, AnswerEntry>();
    for (const entry of entries)
      if (entry.type === "answer") answers.set(`${entry.ask}:${entry.questionId}`, entry);
    const timeline = threadRows(entries, readTo ?? 0, unfolded);
    const rowOf = (entry: string) => rowWith(timeline, entries, entry);
    const references = new Map(
      timeline.rows.map((row, place) => [
        row.id,
        referencesOf(quotes?.[row.id], id, timeline.rows, place, rowOf),
      ]),
    );
    return { answers, asks: asksIn(entries), timeline, references };
  }, [entries, readTo, unfolded, quotes, id]);
  const shown = timeline.rows;
  // Opened for an entry that is folded away, it unfolds there.
  const [ledTo, setLedTo] = useState<string | undefined>(undefined);
  const named = at === undefined ? undefined : rowWith(timeline, entries, at);
  const foldedAway = named === undefined || ledTo === at ? undefined : foldOf(shown, named);
  if (readSummary !== null && ledTo !== at) {
    setLedTo(at);
    if (foldedAway !== undefined) unfold(foldedAway);
  }
  const owner = summary?.owner ?? null;
  const shared = useSharedWith(client, id);
  const isHere = (chat: ThreadId | null): boolean =>
    chat !== null && (chat === owner || shared.includes(chat));
  // A shared thread is read in another chat than its owner's too: its links start in the owner's folder all the same.
  const ownerFolder = useThreads(
    client,
    ({ list }) => list?.chats?.find((chat) => chat.threadId === owner)?.folder,
  );
  // A thread of the chat under it: `@` in its reply box offers that chat's files and extensions' rows.
  const focused = useFocusedChat();
  const mentionChat = isHere(focused?.threadId ?? null) ? focused : null;
  // The files sent here are in the folder of the chat the thread's messages go to.
  const files = threadChat(owner, mainChat);
  const canFile = client.hasCapability("host.chat-folder");
  // biome-ignore lint/correctness/useExhaustiveDependencies: another server may answer for its folders after an update
  const localFolder = useMemo(() => chatFolder(client, files), [client, files, canFile]);
  const openSent = opensSent(localFolder, onOpenFile);
  const sent = useMemo(() => sentIn(entries), [entries]);
  const send = useLatest(async (text: string, images: WorkThreadImageUpload[]) => {
    // It shows in the thread from the press on, marked as on its way (`outbox.ts`).
    goTo("end");
    await outboxOf(client).send({ kind: "message", thread: id, text, images, box: replyBox });
    return undefined;
  });
  // The thread opens on its latest entry, or while it waits on the person on the first words they have not read
  // (`opensAt`), and stays there while its entries arrive and their heights settle (Markdown, pictures and question
  // cards measure taller than the list's first guess), until the person scrolls it themselves. The list starts there by
  // itself (`initialScrollIndex`), and goes by its first tenth of a second only.
  const listRef = useRef<FlashListRef<TimelineRow>>(null);
  const stays = useRef(true);
  /** What the thread stands on: an entry, its end, or the place it is at. Chosen once it is as the server has it. */
  const standsOn = useRef<WorkThreadEntry["id"] | "end" | "here">("end");
  const chosen = useRef(false);
  if (!chosen.current && readSummary !== null && shown.length > 0 && foldedAway === undefined) {
    standsOn.current =
      shown.find((entry) => entry.id === named)?.id ??
      opensAt(shown, asks, readSummary.seenAt ?? 0, readSummary.state)?.id ??
      "end";
    chosen.current = current;
  }
  /** That entry's place in the list; -1: the end. */
  const standingAt = (): number => shown.findIndex((entry) => entry.id === standsOn.current);
  /** While the reader moves the list, nothing else does. */
  const [hand] = useState(() => new ReaderHand());
  const swing = useSwingWatch(client, "thread");
  const scrollView = () =>
    listRef.current?.getNativeScrollRef() as unknown as ScrollViewInstance | null | undefined;
  const wayToTop = useMemo(
    () =>
      new WayToTop(
        () => listRef.current,
        (y, animated) => {
          swing.put("top");
          const view =
            listRef.current?.getNativeScrollRef() as unknown as ScrollViewInstance | null;
          view?.scrollTo({ y, animated });
        },
        () => hand.rests(),
      ),
    [swing, hand],
  );
  useEffect(() => () => wayToTop.stops(), [wayToTop]);
  const clockTapped = useCallback(() => {
    stays.current = false;
    hand.tapsClock(0);
    wayToTop.begins(0);
  }, [hand, wayToTop]);
  /**
   * On the way to the end from further up the last entries are drawn first, as in a chat (`pinEnd`): taken there before,
   * the thread was empty for some pictures. How many layouts are still waited for: the entries' true heights may bring
   * others to the end.
   */
  const drawsOfEnd = useRef(0);
  const stand = () => {
    const list = listRef.current;
    if (hand.moves || !stays.current || standsOn.current === "here") {
      drawsOfEnd.current = 0;
      return;
    }
    if (list === null || shown.length === 0) return;
    const at = standingAt();
    const place = at === -1 ? undefined : list.getLayout(at);
    if (place === undefined) {
      if (drawsOfEnd.current > 0 && list.drawEnd()) {
        drawsOfEnd.current -= 1;
        return;
      }
      drawsOfEnd.current = 0;
      swing.put("end");
      // Straight to the scroll view's end, as the chat does (`pinEnd`): with the last entry not drawn yet, FlashList's
      // own `scrollToEnd` goes to its top first.
      scrollView()?.scrollToEnd({ animated: false });
      return;
    }
    const above = list.getFirstItemOffset();
    const end = above + list.getChildContainerDimensions().height - list.getWindowSize().height;
    swing.put("held");
    list.scrollToOffset({
      offset: Math.max(0, Math.min(end, above + place.y)),
      animated: false,
    });
  };
  const goTo = (place: WorkThreadEntry["id"] | "end") => {
    hand.rests();
    wayToTop.stops();
    stays.current = true;
    standsOn.current = place;
    drawsOfEnd.current = place === "end" ? DRAWS_OF_END : 0;
    stand();
  };
  /**
   * The keyboard (or the box's panel in its place) makes the list shorter, and iOS leaves its place: what stood right
   * above the box went under. At its end the list stays there; standing on an entry it moves up as the keyboard does,
   * and stays where that leaves it: a question's field one taps into is as a rule at the foot of the screen.
   *
   * That is only while a field is typed in, and only as far as the list's foot goes up. The page gets its own top bar
   * (116 pt) a moment after its first layout, which took the list's top: taken for the keyboard, a thread opened on new
   * words stood that far into them, their first lines out of sight (Dec 26).
   */
  const foot = useRef(0);
  const resized = () => {
    // The line that leads to a question makes the list shorter too, which is not the keyboard's doing.
    const now = (scrollView()?.getBoundingClientRect().bottom ?? 0) + (awayShown ? AWAY_ROOM : 0);
    const higher = foot.current - now;
    foot.current = now;
    if (hand.moves || !stays.current) return;
    const typing = TextInput.State.currentlyFocusedInput() !== null;
    if (higher > 0 && typing && standingAt() !== -1) standsOn.current = "here";
    if (standsOn.current !== "here") stand();
    else if (listRef.current !== null)
      listRef.current.scrollToOffset({
        offset: Math.max(0, listRef.current.getAbsoluteLastScrollOffset() + higher),
        animated: false,
      });
  };
  // While none of the questions that wait is in view, a line over the box says so and leads to the nearest.
  const waiting = waitingIn(shown, asks, summary?.state);
  const [away, setAway] = useState<{ entry: WorkThreadEntry["id"]; above: boolean } | null>(null);
  const awayShown = away !== null && waiting.asks.includes(away.entry);
  const lookForWaiting = () => {
    const list = listRef.current;
    if (list === null || (waiting.asks.length === 0 && away === null)) return;
    const top = list.getAbsoluteLastScrollOffset() - list.getFirstItemOffset();
    const bottom = top + list.getWindowSize().height;
    let nearest: typeof away = null;
    for (const entry of waiting.asks) {
      const place = list.getLayout(shown.findIndex((one) => one.id === entry));
      if (place === undefined) continue;
      if (place.y + place.height < top + SEEN_FROM) nearest = { entry, above: true };
      else {
        if (place.y <= bottom - SEEN_FROM) nearest = null;
        else nearest ??= { entry, above: false };
        break;
      }
    }
    setAway((was) =>
      was?.entry === nearest?.entry && was?.above === nearest?.above ? was : nearest,
    );
  };

  const here = hereOf(owner, shared, chatId);
  const openChat = useLatest(onOpenChat);
  const openQuoted = useLatest((thread: WorkThreadSummary["id"], entry: string | undefined) => {
    if (thread !== id) openLinkedThread(thread, entry);
    else if (entry !== undefined) {
      const row = rowWith(timeline, entries, entry);
      const fold = foldOf(shown, row);
      if (fold === undefined) goTo(row);
      else {
        // It stands there once it is unfolded.
        hand.rests();
        wayToTop.stops();
        stays.current = true;
        standsOn.current = row;
        unfold(fold);
      }
    }
  });
  const goToRow = useLatest(goTo);
  const turnFold = useLatest((row: string) => {
    // What is unfolded stands under its line, which stays where it is.
    stays.current = false;
    setUnfolded((now) => {
      const next = new Set(now);
      if (!next.delete(row)) next.add(row);
      return next;
    });
  });
  const openNamed = useLatest((name: string) => openSent?.(name));
  const onOpenSent = openSent === undefined ? undefined : openNamed;
  const renderEntry = useCallback(
    ({ item }: { item: TimelineRow }) => {
      const quoted = references.get(item.id);
      return (
        <RowKeyContext.Provider value={item.id}>
          <EntryView
            client={client}
            threadId={id}
            here={here}
            entry={item}
            answers={item.type === "question" ? answers : null}
            sent={asks.get(item.id)?.sent ?? null}
            answeredBelow={timeline.answeredBelow.get(item.id)}
            onRow={goToRow}
            onFold={turnFold}
            minute={minute}
            onOpenChat={openChat}
            onOpenThread={openLinkedThread}
            onOpenSent={onOpenSent}
          />
          {quoted === undefined || quoted.length === 0 ? null : (
            <EntryQuotes
              row={item.id}
              quotes={quoted}
              here={{ thread: id, chat: here }}
              onOpenThread={openQuoted}
              onOpenChat={openChat}
            />
          )}
        </RowKeyContext.Provider>
      );
    },
    [
      client,
      id,
      here,
      answers,
      asks,
      timeline,
      references,
      goToRow,
      turnFold,
      minute,
      openChat,
      openLinkedThread,
      openQuoted,
      onOpenSent,
    ],
  );

  return (
    <LinkPlace
      client={client}
      folder={chatId === null || owner === chatId ? folder : (ownerFolder ?? null)}
      onOpenFile={onOpenFile}
    >
      <ThreadLinks onOpenThread={openLinkedThread} onOpenChat={openChat}>
        <ThreadNamesContext.Provider value={threadNames}>
          <ClockTap on={atTop} onTap={clockTapped} />
          <Animated.View style={[styles.screen, room.screenStyle]}>
            {summary === null ? null : (
              <ThreadBar summary={summary} due={due} plan={plan} onOpen={() => setDetails(true)} />
            )}
            <FlashList<TimelineRow>
              ref={listRef}
              automaticallyAdjustsScrollIndicatorInsets={false}
              // The app takes it there (`ClockTap`).
              scrollsToTop={false}
              data={shown}
              onScrollBeginDrag={() => {
                hand.pulls();
                wayToTop.stops();
                stays.current = false;
              }}
              // The reader's own scroll decides whether the newest entry stays in view: at the end again, it does.
              onScroll={({ nativeEvent }) => {
                swing.moved(nativeEvent, hand.moves);
                lookForWaiting();
                if (!hand.moves) return;
                const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
                const below = contentSize.height - contentOffset.y - layoutMeasurement.height;
                stays.current = below < AT_END_WITHIN;
                standsOn.current = "end";
              }}
              onScrollEndDrag={({ nativeEvent }) => {
                hand.letGo(nativeEvent);
              }}
              onMomentumScrollEnd={({ nativeEvent }) => {
                if (hand.momentumEnded(nativeEvent.contentOffset.y)) wayToTop.stops();
              }}
              onContentSizeChange={() => {
                stand();
                lookForWaiting();
              }}
              onLayout={() => {
                resized();
                lookForWaiting();
              }}
              roomAtEnd={() => (drawsOfEnd.current > 0 && !hand.moves ? keyRoom : undefined)}
              footHeight={() => keyRoom}
              onCommitLayoutEffect={() => {
                if (drawsOfEnd.current > 0) stand();
                wayToTop.laidOut();
              }}
              keyExtractor={(entry) => entry.id}
              getItemType={(row) => (timeline.answeredBelow.has(row.id) ? "asked" : row.type)}
              // A thread shorter than the screen starts right under its head, as written, with no gap above it
              // (`startRenderingFromBottom` pushed a new thread's few entries down to the box).
              // (-1: its entries are not read yet, and it starts once they are.)
              initialScrollIndex={
                shown.length === 0 ? -1 : standingAt() === -1 ? shown.length - 1 : standingAt()
              }
              // At the end itself: the list went to the top of its last entry and `stand` to the end, in turns for the
              // first tenth of a second, so an entry taller than the screen flashed (Dec 26).
              initialScrollIndexParams={standingAt() === -1 ? AT_END : undefined}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              renderScrollComponent={OverBoxScroll}
              ListHeaderComponent={
                readSummary === null && problem !== null ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void reread().catch(() => undefined)}
                    style={styles.head}
                  >
                    <Text style={styles.problem}>{problem} Tap to retry.</Text>
                  </Pressable>
                ) : null
              }
              ListFooterComponent={keyRoom === 0 ? null : <View style={{ height: keyRoom }} />}
              renderItem={renderEntry}
            />
            <View>
              {!awayShown ? null : (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => goTo(away.entry)}
                  style={styles.away}
                >
                  <Icon
                    name={away.above ? "arrow.up" : "arrow.down"}
                    size={12}
                    color={colors.warning}
                  />
                  <Text style={styles.awayText}>{questionsWait(waiting.questions)}</Text>
                </Pressable>
              )}
              <ThreadBox
                client={client}
                box="thread"
                title={title ?? "the thread"}
                label="Write in the thread"
                placeholder="Reply in the thread…"
                sendLabel="Send reply"
                kept={replyBox}
                sent={sent}
                localFolder={localFolder}
                onSend={send}
                chat={mentionChat}
                to={files}
                testID="thread-reply"
              />
            </View>
          </Animated.View>
          {summary === null ? null : (
            <ThreadHeadSheet open={details} onClose={() => setDetails(false)}>
              <ThreadHead
                client={client}
                summary={summary}
                due={due}
                plan={plan}
                entries={entries}
                chatId={chatId}
                onOpenThread={(thread) => {
                  setDetails(false);
                  onOpenThread(thread);
                }}
                onOpenChat={(chat) => {
                  setDetails(false);
                  onOpenChat(chat);
                }}
              />
            </ThreadHeadSheet>
          )}
        </ThreadNamesContext.Provider>
      </ThreadLinks>
    </LinkPlace>
  );
}

/** An entry's words, and the files named under them when a person wrote it. */
const written = ({
  by,
  text,
}: Extract<WorkThreadEntry, { type: "created" | "message" }>): {
  readonly text: string;
  readonly files: readonly SentFile[];
} => (by.kind === "person" ? splitAttached(text) : { text, files: [] });

const EntryView = memo(function EntryView({
  client,
  threadId,
  here,
  entry,
  answers,
  sent,
  answeredBelow,
  onRow,
  onFold,
  onOpenChat,
  onOpenThread,
  onOpenSent,
}: {
  client: AppClient;
  threadId: WorkThreadSummary["id"];
  /** The chat it calls "This chat". */
  here: ThreadId | null;
  entry: TimelineRow;
  /** For an ask: the answers of the thread; null for any other entry. */
  answers: ReadonlyMap<string, AnswerEntry> | null;
  /** For an ask: the questions already sent to the chat. */
  sent: ReadonlySet<string> | null;
  /** For an ask with all its answers further down: the row that has them. */
  answeredBelow: string | undefined;
  /** Goes to a row. */
  onRow: (row: string) => void;
  /** Folds or unfolds earlier updates. */
  onFold: (row: string) => void;
  /** The minute it is: with a new one, how long ago the entry was is said anew. */
  minute: number;
  onOpenChat: (threadId: ThreadId) => void;
  onOpenThread: (id: WorkThreadSummary["id"]) => void;
  /** Opens a file a message here named; undefined: its chat's folder is not known. */
  onOpenSent: ((name: string) => void) | undefined;
}) {
  const head = (
    <Text style={styles.by}>
      {authorName(entry.by, here)} ·{" "}
      {isStandIn(entry.id) ? SENDING : ago(new Date(entry.at).toISOString())}
    </Text>
  );
  /** An event: who did it and what, in one muted line, as a repository's issue shows a close or a label. */
  const event = (words: string) => (
    <Text style={styles.line}>
      {authorName(entry.by, here)} {words}
    </Text>
  );
  switch (entry.type) {
    case "created": {
      const { text, files } = written(entry);
      return entry.text.trim() === "" && (entry.images?.length ?? 0) === 0 ? (
        event("opened it")
      ) : (
        <View style={styles.entry}>
          {head}
          {text.trim() === "" ? null : <Md text={text} selectable />}
          <SentFiles files={files} onOpen={onOpenSent} />
          {(entry.images?.length ?? 0) === 0 ? null : (
            <EntryImages client={client} thread={threadId} entry={entry} />
          )}
        </View>
      );
    }
    case "update":
      return (
        <View style={styles.entry}>
          {head}
          <UpdateWords client={client} threadId={threadId} entry={entry} />
          {entry.progress === undefined ? null : (
            <Text style={styles.meta}>
              {entry.progress.done} of {entry.progress.total} steps done
            </Text>
          )}
        </View>
      );
    case "progress":
      return event(
        `moved it to step ${Math.min(entry.progress.done + 1, entry.progress.total)} of ${entry.progress.total}`,
      );
    case "message": {
      const { text, files } = written(entry);
      return entry.by.kind === "person" ? (
        <View style={styles.mineWrap}>
          <View style={styles.mine}>
            {text === "" ? null : <Md text={text} bubble selectable />}
            <SentFiles files={files} onOpen={onOpenSent} />
            {(entry.images?.length ?? 0) === 0 ? null : (
              <EntryImages client={client} thread={threadId} entry={entry} />
            )}
          </View>
        </View>
      ) : (
        <View style={styles.entry}>
          {head}
          <Md text={entry.text} selectable />
          {(entry.images?.length ?? 0) === 0 ? null : (
            <EntryImages client={client} thread={threadId} entry={entry} />
          )}
        </View>
      );
    }
    case "question": {
      const waiting = entry.questions.filter(
        (question) =>
          !(sent?.has(question.id) ?? false) &&
          answers?.get(`${entry.id}:${question.id}`) === undefined,
      ).length;
      const ready = entry.questions.filter(
        (question) =>
          !(sent?.has(question.id) ?? false) &&
          answers?.get(`${entry.id}:${question.id}`) !== undefined,
      ).length;
      const left = entry.questions.filter(({ id }) => !(sent?.has(id) ?? false));
      const below = answeredBelow !== undefined;
      return (
        <View style={below ? null : styles.entry}>
          {below ? (
            <Pressable accessibilityRole="button" onPress={() => onRow(answeredBelow)} hitSlop={8}>
              <Text style={styles.line}>
                {authorName(entry.by, here)} {askedText(entry)}{" "}
                <Text style={styles.leads}>Answered below</Text>
              </Text>
            </Pressable>
          ) : (
            head
          )}
          <AskQuestions
            client={client}
            threadId={threadId}
            ask={entry}
            // Answers that went at different times stand where they were given.
            shown={below ? NO_QUESTIONS : left.length === 0 ? entry.questions : left}
            answers={answers ?? NO_ANSWERS}
          />
          {waiting > 0 && ready > 0 ? (
            <SendNow
              client={client}
              threadId={threadId}
              ask={entry.id}
              ready={ready}
              total={entry.questions.length}
            />
          ) : null}
        </View>
      );
    }
    case "answers":
      return (
        <View style={styles.entry}>
          {head}
          {entry.ask.questions.map((question) => {
            const answer = entry.answers.get(question.id);
            return answer === undefined ? null : (
              <AnsweredQuestion key={question.id} question={question} answer={answer} />
            );
          })}
        </View>
      );
    case "earlier":
      return (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: entry.open }}
          onPress={() => onFold(entry.id)}
          style={styles.fold}
        >
          <Icon
            name={entry.open ? "chevron.down" : "chevron.right"}
            size={11}
            color={colors.muted}
          />
          <Text style={styles.lineText}>{earlierText(entry)}</Text>
        </Pressable>
      );
    case "links":
      return (
        <View style={styles.linkLine}>
          <Text style={styles.lineText}>{authorName(entry.by, here)} linked </Text>
          {entry.links.map((link, at) => (
            <View key={JSON.stringify(link)} style={styles.link}>
              {at === 0 ? null : <Text style={styles.lineText}>, </Text>}
              <LinkLine link={link} onOpenChat={onOpenChat} onOpenThread={onOpenThread} />
            </View>
          ))}
        </View>
      );
    case "state":
      return event(entry.state === "open" ? "reopened it" : "closed it");
    case "owner":
      return event(entry.owner === null ? "left it to no chat" : "handed it to a chat");
    default:
      return null;
  }
});

function UpdateWords({
  client,
  threadId,
  entry,
}: {
  client: AppClient;
  threadId: WorkThreadSummary["id"];
  entry: Extract<WorkThreadEntry, { type: "update" }>;
}) {
  const text = useThreads(client, ({ list }) => linkPieces(entry, threadId, list?.threads ?? []));
  return <Md text={text} selectable />;
}

/** Some of an ask's questions answered, others not: what is answered can go to the chat now. */
function SendNow({
  client,
  threadId,
  ask,
  ready,
  total,
}: {
  client: AppClient;
  threadId: WorkThreadSummary["id"];
  ask: string;
  ready: number;
  total: number;
}) {
  const [problem, setProblem] = useRecyclingState<string | null>(null, [ask]);
  const [sending, setSending] = useRecyclingState(false, [ask]);
  const send = () => {
    setSending(true);
    setProblem(null);
    client
      .port(WorkThreadsPort)
      .sendAnswers({ id: threadId, ask })
      .catch((failure: unknown) =>
        setProblem(failure instanceof Error ? failure.message : String(failure)),
      )
      .finally(() => setSending(false));
  };
  return (
    <View style={styles.sendNow}>
      <Text style={styles.meta}>
        {ready} of {total} answered
      </Text>
      <Pressable
        accessibilityRole="button"
        disabled={sending}
        onPress={send}
        style={({ pressed }) => [styles.button, styles.primary, (pressed || sending) && styles.dim]}
      >
        <Text style={styles.primaryLabel}>
          {sending ? "Sending…" : `Send ${ready} ${ready === 1 ? "answer" : "answers"} now`}
        </Text>
      </Pressable>
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
    </View>
  );
}

/**
 * An ask's questions. What is picked and written in them is kept until it is sent, as the web's card keeps it and under
 * its key: the list gives this view to another entry when it scrolls away, and the answers went with it, as they did when
 * the thread was left or iOS ended the app.
 */
function AskQuestions({
  client,
  threadId,
  ask,
  shown,
  answers,
}: {
  client: AppClient;
  threadId: WorkThreadSummary["id"];
  ask: QuestionEntry;
  /** Those that stand here. */
  shown: readonly WorkThreadQuestion[];
  answers: ReadonlyMap<string, AnswerEntry>;
}) {
  const answered = (question: WorkThreadQuestion) =>
    answers.get(`${ask.id}:${question.id}`)?.answer ?? null;
  const waits = ask.questions.some(
    (question) => answered(question) === null || endedWithout(answered(question) ?? undefined),
  );
  /** The questions whose answer went from this card; the list gives the view to another ask when it scrolls away. */
  const [own, setOwn] = useState<readonly string[]>([]);
  const isOwn = (question: string) => own.includes(`${ask.id}:${question}`);
  const key =
    waits || ask.questions.some(({ id }) => isOwn(id))
      ? (`answers:${threadId}:${ask.id}` as const)
      : null;
  const [kept, keep, , change] = useKeptValue(client, key, NO_DRAFTS, keptDrafts);
  const ends = new Map(
    ask.questions.flatMap((question) => {
      const answer = answered(question);
      return answer === null ? [] : [[question.id, answer] as const];
    }),
  );
  useLeftWords(client, threadId, leftWith(ask.questions, ends, kept, isOwn), change);
  const types = useQuestionTypes(client);
  const clockOf = useQuestionClocks(client);
  return shown.map((question) => (
    <QuestionView
      key={question.id}
      client={client}
      threadId={threadId}
      ask={ask}
      question={question}
      type={typeOf(types, { thread: threadId, ask: ask.id, question: question.id })}
      answered={answered(question)}
      draft={kept[question.id] ?? null}
      onDraft={(draft) => {
        const place = { thread: threadId, ask: ask.id, question: question.id };
        begunWith(client, place, clockOf(place));
        keep({ ...kept, [question.id]: draft });
      }}
      onSends={() => {
        const { [question.id]: draft } = kept;
        return (isThere) => {
          setOwn((before) => [...before, `${ask.id}:${question.id}`]);
          // Also when this view is gone by now, or shows another entry.
          if (isThere && draft !== undefined)
            change((now) => withoutSent(now, { [question.id]: draft }));
        };
      }}
    />
  ));
}

/** A question with what you answered to it. */
function AnsweredQuestion({
  question,
  answer,
}: {
  question: WorkThreadQuestion;
  answer: WorkThreadAnswer;
}) {
  const named = useThreadsNamed();
  const withdrawn = withdrawnFor(answer);
  const ended = endedWithout(answer);
  const note = answer.skipped && !ended ? undefined : (withdrawn ?? answer.note);
  const said = answer.skipped
    ? "Skipped"
    : [...answer.picked, ...(answer.typed === undefined ? [] : [answer.typed])].join(", ");
  return (
    <View style={styles.question}>
      <Text style={styles.questionText}>{named(question.question)}</Text>
      <Text style={styles.answered}>{withdrawn === null ? named(said) : "Withdrawn"}</Text>
      {note === undefined ? null : (
        <Text style={styles.meta}>{ended ? note : `Note: ${named(note)}`}</Text>
      )}
    </View>
  );
}

/** A question of an ask: its answers to pick (or words of your own), Answer or Skip; once answered, what you said. */
function QuestionView({
  client,
  threadId,
  ask,
  question,
  type,
  answered,
  draft,
  onDraft,
  onSends,
}: {
  client: AppClient;
  threadId: WorkThreadSummary["id"];
  ask: QuestionEntry;
  question: WorkThreadQuestion;
  /** What it needs of the person; null where nobody sorts them, and for one put away. */
  type: WorkThreadQuestionType | null;
  answered: WorkThreadAnswer | null;
  /** What was picked and written so far; null while nothing was, and the recommended choice stands. */
  draft: Draft | null;
  onDraft: (draft: Draft) => void;
  /** The answer goes to the server; what it gives back is called once that answered, and whether it is there. */
  onSends: () => (isThere: boolean) => void;
}) {
  const choices = question.options.length > 0;
  const recommended =
    question.recommended === undefined ? undefined : question.options[question.recommended];
  const now: Draft = draft ?? {
    picked: recommended === undefined ? [] : [recommended.label],
    typed: undefined,
    note: undefined,
    skipped: false,
  };
  const { multi } = question;
  const { typed } = now;
  // With one answer to give, Other… is it: this app kept, and sent, the choice above it too until 2026-12-25.
  const picked = choices && !multi && typed !== undefined ? [] : now.picked;
  const named = useThreadsNamed();
  const written = typed?.trim() ?? "";
  const undecided = picked.length === 0 && written === "";
  // Written in the web's card, which has a field for it.
  const note = now.note?.trim() ?? "";
  const change = (next: Draft) => onDraft({ ...next, skipped: false });
  // FlashList reuses this view for another question while scrolling: the state starts again for each question.
  const [problem, setProblem] = useRecyclingState<string | null>(null, [ask.id, question.id]);
  const [sending, setSending] = useRecyclingState(false, [ask.id, question.id]);
  /** Other… was just pressed: its field takes the keyboard, which one that scrolls into view does not. */
  const [writing, setWriting] = useRecyclingState(false, [ask.id, question.id]);
  /** What Other… held when a choice took its place: pressed by mistake, the words are back with Other…. */
  const [words, setWords] = useRecyclingState("", [ask.id, question.id]);

  const send = async (answer: WorkThreadAnswer) => {
    setSending(true);
    setProblem(null);
    const isOver = onSends();
    try {
      await timedSend(
        client,
        "workbench answer",
        client
          .port(WorkThreadsPort)
          .answer({ id: threadId, ask: ask.id, questionId: question.id, answer }),
      );
      isOver(true);
    } catch (error) {
      isOver(false);
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setSending(false);
    }
  };

  if (answered !== null) return <AnsweredQuestion question={question} answer={answered} />;

  return (
    <View style={styles.question}>
      {question.header === undefined && type === null ? null : (
        <View style={styles.questionHead}>
          {question.header === undefined ? null : (
            <Text style={[styles.meta, styles.header]}>{question.header}</Text>
          )}
          {type === null ? null : (
            <TypeMark
              type={type}
              onPick={(next) => {
                setProblem(null);
                setQuestionType(
                  client,
                  { thread: threadId, ask: ask.id, question: question.id },
                  next,
                ).catch((error: unknown) =>
                  setProblem(error instanceof Error ? error.message : String(error)),
                );
              }}
            />
          )}
        </View>
      )}
      {question.context === undefined ? null : <Md text={question.context} selectable />}
      <Text style={styles.questionText}>{named(question.question)}</Text>
      <GoesAhead client={client} thread={threadId} ask={ask.id} question={question.id} />
      {question.options.map((option, at) =>
        isOtherLabel(option.label) ? null : (
          <Choice
            key={option.label}
            label={option.label}
            description={option.description}
            recommended={question.recommended === at}
            multi={multi}
            picked={picked.includes(option.label)}
            onPress={() => {
              if (typed !== undefined) setWords(typed);
              change(withChoice({ ...now, picked }, option.label, multi));
            }}
          />
        ),
      )}
      {choices ? (
        <Choice
          label="Other…"
          description="Write your own answer"
          multi={multi}
          picked={typed !== undefined}
          onPress={() => {
            if (typed === undefined) setWriting(true);
            // The one answer to give stays on when it is pressed again, as the others do.
            else if (!multi) return;
            else setWords(typed);
            change(withOther(now, typed === undefined ? words : undefined, multi));
          }}
        />
      ) : null}
      {choices && typed === undefined ? null : (
        <TextInput
          style={styles.input}
          value={typed ?? ""}
          onChangeText={(text) => change(withOther(now, text, multi))}
          placeholder={choices ? "Write your own answer" : "Your answer"}
          placeholderTextColor={colors.muted}
          multiline
          autoFocus={writing}
          accessibilityLabel={choices ? "Your own answer" : "Your answer"}
        />
      )}
      {problem === null ? null : <Text style={styles.problem}>{problem}</Text>}
      <View style={styles.buttons}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Skip"
          disabled={sending}
          onPress={() => void send({ picked: [], skipped: true })}
          style={({ pressed }) => [styles.button, (pressed || sending) && styles.dim]}
        >
          <Text style={styles.quietLabel}>Skip</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Answer"
          disabled={sending || undecided}
          onPress={() =>
            void send({
              picked: [...picked],
              ...(written === "" ? {} : { typed: written }),
              ...(note === "" ? {} : { note }),
              skipped: false,
            })
          }
          style={({ pressed }) => [
            styles.button,
            styles.primary,
            (pressed || sending || undecided) && styles.dim,
          ]}
        >
          <Text style={styles.primaryLabel}>Answer</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  head: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 6, gap: 3 },
  title: { color: colors.text, fontSize: 20, fontWeight: "700" },
  meta: { color: colors.muted, fontSize: 13 },
  entry: { paddingHorizontal: 16, paddingVertical: 8, gap: 4 },
  by: { color: colors.muted, fontSize: 12 },
  line: { color: colors.muted, fontSize: 13, paddingHorizontal: 16, paddingVertical: 5 },
  mineWrap: { alignItems: "flex-end", paddingHorizontal: 16, paddingVertical: 6 },
  mine: {
    maxWidth: "86%",
    backgroundColor: colors.surface,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 9,
    gap: 4,
  },
  question: {
    gap: 6,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    marginTop: 4,
  },
  questionText: { color: colors.text, fontSize: 16, fontWeight: "600" },
  questionHead: { flexDirection: "row", alignItems: "center", gap: 10 },
  header: { flexShrink: 1 },
  away: {
    flexDirection: "row",
    alignSelf: "center",
    alignItems: "center",
    gap: 6,
    height: AWAY_HEIGHT,
    marginBottom: AWAY_ROOM - AWAY_HEIGHT,
    paddingHorizontal: 14,
    borderRadius: AWAY_HEIGHT / 2,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  awayText: { color: colors.warning, fontSize: 14, fontWeight: "600" },
  answered: { color: colors.accent, fontSize: 15 },
  input: {
    color: colors.text,
    backgroundColor: colors.background,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 16,
    maxHeight: 140,
  },
  buttons: { flexDirection: "row", justifyContent: "flex-end", gap: 10 },
  button: {
    minHeight: 40,
    minWidth: 80,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  primary: { backgroundColor: colors.accent },
  dim: { opacity: 0.5 },
  primaryLabel: { color: colors.onAccent, fontSize: 16, fontWeight: "600" },
  quietLabel: { color: colors.accent, fontSize: 16 },
  problem: { color: colors.danger, fontSize: 13 },
  linkLine: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    paddingHorizontal: 16,
    paddingVertical: 5,
  },
  lineText: { color: colors.muted, fontSize: 13 },
  link: { flexDirection: "row", alignItems: "center", flexShrink: 1 },
  leads: { color: colors.accent },
  fold: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    minHeight: 44,
    paddingHorizontal: 16,
  },
  sendNow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    flexWrap: "wrap",
    gap: 10,
  },
});
