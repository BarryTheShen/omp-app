/**
 * One chat: its transcript in a native list that opens at its end, keeps the reader's place when older messages load
 * above, and follows new output only while the reader is at the end (FlashList's `maintainVisibleContentPosition`).
 * No title bar, as in the ChatGPT, Claude and Notion apps: ☰ (the chats), the chat's name (its menu) and ✎ (new chat)
 * float over the transcript, and the message box floats over its end; the transcript scrolls under both.
 */
import type { AppClient } from "@omp-app/client";
import {
  AppPort,
  type FolderPath,
  splitAppNotice,
  splitHostContext,
  type ThreadId,
  type WorkspaceRelativePath,
  type WorkThreadSummary,
} from "@omp-app/contracts";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Keyboard,
  Modal,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  buildRows,
  groupToolRuns,
  type TranscriptRow,
  toolResults,
  workingInGroup,
} from "../../ui/src/chat/rows";
import {
  litOf,
  newIn,
  preloadOpenThreads,
  useWorkThreadList,
  waitsOnYou,
} from "../../ui/src/panels/workbench/threads";
import { contentText } from "../../ui/src/vendor/collab-web/lib/notices";
import { stepDone } from "./appTimes";
import { ChatPills } from "./ChatPills";
import { Composer, type Refill } from "./Composer";
import { type ChatTarget, FILL_WINDOW_BYTES, NativeChat, SLOW_FILL_WINDOW_BYTES } from "./chat";
import { chatActions } from "./chatActions";
import { chatCache } from "./chatCache";
import { ChatThumb, type ChatThumbHandle } from "./chatThumb";
import { Glass, Icon, RoundButton, TopFade } from "./chrome";
import { serverOrigin } from "./connection";
import { DetailsPanel } from "./DetailsPanel";
import { lastDetailsTab, rememberDetailsTab } from "./detailsTab";
import { type FailureActions, FailureContext } from "./FailureStrip";
import { setFocusedChat } from "./focusedChat";
import { useKeyboardRoom } from "./keyboard";
import { linkSpeed } from "./linkSpeed";
import { LinkPlace, ThreadLinks } from "./links";
import { useLookPrefs } from "./lookPrefs";
import { useMentions } from "./mention";
import { keepModelsOf } from "./modelCache";
import { PlanCard } from "./PlanCard";
import { PopMenu, type PopMenuItem } from "./PopMenu";
import type { DetailsTab } from "./panelTabs";
import { QuestionCard } from "./Questions";
import { RightPanel, useRightPanel } from "./RightPanel";
import {
  AgentsContext,
  EditContext,
  NoticeActionsContext,
  ReaderToggleContext,
  RowView,
  SelectTextContext,
  ShellStopContext,
  WholeEntryContext,
  WholeResultContext,
} from "./Rows";
import { PanelSwipeContext, TranscriptScroll } from "./sideSwipeScroll";
import { smoothScroll } from "./smoothness";
import { ToastLine } from "./ToastLine";
import { colors } from "./theme";
import { KnownThreadsContext, useThreadLinks } from "./threadIds";
import { entryAt, rowEntryIndices, rowEntryStarts, thumbPlace } from "./thumbPlace";
import { TourTarget, useTourAction } from "./tours/targets";
import type { ChatList } from "./useChatList";
import { useViewJumps } from "./viewJumps";

/** Within a tenth of the screen of the end (and never less than this many points), the end stays in view. */
const FOLLOW_WITHIN = 0.1;
const FOLLOW_AT_LEAST = 120;
/** A row counts as on screen when any of it is: the first row peeking under the top bar still means room above it. */
const FIRST_ROW_SEEN = { itemVisiblePercentThreshold: 1 } as const;
/** How long after rows land above the list is left to keep the reader's place before it is read (`landed`). */
const SETTLE_MS = 250;
/**
 * Each chat's reading place while the reader left it away from its end, as the web keeps it: the first row on screen
 * (its key) and how far down into it the screen's top was. Kept while the app runs; a chat left at its end has none.
 * A chat opens with only its newest window, so a place further up is reached by reading older windows, at most this
 * many; past that the chat opens at its end as before (live test, 2026-12-11: back at turn 40 after reading turn 20).
 */
const places = new Map<string, { readonly key: string; readonly into: number }>();
const PLACE_WINDOWS = 10;

/** The day a chat began, as the web's transcript says it above its first entry. */
const START_DATE = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  year: "numeric",
});
function beginningWords(firstAt: string | undefined): string {
  const began = firstAt === undefined ? null : new Date(firstAt);
  return began === null || Number.isNaN(began.getTime())
    ? "Beginning of the chat"
    : `Beginning of the chat · ${START_DATE.format(began)}`;
}

export function ChatScreen({
  client,
  target,
  title,
  status,
  onReconnect,
  onMenu,
  onNew,
  onThread,
  onOpenFile,
  onOpenThread,
  onOpenChat,
  chats,
  onRoles,
  draft,
  onDraft,
  onGone,
  onDetails,
}: {
  client: AppClient;
  target: ChatTarget;
  title: string;
  /** How the link to the server is, when it is not open ("Reconnecting…"): shown in place of the name. */
  status: string | null;
  /**
   * While the link is reconnecting: tries again at once (the web banner's Reconnect now). The name's chip then does
   * that instead of opening the chat's menu, and says so.
   */
  onReconnect: (() => void) | null;
  onMenu: () => void;
  onNew: () => void;
  /** The chat's id once the server gave it (a new chat gets one when it opens). */
  onThread: (threadId: ThreadId) => void;
  /** A link in the chat to one of its folder's files. */
  onOpenFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
  /** A Workbench thread (from the details' Workbench tab). */
  onOpenThread: (thread: WorkThreadSummary) => void;
  /** Another chat (from the details' Agent access tab). */
  onOpenChat: (threadId: ThreadId) => void;
  /** The chats of the list, for this chat's own actions in its title menu (`chatActions`). */
  chats: ChatList;
  /** omp's roles and models (Settings → Model, its roles page), from the model menu. */
  onRoles: () => void;
  /** What was typed in this chat before, and where what is typed now is kept. */
  draft: string;
  onDraft: (text: string) => void;
  /** The server lost this new, empty chat (it restarted): a new one takes its place, `unsent` in its box. */
  onGone: (unsent: string | null) => void;
  /**
   * Whether the details panel is open (or being swiped in): the chats drawer's swipe is off meanwhile, so a swipe right
   * on the dimmed strip beside the panel closes the panel instead of opening the chats (test iPhone, 2026-12-02).
   */
  onDetails: (open: boolean) => void;
}) {
  const chat = useMemo(
    () => new NativeChat(client, target, chatCache(serverOrigin())),
    [client, target],
  );
  // Settings signs in and runs MCP commands through the chat on screen.
  useEffect(() => {
    setFocusedChat(chat);
    return () => setFocusedChat(null, chat);
  }, [chat]);
  const insets = useSafeAreaInsets();
  // The screen's bottom follows the keyboard frame by frame (the box and the list with it), not on its own timing.
  const keyboardRoom = useKeyboardRoom(insets.bottom, 0);
  const [problem, setProblem] = useState<string | null>(null);
  // Each try at opening the chat: a failed open is tried again when the link is back, or with Retry.
  const [attempt, setAttempt] = useState(0);
  const reportThread = useRef(onThread);
  reportThread.current = onThread;
  const reportGone = useRef(onGone);
  reportGone.current = onGone;
  useEffect(() => {
    const stopGone = chat.onGone((unsent) => reportGone.current(unsent));
    const stopMoved = chat.onMoved((threadId) => reportThread.current(threadId));
    return () => {
      stopGone();
      stopMoved();
      void chat.dispose();
    };
  }, [chat]);
  // omp's roles and models as last read, shown at once; read again in the background once the chat is open.
  const models = useRef<ReturnType<typeof keepModelsOf> | null>(null);
  useEffect(() => {
    const kept = keepModelsOf(chat, serverOrigin());
    models.current = kept;
    return kept.stop;
  }, [chat]);
  useEffect(() => {
    // Each Retry (or the link coming back after a failed open) is a new `attempt`.
    void attempt;
    let current = true;
    setProblem(null);
    chat.open().then(
      () => {
        if (current && chat.threadId !== null) reportThread.current(chat.threadId);
        if (current) models.current?.warm();
      },
      (error: unknown) => {
        if (current) setProblem(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      current = false;
    };
  }, [chat, attempt]);
  const failed = problem !== null;
  useEffect(() => {
    if (!failed) return;
    return client.onConnectionState((event) => {
      if (event.state === "open") setAttempt((count) => count + 1);
    });
  }, [client, failed]);
  const retry = () => setAttempt((count) => count + 1);

  const snapshot = useSyncExternalStore(chat.store.subscribe, chat.store.getSnapshot);
  // Once the chat is live, its open threads are read and kept current, so any of them opens at once.
  const liveOwner = snapshot.phase === "live" ? chat.threadId : null;
  useEffect(() => {
    if (liveOwner === null) return;
    void preloadOpenThreads(client, liveOwner);
    return client.onOutage(() => void preloadOpenThreads(client, liveOwner));
  }, [client, liveOwner]);
  // Edit: the chat goes back to just before the message, and its text and pictures go into the box (`refill`).
  const [refill, setRefill] = useState<Refill | null>(null);
  const canEdit = !snapshot.working && snapshot.phase === "live";
  const edit = (entryId: string) => {
    chat.rewind(entryId).then(
      (back) => {
        if (back !== null)
          setRefill((was) => ({ text: back.text, images: back.images, n: (was?.n ?? 0) + 1 }));
      },
      (error: unknown) =>
        Alert.alert("Could not edit it", error instanceof Error ? error.message : String(error)),
    );
  };
  // Mention in chat (Files): `@path ` goes into the box after what is typed.
  const takeMention = useCallback(
    (text: string) =>
      setRefill((was) => ({ text, images: [], n: (was?.n ?? 0) + 1, append: true })),
    [],
  );
  useMentions(takeMention);
  // A failed request's strip: Retry (or Continue now), Don't continue, and Switch model (the ＋ sheet, `sheetAsked`).
  const [sheetAsked, setSheetAsked] = useState(0);
  const failureActions: FailureActions = {
    continuesAt: snapshot.continuesAt,
    retry: () => chat.retry(),
    dontContinue: () => chat.cancelContinue(),
    switchModel: () => setSheetAsked((asked) => asked + 1),
  };
  // A group keeps the key it was first drawn under while it grows (rows.ts `groupToolRuns`). With grouping off
  // (Settings → App → Look), each call is drawn in its reply, as the web's transcript does.
  const groupKeys = useRef(new Map<string, string>()).current;
  const { groupTools } = useLookPrefs();
  const rows = useMemo(() => {
    const plain = buildRows(snapshot);
    return groupTools ? workingInGroup(groupToolRuns(plain, groupKeys)) : plain;
  }, [snapshot, groupKeys, groupTools]);
  /** The rows as last drawn, for work that runs after a render (a place put back by timer). */
  const rowsNow = useRef(rows);
  rowsNow.current = rows;
  const results = useMemo(
    () => toolResults(snapshot.entries, snapshot.jobs),
    [snapshot.entries, snapshot.jobs],
  );
  // What was sent in this chat, oldest first (the ⚡ panel's Sent): your messages, without notices or panel context.
  const sent = useMemo(
    () =>
      snapshot.entries.flatMap((entry) => {
        if (entry.type !== "message" || entry.message.role !== "user") return [];
        const raw = contentText(entry.message.content);
        if (splitAppNotice(raw) !== null) return [];
        const words = splitHostContext(raw).text.trim();
        return words === "" ? [] : [words];
      }),
    [snapshot.entries],
  );

  const list = useRef<FlashListRef<TranscriptRow>>(null);
  // More than a screen above the end: the "jump to latest" button shows (as in the ChatGPT and Claude apps).
  const [away, setAway] = useState(false);
  /**
   * Whether the reader is at the end: then whatever the chat grows by (a reply streaming, one that ended while the app
   * was in the background, a window read again) keeps the end in view, once FlashList has laid it out. Only the reader's
   * own scrolling and "jump to latest" change it: never the content growing, nor a scroll the app made itself.
   */
  const following = useRef(true);
  /** The place this chat was left at (`places`), until it is put back or found out of reach. */
  const placeId = target.kind === "existing" ? target.threadId : null;
  const wantedPlace = useRef(placeId === null ? null : (places.get(placeId) ?? null));
  const placeWindows = useRef(0);
  /** When the list was last put back at a kept place (`put`), for the `prepend` trace: 0 before any. */
  const placedAt = useRef(0);
  /** Whether FlashList has laid the rows out once (`onLoad`): a place is put back only then. */
  const [laidOut, setLaidOut] = useState(false);
  /** From the reader's finger down until their scroll comes to rest (its momentum included). */
  const dragging = useRef(false);
  /** Where the list is, from its newest scroll event: whether it is pulled past its end (iOS's bounce). */
  const metrics = useRef({ offset: 0, content: 0, view: 0 });
  /**
   * The list for 800 ms after rows land above (a `prepend` line in the server's log): the owner saw the whole screen
   * jump up and snap back while windows read in one after another (2026-12-10). Each scroll event, content-size change
   * and end pin is a sample; `shift` is how far the text under the view moved (the offset's change less the content's
   * growth: 0 while the place is kept), `below` how far the view sat above the end.
   */
  const landing = useRef<{
    at: number;
    following: boolean;
    dragging: boolean;
    first: { offset: number; content: number };
    shift: number;
    below: number;
    belowMs: number;
    lastAt: number;
    pins: number;
    samples: number;
  } | null>(null);
  /**
   * A finger's scroll from touch-down to rest, while the chat may grow under it (a reply streaming): each turn of the
   * list back against the way it was going, the chat's growth, and each pin to the end in the second after it rests go
   * to the server's log (a `stream-drag` trace). The owner: "when im scrolling down while the new messages are coming
   * out, it jitters" (2026-12-20); no trace watched a scroll while rows grew.
   */
  const dragWatch = useRef<{
    at: number;
    start: number;
    last: number;
    way: number;
    turns: number;
    maxBack: number;
    grows: number;
    content: number;
  } | null>(null);
  const restWatch = useRef<{ at: number; pins: number; pinPx: number } | null>(null);
  // The top bar (the chat's name, its buttons) holds still while the chat loads; a move is reported (`view-jump`).
  const topJumps = useViewJumps(client, "chat-top");
  const watchDrag = () => {
    const { offset, content } = metrics.current;
    dragWatch.current = {
      at: performance.now(),
      start: offset,
      last: offset,
      way: 0,
      turns: 0,
      maxBack: 0,
      grows: 0,
      content,
    };
  };
  const sampleDrag = () => {
    const watch = dragWatch.current;
    if (watch === null) return;
    const step = metrics.current.offset - watch.last;
    watch.last = metrics.current.offset;
    if (Math.abs(step) < 1) return;
    const way = Math.sign(step);
    if (watch.way !== 0 && way !== watch.way) {
      watch.turns++;
      watch.maxBack = Math.max(watch.maxBack, Math.abs(step));
    }
    watch.way = way;
  };
  const reportDrag = () => {
    const watch = dragWatch.current;
    dragWatch.current = null;
    if (watch === null || (watch.grows === 0 && watch.turns < 2)) return;
    const { offset, content } = metrics.current;
    const rest = { at: performance.now(), pins: 0, pinPx: 0 };
    restWatch.current = rest;
    setTimeout(() => {
      if (restWatch.current === rest) restWatch.current = null;
      void client
        .port(AppPort)
        .reportClientTrace({
          marks: {
            ms: Math.round(rest.at - watch.at),
            moved: Math.round(Math.abs(offset - watch.start)),
            down: offset > watch.start ? 1 : 0,
            turns: watch.turns,
            max_back: Math.round(watch.maxBack),
            grows: watch.grows,
            grew: Math.max(0, Math.round(content - watch.content)),
            at_end: following.current ? 1 : 0,
            pins_after: rest.pins,
            pin_px: Math.round(rest.pinPx),
          },
          gaps: [],
          supported: ["stream-drag", "native", "react-native"],
        })
        .catch(() => undefined);
    }, 1_000);
  };
  const sampleLanding = useCallback((pin = false, sizeOnly = false) => {
    const watch = landing.current;
    if (watch === null) return;
    watch.samples++;
    if (pin) watch.pins++;
    // Only a scroll event's own offset and content size are one drawn state: a size change arrives before the scroll
    // event that moves the offset with it, so pairing it with the older offset counted jumps never drawn.
    if (sizeOnly) return;
    const now = performance.now();
    const { offset, content, view } = metrics.current;
    const shift = offset - watch.first.offset - (content - watch.first.content);
    const below = Math.max(0, content - offset - view);
    if (Math.abs(shift) > Math.abs(watch.shift)) watch.shift = shift;
    if (below > watch.below) watch.below = below;
    if (below > 20) watch.belowMs += now - watch.lastAt;
    watch.lastAt = now;
  }, []);
  const watchLanding = () => {
    if (landing.current !== null) return;
    const at = performance.now();
    landing.current = {
      at,
      following: following.current,
      dragging: dragging.current,
      first: { offset: metrics.current.offset, content: metrics.current.content },
      shift: 0,
      below: 0,
      belowMs: 0,
      lastAt: at,
      pins: 0,
      samples: 0,
    };
    setTimeout(() => {
      const watch = landing.current;
      landing.current = null;
      if (watch === null) return;
      void client
        .port(AppPort)
        .reportClientTrace({
          marks: {
            following: watch.following ? 1 : 0,
            dragging: watch.dragging ? 1 : 0,
            // Marks are never negative (the port refuses the report): sizes, with a mark for the direction.
            grew: Math.max(0, Math.round(metrics.current.content - watch.first.content)),
            shift: Math.round(Math.abs(watch.shift)),
            shift_up: watch.shift < 0 ? 1 : 0,
            below: Math.round(watch.below),
            below_ms: Math.round(watch.belowMs),
            pins: watch.pins,
            samples: watch.samples,
            // Whether a kept place was being looked for or put back as the rows landed (`wantedPlace`), and how many
            // windows were read to find it: the jumps with no finger came right after opening a chat, windows landing
            // one after another (the owner's phone, Dec 17–19).
            placing:
              wantedPlace.current !== null ||
              (placedAt.current > 0 && performance.now() - placedAt.current < 2_000)
                ? 1
                : 0,
            place_windows: placeWindows.current,
          },
          gaps: [],
          supported: ["prepend", "native", "react-native"],
        })
        .catch(() => undefined);
    }, 800);
  };
  /**
   * When rows were last read in above (the oldest entry shown changed). FlashList keeps the reader's place a frame or
   * more after they land: until then its first row on screen is the new first row at the top, so the list looked
   * scrolled to its start (first row 0 at offset 16 right after a window, row 459 at offset 116,016 250 ms later, test
   * iPhone 2026-12-09). Neither the next window's check nor the scroll thumb reads the list before it settles.
   */
  const landed = useRef<{ oldest: string | null; at: number }>({ oldest: null, at: 0 });
  const oldestShown = snapshot.entries[0]?.id ?? null;
  if (landed.current.oldest !== oldestShown) {
    // Rows read in above an earlier first row: watch the list as they land (`prepend` in the server's log).
    if (landed.current.oldest !== null && oldestShown !== null) watchLanding();
    landed.current = { oldest: oldestShown, at: Date.now() };
  }
  const settling = useCallback(() => Date.now() - landed.current.at < SETTLE_MS, []);
  /**
   * Earlier windows load by themselves while the chat's first row is near: on screen, or (once the reader has scrolled
   * away from the end) less than two screens above it (the reach `onStartReachedThreshold` gives a scroll), until rows
   * fill that far or none are left. FlashList calls `onStartReached` only for a scroll, so rows that never scroll (a
   * short chat, or a turn's tool calls folded into one card) would wait at an empty screen. Asked of the list each time
   * the rows on screen or their height change, when a load ends, and once more after the new rows are laid out.
   * Measured from the first row's place (its bottom: `getFirstItemOffset`, the header's included, plus its layout)
   * against the scroll position: FlashList's first visible index said 1 with the first row ending exactly at the
   * screen's top edge, and nothing loaded for 12 s, the screen empty above three rows (2026-12-03); its content height
   * is padded to the screen when it renders from the bottom. Each check after a load is logged (`fill` in the server's
   * log) with those numbers.
   *
   * While the reader sits at the end, only an unfilled screen loads more: each window that lands above the end shows the
   * text a window's height lower for a frame before the end is pinned again (FlashList keeps its place a frame late;
   * `prepend` traces: following 1, shift = grew ≈ 950 px), and the two-screen reach read 10 windows of a long chat of
   * tool runs one after another, the whole screen jumping and snapping back each time (the owner's phone, 2026-12-10).
   */
  const fillList = useCallback(
    (after: "rows" | "load") => {
      const shown = list.current;
      if (shown === null || settling()) return;
      const start = shown.computeVisibleIndices().startIndex;
      const room = shown.getFirstItemOffset();
      const first = shown.getLayout(0);
      const offset = shown.getAbsoluteLastScrollOffset();
      const atEnd = following.current && !dragging.current;
      const reach = atEnd ? 0 : 2 * shown.getWindowSize().height;
      const firstBottom = first === undefined ? null : room + first.y + first.height;
      const fill = start === 0 || (firstBottom !== null && firstBottom > offset - reach);
      if (after === "load")
        void client
          .port(AppPort)
          .reportClientTrace({
            marks: {
              start,
              room: Math.round(room),
              rows: rows.length,
              fill: fill ? 1 : 0,
              at_end: atEnd ? 1 : 0,
              offset: Math.max(0, Math.round(offset)),
              first_bottom: Math.max(0, Math.round(firstBottom ?? 0)),
            },
            gaps: [],
            supported: ["fill", "native", "react-native"],
          })
          .catch(() => undefined);
      if (fill) void chat.loadOlder(linkSpeed.pick(FILL_WINDOW_BYTES, SLOW_FILL_WINDOW_BYTES));
    },
    [chat, client, rows.length, settling],
  );
  useEffect(() => {
    if (snapshot.olderLoad !== "idle") return;
    const laidOut = setTimeout(() => fillList("load"), SETTLE_MS);
    return () => clearTimeout(laidOut);
  }, [snapshot.olderLoad, fillList]);
  /** A row the reader opened or closed holds the list where it is, until they are back at the end. */
  const readerToggled = useCallback(() => {
    following.current = false;
  }, []);
  const settledAt = (nativeEvent: {
    contentSize: { height: number };
    contentOffset: { y: number };
    layoutMeasurement: { height: number };
  }) => {
    const { contentSize, contentOffset, layoutMeasurement } = nativeEvent;
    dragging.current = false;
    following.current =
      contentSize.height - (contentOffset.y + layoutMeasurement.height) <
      Math.max(layoutMeasurement.height * FOLLOW_WITHIN, FOLLOW_AT_LEAST);
    reportDrag();
    keepPlace(contentOffset.y);
  };
  /** Where the reader rests, for coming back (`places`): the first row on screen and how far into it the top is. */
  const keepPlace = (offset: number) => {
    if (placeId === null) return;
    const shown = list.current;
    if (following.current) {
      places.delete(placeId);
      return;
    }
    if (shown === null) return;
    const start = shown.computeVisibleIndices().startIndex;
    const row = rows[start];
    const layout = shown.getLayout(start);
    if (row === undefined || layout === undefined) return;
    places.set(placeId, { key: row.key, into: offset - (shown.getFirstItemOffset() + layout.y) });
  };
  // Left at the end: no place to come back to.
  useEffect(
    () => () => {
      if (placeId !== null && following.current) places.delete(placeId);
    },
    [placeId],
  );
  /**
   * Back in a chat left away from its end: older windows are read until the row it was left at is in, then the list
   * goes to it (FlashList's estimate first, then the row's laid-out place) and stays there without following.
   */
  useEffect(() => {
    const wanted = wantedPlace.current;
    if (wanted === null || !laidOut || rows.length === 0) return;
    const index = rows.findIndex((row) => row.key === wanted.key);
    if (index < 0) {
      if (snapshot.olderLoad === "loading") return;
      if (
        snapshot.hasOlder &&
        snapshot.olderLoad === "idle" &&
        placeWindows.current < PLACE_WINDOWS
      ) {
        placeWindows.current++;
        void chat.loadOlder();
        return;
      }
      wantedPlace.current = null;
      return;
    }
    wantedPlace.current = null;
    following.current = false;
    // By key each time: a window read in above meanwhile (the list nears older rows) moves the row's index.
    const put = () => {
      const shown = list.current;
      const at = rowsNow.current.findIndex((row) => row.key === wanted.key);
      const layout = at < 0 ? undefined : shown?.getLayout(at);
      if (shown === null || shown === undefined || layout === undefined) return;
      placedAt.current = performance.now();
      (shown.getNativeScrollRef() as unknown as ScrollViewInstance | null)?.scrollTo({
        y: shown.getFirstItemOffset() + layout.y + wanted.into,
        animated: false,
      });
    };
    // Not cleared when the rows change (a streaming chat changes them within these): the list is put there regardless.
    list.current?.scrollToIndex({ index, animated: false });
    setTimeout(put, 60);
    setTimeout(put, 320);
  }, [rows, laidOut, snapshot.hasOlder, snapshot.olderLoad, chat]);
  // A message of the reader's own (the newest one changed): back to following the end.
  const newestOwn = useMemo(() => {
    for (let at = snapshot.entries.length - 1; at >= 0; at--) {
      const entry = snapshot.entries[at];
      if (entry?.type === "message" && entry.message.role === "user") return entry.id;
    }
    return null;
  }, [snapshot.entries]);
  useEffect(() => {
    if (newestOwn === null) return;
    following.current = true;
  }, [newestOwn]);
  /**
   * The end in view, while the reader follows it: the only thing that moves the list to its end (FlashList's own
   * autoscroll at the end is off: it jumped back mid-drag, so a pull up met resistance). Never while the list is pulled
   * past its end: a jump during iOS's bounce back cut it short, a jitter at the bottom (2026-12-02).
   *
   * Straight to the scroll view's end, not FlashList's `scrollToEnd`: with the last row not drawn yet (rows just read in
   * above, or a fast scroll down to the end) that one steps toward the row's estimated place and holds the list's own
   * place-keeping off for 200 ms, so the view sat 315 px above the end for 225 ms and then snapped down (`prepend` trace
   * on the owner's phone, 2026-12-10: following, at rest, 8 pins). The content's height already counts every row.
   */
  const pinEnd = useCallback(() => {
    if (!following.current || dragging.current) return;
    const { offset, content, view } = metrics.current;
    if (view > 0 && offset + view > content + 1) return;
    sampleLanding(true);
    // A pin right after a finger's scroll rests (`stream-drag`): how far it moved the list.
    const rest = restWatch.current;
    if (rest !== null && performance.now() - rest.at < 1_000) {
      rest.pins++;
      rest.pinPx = Math.max(rest.pinPx, content - offset - view);
    }
    // FlashList types the ref as ScrollView's component; it holds the instance.
    (list.current?.getNativeScrollRef() as unknown as ScrollViewInstance | null)?.scrollToEnd({
      animated: false,
    });
  }, [sampleLanding]);
  // Back from the background, the reply that ran meanwhile arrives at once: the end again, once it is drawn.
  useEffect(() => {
    const watch = AppState.addEventListener("change", (state) => {
      if (state === "active") setTimeout(pinEnd, 300);
    });
    // The keyboard put away (a drag down) gives the list room the rows were not drawn in: the end again draws them.
    const hidden = Keyboard.addListener("keyboardDidHide", () => setTimeout(pinEnd, 50));
    return () => {
      watch.remove();
      hidden.remove();
    };
  }, [pinEnd]);
  /**
   * The list laid out narrower or wider than the window, or its rows wider than the list: a scroll bar showed in the
   * middle of the screen over rows of full width, under an empty top, until the next layout (2026-12-02). Each such
   * layout goes to the server's log (a `list-width` trace, at most one in 30 s) with the widths and the app's state,
   * to find what lays it out so.
   */
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const widths = useRef({ list: 0, content: 0, toldAt: 0 });
  const checkWidths = (where: "layout" | "content") => {
    const { list: listW, content: contentW, toldAt } = widths.current;
    const off =
      listW > 0 &&
      (Math.abs(listW - windowWidth) > 2 || (contentW > 0 && Math.abs(contentW - listW) > 2));
    if (!off || Date.now() - toldAt < 30_000) return;
    widths.current.toldAt = Date.now();
    void client
      .port(AppPort)
      .reportClientTrace({
        marks: {
          list_w: Math.round(listW),
          content_w: Math.round(contentW),
          window_w: Math.round(windowWidth),
          rows: snapshot.entries.length,
        },
        gaps: [],
        supported: ["list-width", "native", `at-${where}`, `app-${AppState.currentState}`],
      })
      .catch(() => undefined);
  };
  const [selecting, setSelecting] = useState<string | null>(null);
  // The chat's details (ⓘ) in a sheet, on a tab; null while closed.
  const [details, setDetails] = useState<DetailsTab | null>(null);
  // A subagent a tool step's row asked to show: the details panel opens on Agents with it.
  const [agentAsk, setAgentAsk] = useState<{ readonly id: string; readonly at: number } | null>(
    null,
  );
  useEffect(() => {
    onDetails(details !== null);
    // The panel's tab bar is at its foot, where the keyboard of the box under it would sit: it goes down as the panel
    // opens, as iOS apps put it away for a side panel.
    if (details !== null) Keyboard.dismiss();
  }, [details, onDetails]);
  useEffect(() => () => onDetails(false), [onDetails]);
  // The details open on Progress while omp keeps a todo list or the chat has no agents, else on Agents. (No pill under
  // the top bar says how far: that room is the transcript's, asked for on 2026-12-02.)
  const tasks = snapshot.todos.flatMap((phase) => phase.tasks);
  // The details slide in from the right: a swipe left on the transcript, the ⓘ button, the menu.
  const firstTab: DetailsTab =
    lastDetailsTab() ?? (tasks.length > 0 || snapshot.agents.length === 0 ? "progress" : "agents");
  // The panel opens on the tab it was left on, in any chat and after a relaunch.
  useEffect(() => {
    if (details !== null) rememberDetailsTab(details);
  }, [details]);
  const panel = useRightPanel(
    () => setDetails((now) => now ?? firstTab),
    () => setDetails(null),
  );
  // The Workbench tour opens the panel on Workbench first.
  useTourAction("open-workbench", () => setDetails("workbench"));
  // The floating box's height: the transcript ends that far above the screen's bottom, so its last line clears it.
  const [boxHeight, setBoxHeight] = useState(96);
  // The box grew or shrank (its text, or a row above it came or went): the end again, so its last row is not under it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new height of the box is the cue
  useEffect(() => {
    const timer = setTimeout(pinEnd, 50);
    return () => clearTimeout(timer);
  }, [boxHeight, pinEnd]);
  const topHeight = insets.top + 58;
  // The chat's own scroll thumb (`chatThumb.tsx`): iOS's bar is off on the transcript, as its place jumped with each
  // row measured and each older window read in.
  const thumb = useRef<ChatThumbHandle>(null);
  const thumbOffset = useRef(0);
  const rowEntries = useMemo(
    () =>
      rowEntryIndices(
        rows,
        snapshot.entries.map((entry) => entry.id),
      ),
    [rows, snapshot.entries],
  );
  const rowStarts = useMemo(
    () => rowEntryStarts(rowEntries, snapshot.entries.length),
    [rowEntries, snapshot.entries.length],
  );
  const placeThumb = (nativeEvent: {
    contentOffset: { y: number };
    contentSize: { height: number };
    layoutMeasurement: { height: number };
  }) => {
    const shown = list.current;
    // The entries above the first one drawn: the server's count, only while it was counted for that entry (it comes a
    // moment after the chat opens, and with each older window before the rows drawn from it).
    const count = chat.olderCount;
    const older = !snapshot.hasOlder
      ? 0
      : count !== null && count.above === snapshot.entries[0]?.id
        ? count.entries
        : null;
    if (shown === null || thumb.current === null || older === null || settling()) return;
    const offset = nativeEvent.contentOffset.y;
    const view = nativeEvent.layoutMeasurement.height;
    const { startIndex, endIndex } = shown.computeVisibleIndices();
    const header = shown.getFirstItemOffset();
    const first = shown.getLayout(startIndex);
    const last = shown.getLayout(endIndex);
    const top = header + (first?.y ?? 0);
    const firstEntry = rowEntries[startIndex] ?? 0;
    // How far down its row each edge of the screen is (0 to 1), so the thumb moves with the text inside a tall row.
    const through = (layout: typeof first, from: number, at: number) =>
      layout === undefined || layout.height <= 0 ? 0 : (at - from) / layout.height;
    thumb.current.place(
      thumbPlace({
        top: entryAt(rowStarts, startIndex, through(first, top, offset)),
        bottom: entryAt(rowStarts, endIndex, through(last, header + (last?.y ?? 0), offset + view)),
        entries: snapshot.entries.length,
        olderEntries: older,
        atEnd: nativeEvent.contentSize.height - (offset + view) < 2,
        // The first row on screen too: right after a window is read in above, one scroll event still says 0 before the
        // list keeps its place.
        atTop: offset <= 0 && startIndex === 0 && !snapshot.hasOlder,
      }),
      offset - thumbOffset.current,
      view,
      {
        start: startIndex,
        end: endIndex,
        rows: rows.length,
        first_entry: firstEntry,
        entries: snapshot.entries.length,
        older,
        offset,
        content: nativeEvent.contentSize.height,
        header: shown.getFirstItemOffset(),
        row_y: first?.y ?? -1,
      },
    );
    thumbOffset.current = offset;
  };

  // The chat-name menu (`PopMenu`, under the title): this chat's own actions, as the web's chat menu and the list's
  // touch-and-hold; headed by its folder. A new chat has none until omp knows it; its name then opens the details.
  const [menuOpen, setMenuOpen] = useState(false);
  const row =
    chat.threadId === null
      ? undefined
      : [...chats.rows, ...chats.elsewhere].find((each) => each.id === chat.threadId);
  const runAction = (what: string, action: () => Promise<void>) => {
    action().then(
      () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
      (error: unknown) => Alert.alert(what, error instanceof Error ? error.message : String(error)),
    );
  };
  const menuItems: PopMenuItem[] =
    row === undefined
      ? []
      : chatActions(row, chats, runAction, onNew).map((action) => ({
          icon: action.icon,
          label: action.label,
          onPress: action.act,
          ...(action.destructive === true ? { destructive: true } : {}),
        }));
  const menuTitle =
    target.folder === null
      ? "This chat"
      : (target.folder.split("/").filter(Boolean).pop() ?? target.folder);
  const agentIds = useMemo(() => snapshot.agents.map((agent) => agent.id), [snapshot.agents]);
  // This chat's Workbench threads that wait on you (amber, counted) or have news (an accent dot), on the Details button,
  // as the web's Workbench button shows them.
  const { list: workList } = useWorkThreadList(client);
  const here = chat.threadId;
  const workWaiting = (workList?.threads ?? []).filter(
    (thread) => here !== null && thread.owner === here && waitsOnYou(thread),
  ).length;
  const workLit = litOf(workWaiting > 0, newIn(here, workList?.threads ?? null) > 0);
  // A thread's id in a reply opens that thread (`linkThreadIds`, `ThreadLinks`).
  const { known: knownThreads, open: openLinkedThread } = useThreadLinks(
    client,
    workList,
    onOpenThread,
  );
  const detailsBadge =
    workLit === "waits"
      ? ({ kind: "waits", count: workWaiting } as const)
      : workLit === "news"
        ? ({ kind: "news" } as const)
        : null;
  const agentLinks = useMemo(
    () => ({
      ids: agentIds,
      open: (id: string) => {
        setDetails("agents");
        setAgentAsk({ id, at: Date.now() });
      },
    }),
    [agentIds],
  );
  const noticeActions = useMemo(
    () => ({
      dismiss: (id: number) => chat.store.dismissNotice(id),
      shareUsed: (shareId: string) => chat.shareLinkUsed(shareId),
    }),
    [chat],
  );
  const wholeResult = useCallback((toolCallId: string) => chat.wholeResult(toolCallId), [chat]);
  const wholeEntry = useCallback((entryId: string) => chat.wholeEntry(entryId), [chat]);
  const stopShell = (): void => {
    chat.stopShell().catch(() => undefined);
  };

  return (
    <SelectTextContext.Provider value={setSelecting}>
      <LinkPlace folder={target.folder} onOpenFile={onOpenFile}>
        <ThreadLinks onOpenThread={openLinkedThread}>
          <KnownThreadsContext.Provider value={knownThreads}>
            <EditContext.Provider value={canEdit ? edit : null}>
              <FailureContext.Provider value={failureActions}>
                <ShellStopContext.Provider value={stopShell}>
                  <NoticeActionsContext.Provider value={noticeActions}>
                    <AgentsContext.Provider value={agentLinks}>
                      <WholeResultContext.Provider value={wholeResult}>
                        <WholeEntryContext.Provider value={wholeEntry}>
                          <ReaderToggleContext.Provider value={readerToggled}>
                            {/* The list and the box move up with the keyboard; the box stays right above it. */}
                            <Animated.View style={[styles.screen, keyboardRoom.screenStyle]}>
                              <View style={styles.listArea}>
                                <PanelSwipeContext.Provider value={panel.openSwipe}>
                                  <GestureDetector gesture={panel.openSwipe}>
                                    <View style={styles.swipeArea}>
                                      {problem !== null && rows.length === 0 ? (
                                        <View style={[styles.center, { paddingTop: topHeight }]}>
                                          <Text style={styles.problem}>{problem}</Text>
                                          <Pressable
                                            accessibilityRole="button"
                                            onPress={retry}
                                            hitSlop={10}
                                          >
                                            <Text style={styles.retry}>Retry</Text>
                                          </Pressable>
                                        </View>
                                      ) : snapshot.phase === "connecting" &&
                                        rows.length === 0 &&
                                        target.kind === "existing" ? (
                                        <View style={[styles.center, { paddingTop: topHeight }]}>
                                          <ActivityIndicator color={colors.muted} />
                                        </View>
                                      ) : rows.length === 0 && target.kind === "new" ? (
                                        <View style={[styles.center, { paddingTop: topHeight }]}>
                                          <Text style={styles.hello}>What should omp do?</Text>
                                        </View>
                                      ) : (
                                        <FlashList<TranscriptRow>
                                          // Every scroll view of the app sets this: with it on, iOS adds the safe area to
                                          // the scroll bar's place, and a list laid out while the screen is slid over by the
                                          // chats drawer (84%) took the off-screen part as a right inset, so its bar stayed
                                          // 58 pt from the left edge (stray-bar traces, 2026-12-03; react-navigation#8452).
                                          automaticallyAdjustsScrollIndicatorInsets={false}
                                          showsVerticalScrollIndicator={false}
                                          ref={list}
                                          // The side swipes run alongside its scroll and stop it when they take over.
                                          renderScrollComponent={TranscriptScroll}
                                          data={rows}
                                          keyExtractor={(row) => row.key}
                                          getItemType={(row) => row.kind}
                                          renderItem={({ item }) => (
                                            <RowView row={item} results={results} />
                                          )}
                                          initialScrollIndex={
                                            rows.length > 0 ? rows.length - 1 : undefined
                                          }
                                          maintainVisibleContentPosition={{
                                            startRenderingFromBottom: true,
                                          }}
                                          // Not while rows just read in settle (`landed`): the list still reads as at its start
                                          // then, and windows were read five in a row; the check after each load asks again.
                                          onStartReached={() => {
                                            if (!settling()) void chat.loadOlder();
                                          }}
                                          // Older messages load while the reader is still two screens below the top, so they are in
                                          // before the reader gets there; at FlashList's 0.2 of a screen the reader waited at the
                                          // spinner for every window (2026-12-02).
                                          onStartReachedThreshold={2}
                                          // Earlier windows load while the first row is on screen (`fillList`); a list laid out
                                          // at another width than the window's is logged (`checkWidths`).
                                          viewabilityConfig={FIRST_ROW_SEEN}
                                          onViewableItemsChanged={() => fillList("rows")}
                                          onLayout={({ nativeEvent }) => {
                                            widths.current.list = nativeEvent.layout.width;
                                            checkWidths("layout");
                                          }}
                                          // The rows' height changed (a row measured, a window read): the first row may be on
                                          // screen now with nothing above it.
                                          onContentSizeChange={(width) => {
                                            widths.current.content = width;
                                            checkWidths("content");
                                            sampleLanding(false, true);
                                            if (dragWatch.current !== null)
                                              dragWatch.current.grows++;
                                            fillList("rows");
                                          }}
                                          onScroll={({ nativeEvent }) => {
                                            smoothScroll();
                                            placeThumb(nativeEvent);
                                            metrics.current = {
                                              offset: nativeEvent.contentOffset.y,
                                              content: nativeEvent.contentSize.height,
                                              view: nativeEvent.layoutMeasurement.height,
                                            };
                                            sampleLanding();
                                            sampleDrag();
                                            const below =
                                              nativeEvent.contentSize.height -
                                              (nativeEvent.contentOffset.y +
                                                nativeEvent.layoutMeasurement.height);
                                            setAway(below > nativeEvent.layoutMeasurement.height);
                                          }}
                                          // Every frame: the bounce at the end is seen while it runs (`pinEnd`).
                                          scrollEventThrottle={16}
                                          onScrollBeginDrag={() => {
                                            dragging.current = true;
                                            watchDrag();
                                          }}
                                          // A drag let go without a flick rests here; a flick rests at its momentum's end.
                                          onScrollEndDrag={({ nativeEvent }) => {
                                            if (Math.abs(nativeEvent.velocity?.y ?? 0) < 0.01)
                                              settledAt(nativeEvent);
                                          }}
                                          onMomentumScrollEnd={({ nativeEvent }) => {
                                            if (dragging.current) settledAt(nativeEvent);
                                          }}
                                          // After every layout FlashList commits (a row measured, the window read again): the end.
                                          onCommitLayoutEffect={() => {
                                            chat.noteDrawn(rows.length);
                                            pinEnd();
                                          }}
                                          onLoad={() => {
                                            chat.noteDrawn(rows.length);
                                            stepDone("rows");
                                            pinEnd();
                                            setLaidOut(true);
                                          }}
                                          ListHeaderComponent={
                                            // While older messages are left, a screen of room above the first one read: a
                                            // finger dragging at the very top kept FlashList from holding the reader's place
                                            // as a window landed, and the text moved to the new rows (test iPhone, 2026-12-09).
                                            <View
                                              style={{
                                                paddingTop:
                                                  topHeight +
                                                  (snapshot.hasOlder ? windowHeight : 0),
                                              }}
                                            >
                                              {snapshot.olderLoad === "loading" ? (
                                                <ActivityIndicator
                                                  style={styles.older}
                                                  color={colors.muted}
                                                />
                                              ) : snapshot.olderLoad === "failed" ? (
                                                <Pressable
                                                  accessibilityRole="button"
                                                  onPress={() => void chat.loadOlder()}
                                                  style={styles.older}
                                                >
                                                  <Text style={styles.problem}>
                                                    Older messages did not load. Tap to try again.
                                                  </Text>
                                                </Pressable>
                                              ) : !snapshot.hasOlder &&
                                                snapshot.entries.length > 0 ? (
                                                // The chat's first entry is shown: its beginning and the day, as the web's.
                                                <Text style={styles.beginning}>
                                                  {beginningWords(snapshot.entries[0]?.timestamp)}
                                                </Text>
                                              ) : null}
                                            </View>
                                          }
                                          ListFooterComponent={
                                            <View style={{ height: boxHeight + 12 }} />
                                          }
                                          keyboardDismissMode="interactive"
                                          keyboardShouldPersistTaps="handled"
                                        />
                                      )}
                                    </View>
                                  </GestureDetector>
                                </PanelSwipeContext.Provider>
                                <ChatThumb
                                  ref={thumb}
                                  top={topHeight}
                                  bottom={boxHeight + 10}
                                  client={client}
                                />
                                {away ? (
                                  <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel="Jump to latest"
                                    onPress={() => {
                                      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                                      following.current = true;
                                      list.current?.scrollToEnd({ animated: true });
                                    }}
                                    style={[styles.jump, { bottom: boxHeight + 10 }]}
                                  >
                                    <Glass style={styles.jumpGlass}>
                                      <Icon name="arrow.down" size={16} />
                                    </Glass>
                                  </Pressable>
                                ) : null}
                                {/* After the list: a BlurView drawn before the content it covers does not blur it (expo-blur). The
              frosted fade under the status bar and the top buttons keeps the clock readable over the transcript. */}
                                <TopFade height={insets.top + 56} />
                                <Animated.View
                                  ref={topJumps.ref}
                                  onLayout={topJumps.onLayout}
                                  style={[styles.top, { paddingTop: insets.top + 6 }]}
                                  pointerEvents="box-none"
                                >
                                  <TourTarget name="chats">
                                    <RoundButton
                                      icon="line.3.horizontal"
                                      label="Chats"
                                      onPress={onMenu}
                                    />
                                  </TourTarget>
                                  <TourTarget name="chat-menu" style={styles.chipPress}>
                                    <Pressable
                                      accessibilityRole="button"
                                      accessibilityLabel={
                                        onReconnect !== null
                                          ? `${status ?? title}, tap to reconnect now`
                                          : `${status ?? title}, chat menu`
                                      }
                                      onPress={
                                        onReconnect ??
                                        (() =>
                                          row === undefined
                                            ? setDetails(firstTab)
                                            : setMenuOpen(true))
                                      }
                                      style={({ pressed }) => [
                                        styles.chipPress,
                                        pressed && styles.pressed,
                                      ]}
                                    >
                                      <Glass style={styles.chip}>
                                        <Text
                                          numberOfLines={1}
                                          style={[
                                            styles.chipText,
                                            status !== null && styles.chipStatus,
                                          ]}
                                        >
                                          {onReconnect !== null
                                            ? `${status ?? ""} Tap to retry`
                                            : (status ?? title)}
                                        </Text>
                                        {onReconnect !== null ? (
                                          <Icon
                                            name="arrow.clockwise"
                                            size={10}
                                            color={colors.muted}
                                          />
                                        ) : (
                                          <Icon
                                            name="chevron.down"
                                            size={10}
                                            color={colors.muted}
                                          />
                                        )}
                                      </Glass>
                                    </Pressable>
                                  </TourTarget>
                                  <View style={styles.topRight}>
                                    <TourTarget name="details">
                                      <RoundButton
                                        icon="sidebar.right"
                                        label="Details"
                                        onPress={() => setDetails(firstTab)}
                                        badge={detailsBadge}
                                      />
                                    </TourTarget>
                                    <TourTarget name="new-chat">
                                      <RoundButton
                                        icon="square.and.pencil"
                                        label="New chat"
                                        onPress={onNew}
                                      />
                                    </TourTarget>
                                  </View>
                                </Animated.View>
                                <View
                                  style={styles.bottom}
                                  pointerEvents="box-none"
                                  onLayout={(event) =>
                                    setBoxHeight(event.nativeEvent.layout.height)
                                  }
                                >
                                  {snapshot.toast === null ? null : (
                                    <ToastLine
                                      toast={snapshot.toast}
                                      onDone={(id) => chat.store.dismissToast(id)}
                                    />
                                  )}
                                  {snapshot.proposal !== null ? (
                                    <PlanCard
                                      key={snapshot.proposal.planFilePath}
                                      chat={chat}
                                      proposal={snapshot.proposal}
                                    />
                                  ) : snapshot.requests[0] === undefined ? null : (
                                    <QuestionCard
                                      key={snapshot.requests[0].id}
                                      onAnswer={(id, answer) => chat.answer(id, answer)}
                                      request={snapshot.requests[0]}
                                    />
                                  )}
                                  {problem !== null && rows.length > 0 ? (
                                    <Pressable
                                      accessibilityRole="button"
                                      onPress={retry}
                                      style={styles.banner}
                                    >
                                      <Text style={styles.bannerText} numberOfLines={2}>
                                        {problem} Tap to retry.
                                      </Text>
                                    </Pressable>
                                  ) : null}
                                  <TourTarget name="message-box">
                                    <Composer
                                      client={client}
                                      chat={chat}
                                      working={snapshot.working}
                                      queue={snapshot.queue}
                                      draft={draft}
                                      onDraft={onDraft}
                                      model={snapshot.model}
                                      thinking={snapshot.thinkingLevel}
                                      planMode={snapshot.planMode}
                                      refill={refill}
                                      sheetAsked={sheetAsked}
                                      pausedAt={snapshot.pausedAt}
                                      held={snapshot.held}
                                      sent={sent}
                                      onBtw={() => setDetails("questions")}
                                      onRoles={onRoles}
                                      pills={
                                        <ChatPills
                                          phases={snapshot.todos}
                                          agents={snapshot.agents}
                                          onTodos={() => setDetails("progress")}
                                          onAgents={() => setDetails("agents")}
                                        />
                                      }
                                    />
                                  </TourTarget>
                                </View>
                              </View>
                            </Animated.View>
                          </ReaderToggleContext.Provider>
                        </WholeEntryContext.Provider>
                      </WholeResultContext.Provider>
                    </AgentsContext.Provider>
                  </NoticeActionsContext.Provider>
                </ShellStopContext.Provider>
              </FailureContext.Provider>
            </EditContext.Provider>
            <RightPanel
              state={panel}
              open={details !== null}
              onClose={() => setDetails(null)}
              closeLabel="Back to the chat"
            >
              <DetailsPanel
                client={client}
                chat={chat}
                folder={target.folder}
                tab={details ?? firstTab}
                onTab={setDetails}
                onClose={() => setDetails(null)}
                onOpenThread={onOpenThread}
                onOpenFile={onOpenFile}
                onOpenChat={onOpenChat}
                agentAsk={agentAsk}
              />
            </RightPanel>
            <PopMenu
              open={menuOpen}
              top={insets.top + 54}
              title={menuTitle}
              items={menuItems}
              onClose={() => setMenuOpen(false)}
            />
            {/* Select Text: the message in a sheet of its own, its text selectable by the system. */}
            <Modal
              visible={selecting !== null}
              animationType="slide"
              presentationStyle="pageSheet"
              onRequestClose={() => setSelecting(null)}
            >
              <View style={styles.sheet}>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setSelecting(null)}
                  style={styles.sheetDone}
                >
                  <Text style={styles.sheetDoneLabel}>Done</Text>
                </Pressable>
                <ScrollView
                  automaticallyAdjustsScrollIndicatorInsets={false}
                  contentContainerStyle={styles.sheetBody}
                >
                  <Text selectable style={styles.sheetText}>
                    {selecting ?? ""}
                  </Text>
                </ScrollView>
              </View>
            </Modal>
          </KnownThreadsContext.Provider>
        </ThreadLinks>
      </LinkPlace>
    </SelectTextContext.Provider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  listArea: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  problem: { color: colors.danger, fontSize: 15, textAlign: "center" },
  hello: { color: colors.text, fontSize: 22, fontWeight: "600" },
  older: { paddingVertical: 12 },
  beginning: { color: colors.muted, fontSize: 12, textAlign: "center", paddingVertical: 12 },
  retry: { color: colors.accent, fontSize: 16, fontWeight: "600", paddingTop: 12 },
  banner: {
    marginHorizontal: 10,
    marginBottom: 2,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: colors.surface,
  },
  bannerText: { color: colors.danger, fontSize: 13 },
  top: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    gap: 12,
  },
  chipPress: { flexShrink: 1 },
  topRight: { flexDirection: "row", gap: 8 },
  swipeArea: { flex: 1 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 36,
    borderRadius: 18,
    paddingHorizontal: 14,
  },
  chipText: { color: colors.text, fontSize: 15, fontWeight: "600", flexShrink: 1 },
  chipStatus: { color: colors.muted, fontWeight: "400" },
  pressed: { opacity: 0.6 },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0 },
  jump: { position: "absolute", alignSelf: "center" },
  jumpGlass: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  sheet: { flex: 1, backgroundColor: colors.background },
  sheetDone: { alignSelf: "flex-end", padding: 16 },
  sheetDoneLabel: { color: colors.accent, fontSize: 17, fontWeight: "600" },
  sheetBody: { paddingHorizontal: 20, paddingBottom: 40 },
  sheetText: { color: colors.text, fontSize: 17, lineHeight: 25 },
});
