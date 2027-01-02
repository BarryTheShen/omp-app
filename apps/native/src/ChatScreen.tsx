/**
 * One chat: its transcript in a native list that opens at its end, keeps the reader's place when older messages load
 * above, and follows new output only while the reader is at the end (FlashList's `maintainVisibleContentPosition`).
 * No title bar, as in the ChatGPT, Claude and Notion apps: ☰ (the chats), the chat's name (its menu) and ✎ (new chat)
 * float over the transcript, and the message box floats over its end; the transcript scrolls under both. In a wide window
 * (`layout.ts`) the chat is a column of its own width: the chat list and its details are columns beside it, and with
 * another chat beside it, it has a header with its name and a cross.
 */

import { type AppClient, timed } from "@omp-app/client";
import {
  type FolderPath,
  splitAppNotice,
  type ThreadId,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import * as Haptics from "expo-haptics";
import {
  type ComponentRef,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Keyboard,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { wordsOf } from "../../ui/src/chat/mentionLabels";
import { newChatsOn, OMP_ID, useNewChatsOn } from "../../ui/src/chat/newChatsOn";
import { chatIsGone } from "../../ui/src/chat/openFailure";
import { replyOf, type TranscriptRow, toolResults } from "../../ui/src/chat/rows";
import type { ChatSnapshot } from "../../ui/src/chat/store";
import { TranscriptRows } from "../../ui/src/chat/transcriptRows";
import { chatFolder } from "../../ui/src/panels/workbench/messages";
import { useToAnswer } from "../../ui/src/panels/workbench/questionTypes";
import {
  litOf,
  loadKeptThreads,
  newIn,
  preloadOpenThreads,
  waitsIn,
} from "../../ui/src/panels/workbench/threads";
import { useDrawn } from "../../ui/src/perf/drawn";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { keepSameList } from "../../ui/src/same";
import { hasPersistentChats } from "../../ui/src/standing/persistentChats";
import { contentText } from "../../ui/src/vendor/collab-web/lib/notices";
import { WholeEntryContext, WholeStepContext } from "../../ui/src/vendor/collab-web/lib/whole";
import { hasWakeUps } from "../../ui/src/wakeUps/useWakeUps";
import { stepDone } from "./appTimes";
import { boxAttachments, NEW_CHAT_BOX } from "./boxAttachments";
import { backToBox } from "./boxBack";
import { sendEach } from "./boxFiles";
import { BoxSizedContext } from "./boxSized";
import { ChatPills } from "./ChatPills";
import { ChatTop } from "./ChatTop";
import { ClockTap } from "./ClockTap";
import { Composer, type Mention } from "./Composer";
import { type ChatTarget, FILL_WINDOW_BYTES, NativeChat, SLOW_FILL_WINDOW_BYTES } from "./chat";
import { chatActions } from "./chatActions";
import type { OpenAsks } from "./chatAsks";
import { chatCache } from "./chatCache";
import { useChatName } from "./chatName";
import { ChatThumb, type ChatThumbHandle } from "./chatThumb";
import { Glass, Icon } from "./chrome";
import { serverOrigin } from "./connection";
import { DetailsPanel } from "./DetailsPanel";
import { onDetailsAsked } from "./detailsAsked";
import { lastDetailsTab, rememberDetailsTab } from "./detailsTab";
import { EndSpace } from "./endSpace";
import { type FailureActions, FailureContext } from "./FailureStrip";
import { GrewContext } from "./FigureView";
import { setFocusedChat } from "./focusedChat";
import { Held } from "./held";
import { HeldPlace } from "./heldPlace";
import { SightContext, useChatPart, useInSight, useThreads } from "./inView";
import { KeyboardKey, KeyOverRow } from "./KeyboardKey";
import { useKeyboardRoom } from "./keyboard";
import { BoxEdgeContext } from "./keyboardPull";
import { laidOutLately } from "./laidOut";
import { useLatest } from "./latest";
import { atReadingWidth, CHAT_HEAD, gutterOf } from "./layout";
import { Leaps } from "./leaps";
import { linkSpeed } from "./linkSpeed";
import { LinkPlace, ThreadLinks } from "./links";
import { useLookPrefs } from "./lookPrefs";
import { useMentions } from "./mention";
import { keepModelsOf } from "./modelCache";
import { NewChatKind, RunsOnChoice } from "./NewChatChoices";
import { programChosen } from "./newChatPrograms";
import { openAgain } from "./openAgain";
import { PaneHead } from "./PaneHead";
import { PlanCard } from "./PlanCard";
import { PopMenu, type PopMenuItem } from "./PopMenu";
import { paneDraws } from "./paneDraws";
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
} from "./Rows";
import { ReaderHand } from "./readerHand";
import { type Place, ReadingPlace } from "./readingPlace";
import {
  type KeptPlace,
  keepReadingPlace,
  placeIn,
  readingPlaceOf,
  rowOfPlace,
} from "./readingPlaces";
import { opensSent, SentPlace } from "./SentFiles";
import { Sheet, SheetHead } from "./Sheet";
import { SignInSoonStrip } from "./SignInSoonStrip";
import { useScrollFrames } from "./scrollFrames";
import { PanelSwipeContext, TranscriptScroll } from "./sideSwipeScroll";
import { Sight } from "./sight";
import { useSwingWatch } from "./swing";
import { ToastLine } from "./ToastLine";
import { colors } from "./theme";
import { ThreadNamesContext } from "./threadIds";
import { type ThreadToOpen, useThreadLinks } from "./threadLinks";
import {
  type CountedRows,
  EntryPlaces,
  entryAt,
  LateEvents,
  pointPlace,
  rowEntry,
  rowsAt,
  ThumbWay,
  thumbPlace,
} from "./thumbPlace";
import { useToTop } from "./toTop";
import { TourTarget, tourName, useTourAction } from "./tours/targets";
import { UndrawnRows } from "./undrawnRows";
import type { ChatList } from "./useChatList";
import { type WakeUpsFor, WakeUpsSheet } from "./wakeUps/WakeUpsSheet";
import { WayToEnd } from "./wayToEnd";
import { WayToTop } from "./wayToTop";

/** Within a tenth of the screen of the end (and never less than this many points), the end stays in view. */
const FOLLOW_WITHIN = 0.1;
const FOLLOW_AT_LEAST = 120;
/** A row counts as on screen when any of it is: the first row peeking under the top bar still means room above it. */
const FIRST_ROW_SEEN = { itemVisiblePercentThreshold: 1 } as const;
const AT_END = { toEnd: true } as const;
/** The message box's height until it is laid out. */
const BOX_HEIGHT = 96;
const CENTER_PADDING = 24;
const FROM_THE_END = { startRenderingFromBottom: true } as const;
/** So much empty room under a chat's last line, for so long, is told. */
const [EMPTY_PT, EMPTY_MS] = [80, 3_000];
const keyOfRow = (row: TranscriptRow): string => row.key;
// A reply is one kind of row from its first word on: of another kind once saved, the list would make its view anew.
const kindOfRow = (row: TranscriptRow): string => (replyOf(row) === null ? row.kind : "reply");
/** How long after rows land above the list is left to keep the reader's place before it is read (`landed`). */
const SETTLE_MS = 250;
/** How often the last rows are drawn at most before the list goes to them (`pinEnd`): each may show their true heights. */
const DRAWS_OF_END = 5;
/**
 * A chat opens with only its newest window, so the place it was left at (`readingPlaces.ts`) is reached by reading older
 * windows, at most this many; past that the chat opens at its end as before (live test, 2026-12-11: back at turn 40 after
 * reading turn 20). What was read once is on the phone and there at once; a place that has to come over a slow line and
 * is not there within this time is given up, as the person reads the chat's end by then.
 */
const PLACE_WINDOWS = 10;
const PLACE_WITHIN_MS = 5_000;
/**
 * The list of a chat that opens at such a place is not shown until it stands there: it is laid out at its end first, which
 * was seen for a frame or more. A place that older messages have to be read for takes at most this long, and shows the end
 * meanwhile. Counted from when the list is on the screen: an iPad's app drew nothing for a second as it started, the time
 * was over by then, and at each start its first picture showed the chat 457 pt off (the simulator, 2026-12-28).
 */
const PLACE_HIDDEN_MS = 600;

const whole = (snapshot: ChatSnapshot): ChatSnapshot => snapshot;

/** Whether a list that stands there is as good as at its end. */
const isNearEnd = (place: {
  readonly offset: number;
  readonly content: number;
  readonly view: number;
}): boolean =>
  place.content - (place.offset + place.view) <
  Math.max(place.view * FOLLOW_WITHIN, FOLLOW_AT_LEAST);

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

/**
 * What a chat's screen asks of the app around it. One object for as long as the app runs, each call naming the chat's
 * window by its key: a screen is drawn again only for what it shows, not for what changed around it.
 */
export interface ChatHost {
  /** ☰: the chat list, over the chat or beside it. */
  readonly showChats: () => void;
  readonly newChat: () => void;
  /** The cross of a chat with others beside it. */
  readonly close: (key: string) => void;
  /** The chat's id once the server gave it (a new chat gets one when it opens). */
  readonly named: (key: string, threadId: ThreadId) => void;
  /** Something was said in this new chat. */
  readonly begun: (key: string) => void;
  /** The server named the folder of a chat opened without one. */
  readonly inFolder: (key: string, folder: FolderPath) => void;
  /**
   * This new chat, nothing said in it yet, runs on another program: it is opened again there, with what is in its box.
   * `program`: the one chosen for it (`HarnessInfo.id`); without, the one new chats run on now. `persistent`: it becomes
   * an agent, as chosen in it.
   */
  readonly runOn: (
    key: string,
    ask: { readonly program?: string; readonly persistent: boolean },
  ) => void;
  /** The server lost this new, empty chat (it restarted): a new one takes its place. */
  readonly lost: (key: string) => void;
  /** The server has no such chat, neither running nor saved. */
  readonly gone: (key: string) => void;
  /** The chat was deleted from its own menu. */
  readonly deleted: (key: string) => void;
  /** A link in the chat to one of its folder's files. */
  readonly openFile: (folder: FolderPath, path: WorkspaceRelativePath) => void;
  /** A Workbench thread (from the details' Workbench tab, or a link). */
  readonly openThread: (key: string, thread: ThreadToOpen) => void;
  /** The chat's questions, from the row above its box and from its Workbench. */
  readonly openAsks: OpenAsks;
  /** Another chat (from the details' Agent access tab). */
  readonly openChat: (threadId: ThreadId) => void;
  /** omp's roles and models (Settings → Model, its roles page), from the model menu. */
  readonly openRoles: () => void;
  /** Settings at the sign-in of a program (`HarnessInfo.id`), from a chat without a model. */
  readonly openSignIn: (program: string) => void;
  /** What was typed in this chat before, and where what is typed now is kept. */
  readonly draft: (key: string) => string;
  readonly keepDraft: (key: string, text: string) => void;
  /** The chats of the list, for this chat's own actions in its title menu (`chatActions`). */
  readonly chats: () => ChatList;
  /**
   * Whether the details panel over the chat is open (or being swiped in): the chats drawer's swipe is off meanwhile, so
   * a swipe right on the dimmed strip beside the panel closes the panel instead of opening the chats (test iPhone,
   * 2026-12-02).
   */
  readonly detailsOver: (open: boolean) => void;
  /** In a wide window: the side panel on `tab`; shut if it is open on this chat (`toggle`). */
  readonly showPanel: (
    key: string,
    ask: { readonly tab: DetailsTab; readonly toggle?: true },
  ) => void;
  /** One of the chat's subagents, on a screen over it. */
  readonly openHelper: (key: string, id: string) => void;
}

export interface ChatScreenProps {
  readonly client: AppClient;
  /** The chat's window (`chatPanes.ts`). */
  readonly paneKey: string;
  readonly target: ChatTarget;
  /** Its name in the list; null for a chat the list does not hold. */
  readonly listedTitle: string | null;
  /** How the link to the server is, when it is not open ("Reconnecting…"): shown in place of the name. */
  readonly status: string | null;
  /**
   * While the link is reconnecting a tap on the name tries again at once (the web banner's Reconnect now) instead of
   * opening the chat's menu, and the name says so.
   */
  readonly reconnecting: boolean;
  readonly host: ChatHost;
  /** The window has columns (`layout.ts`); false on a phone. */
  readonly wide: boolean;
  /** The chat's own width. */
  readonly width: number;
  /** The chat touched last: Settings, the side panel and a mention go to it. */
  readonly front: boolean;
  /** Other chats are on the screen beside it: it has a header. */
  readonly several: boolean;
  /** The chat list is not beside the chats, and this chat, the leftmost, has the button that shows it. */
  readonly listButton: boolean;
  /** Open, but not on the screen: the window has no room for it now. */
  readonly away: boolean;
}

export const ChatScreen = memo(function ChatScreen({
  client,
  paneKey,
  target,
  listedTitle,
  status,
  reconnecting,
  host,
  wide,
  width,
  front,
  several,
  listButton,
  away: offScreen,
}: ChatScreenProps) {
  const chat = useMemo(
    () => new NativeChat(client, target, chatCache(serverOrigin())),
    [client, target],
  );
  const folder = useSyncExternalStore(chat.onFolder, () => chat.folder);
  useEffect(() => {
    if (folder !== null && folder !== target.folder) host.inFolder(paneKey, folder);
  }, [folder, target, host, paneKey]);
  // Settings signs in and runs MCP commands through the chat on screen (the one in front).
  useEffect(() => {
    if (front) setFocusedChat(chat);
  }, [chat, front]);
  useEffect(() => () => setFocusedChat(null, chat), [chat]);
  const insets = useSafeAreaInsets();
  // The room the bar takes at the top: the floating buttons, or the header of a chat with others beside it.
  const topHeight = insets.top + (several ? CHAT_HEAD + 8 : 58);
  // Why the chat could not open, as it was said; null while it opens and once it is open.
  const [failure, setFailure] = useState<{ readonly why: unknown } | null>(null);
  const problem =
    failure === null
      ? null
      : failure.why instanceof Error
        ? failure.why.message
        : String(failure.why);
  // Each try at opening the chat: a failed open is tried again when the link is back, or with Retry.
  const [attempt, setAttempt] = useState(0);
  const notOpen = useCallback(
    (why: unknown) => {
      setFailure({ why });
      if (chatIsGone(why)) host.gone(paneKey);
    },
    [host, paneKey],
  );
  useEffect(() => {
    const stopGone = chat.onGone(() => host.lost(paneKey));
    const stopRefused = chat.onRefused(notOpen);
    const stopRunOn = chat.onRunOn((program) =>
      host.runOn(paneKey, { program, persistent: chat.beginsPersistent }),
    );
    const stopMoved = chat.onMoved((threadId) => host.named(paneKey, threadId));
    const stopBegun = chat.onBegun(() => host.begun(paneKey));
    return () => {
      stopBegun();
      stopGone();
      stopRefused();
      stopRunOn();
      stopMoved();
      void chat.leaves();
    };
  }, [chat, host, paneKey, notOpen]);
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
    setFailure(null);
    chat.open().then(
      () => {
        if (current && chat.threadId !== null) host.named(paneKey, chat.threadId);
        if (current) models.current?.warm();
      },
      (why: unknown) => {
        if (current) notOpen(why);
      },
    );
    return () => {
      current = false;
    };
  }, [chat, attempt, host, paneKey, notOpen]);
  // What is attached to a new chat went up into the folder of the one opened before it, and goes into its own now.
  useEffect(() => {
    if (target.kind === "new")
      void sendEach(client, chat, boxAttachments.beginNewChat(target.home));
  }, [client, chat, target]);
  useEffect(() => {
    if (failure === null) return;
    return openAgain(client, failure.why, () => setAttempt((count) => count + 1));
  }, [client, failure]);
  const retry = () => setAttempt((count) => count + 1);

  // Under another screen, under its own details, or with no room in the window: as it was seen last, until it is seen
  // again. The details over it are in sight themselves.
  const screenSight = useContext(SightContext);
  const [paneSight] = useState(() => new Sight(screenSight));
  const [sight] = useState(() => new Sight(paneSight));
  useLayoutEffect(() => paneSight.hide("no room", offScreen), [paneSight, offScreen]);
  const underDetails = useCallback((under: boolean) => sight.hide("details", under), [sight]);
  // The screen's bottom follows the keyboard frame by frame (the box and the list with it), not on its own timing.
  const keyboardRoom = useKeyboardRoom(insets.bottom, 0, undefined, sight);
  const snapshot = useChatPart(chat.store, whole, sight);
  const title = useChatName(chat, target, listedTitle, snapshot.phase === "live");
  useEffect(() => chat.noteShown(snapshot), [chat, snapshot]);
  useEffect(
    () => chat.shown.start(() => AppState.currentState === "active" && sight.now()),
    [chat, sight],
  );
  useEffect(
    () => chat.shown.startRead(() => AppState.currentState === "active" && sight.now()),
    [chat, sight],
  );
  // How often this chat is drawn, and the quiet ones beside it, while it answers (`paneDraws.ts`).
  useEffect(() => paneDraws.drew(paneKey));
  useEffect(() => () => paneDraws.left(paneKey), [paneKey]);
  const answering = snapshot.working;
  useEffect(() => {
    if (!answering) return;
    paneDraws.began(paneKey);
    return () => {
      const drawn = paneDraws.ended(paneKey);
      if (drawn !== null)
        client.noteTrace({
          marks: { own: drawn.own, beside: drawn.beside, quiet: drawn.quiet },
          gaps: [],
          supported: ["pane-draws", "native"],
        });
    };
  }, [client, paneKey, answering]);
  // Its threads the phone kept are there from the start, whatever the link does.
  const named = chat.threadId;
  useEffect(() => {
    void loadKeptThreads(client);
    if (named !== null) void loadKeptThreads(client, named);
  }, [client, named]);
  // Once the chat is live, its open threads are read and kept current, so any of them opens at once.
  const liveOwner = snapshot.phase === "live" ? chat.threadId : null;
  useEffect(() => {
    if (liveOwner === null) return;
    void preloadOpenThreads(client, liveOwner);
    return client.onOutage(() => void preloadOpenThreads(client, liveOwner));
  }, [client, liveOwner]);
  // Edit: the chat goes back to just before the message, and its text and pictures go into the box.
  const { lacks } = snapshot;
  const canEdit = !snapshot.working && snapshot.phase === "live" && !lacks.has("rewind");
  /** On a slow line it is asked for again: its words came into the box twice. */
  const editing = useRef(false);
  const edit = useCallback(
    (entryId: string) => {
      if (editing.current) return;
      editing.current = true;
      chat
        .rewind(entryId)
        .then(
          (back) => (back === null ? undefined : backToBox(client, chat, [back])),
          (error: unknown) =>
            Alert.alert(
              "Could not edit the message",
              error instanceof Error ? error.message : String(error),
            ),
        )
        .finally(() => {
          editing.current = false;
        });
    },
    [client, chat],
  );
  // Mention in chat (Files): `@path ` goes into the box after what is typed.
  const [mention, setMention] = useState<Mention | null>(null);
  const takeMention = useCallback(
    (text: string) => setMention((was) => ({ text, n: (was?.n ?? 0) + 1 })),
    [],
  );
  useMentions(front ? takeMention : null);
  // A failed request's strip: Retry (or Continue now), Don't continue, and Switch model (All models, `modelsAsked`).
  const [modelsAsked, setModelsAsked] = useState(0);
  const { continuesAt } = snapshot;
  const noModel = snapshot.phase === "live" ? snapshot.model === null : null;
  const openSignIn = useLatest(() => host.openSignIn(chat.harness ?? OMP_ID));
  const failureActions = useMemo(
    (): FailureActions => ({
      continuesAt,
      noModel,
      retry: () => chat.retry(),
      dontContinue: () => chat.cancelContinue(),
      switchModel: () => setModelsAsked((asked) => asked + 1),
      ...(lacks.has("signIn")
        ? {}
        : {
            signIn: (name: string, mcp?: boolean) => chat.signBackIn(name, mcp),
            setUpModel: openSignIn,
          }),
      isSignInMissing: (what) => chat.isSignInMissing(what),
    }),
    [chat, continuesAt, lacks, noModel, openSignIn],
  );
  // Only what is new is worked out, and a row that draws the same stays the object it was, so its view is not drawn
  // again (`TranscriptRows`). With grouping off (Settings → App → Look), each call is drawn in its reply, as the web's
  // transcript does.
  const [transcript] = useState(() => new TranscriptRows());
  const { groupTools } = useLookPrefs();
  const rows = useMemo(
    () =>
      timed(
        "worked out rows",
        () => transcript.update(snapshot, groupTools),
        () => ({ n: snapshot.entries.length }),
      ),
    [snapshot, transcript, groupTools],
  );
  /** A new chat, also one the app was closed on before anything was said: opened again, its screen was empty. */
  const nothingSaid =
    rows.length === 0 &&
    (target.kind === "new" || (snapshot.phase === "live" && !snapshot.hasOlder));
  const unsaid = !snapshot.entries.some(({ type }) => type === "message");
  /** A new chat with nothing said in it yet: what it begins as is its person's to say. */
  const begins = target.kind === "new" && unsaid;
  // (One opened again may still become a persistent agent; the program it runs on is settled.)
  const asksKind = (begins || (nothingSaid && unsaid)) && hasPersistentChats(client);
  const { programs } = useNewChatsOn(client);
  const asksProgram = begins && chat.programOpen;
  // What new chats run on changed (in Settings, on another device, with the server) before anything was said in this one.
  const standard =
    target.kind === "new"
      ? newChatsOn(client).runs(programChosen(target.home ?? NEW_CHAT_BOX))
      : undefined;
  const elsewhere = asksProgram && target.kind === "new" && standard !== target.harness;
  useEffect(() => {
    if (elsewhere && !chat.store.hasMessages)
      host.runOn(paneKey, { persistent: chat.beginsPersistent });
  }, [elsewhere, chat, host, paneKey]);
  useDrawn("chat");
  // What this chat keeps its person waiting for: nothing on screen yet, its newest messages still being read (a kept
  // copy shows meanwhile), an older window at the top they scrolled to.
  const [reached] = useState(() => new Held({ top: false }));
  const opening = target.kind === "existing" && snapshot.phase === "connecting" && problem === null;
  /** The rows as last drawn, for work that runs after a render (a place put back by timer). */
  const rowsNow = useRef(rows);
  rowsNow.current = rows;
  const results = useMemo(
    () => toolResults(snapshot.entries, snapshot.jobs),
    [snapshot.entries, snapshot.jobs],
  );
  // What was sent in this chat, oldest first (the ⚡ panel's Sent): your messages, without notices or panel context. The
  // same list while they are the same: the box is drawn again for another.
  const sentBefore = useRef<readonly string[]>([]);
  const sent = useMemo(() => {
    const now = snapshot.entries.flatMap((entry) => {
      if (entry.type !== "message" || entry.message.role !== "user") return [];
      const raw = contentText(entry.message.content);
      if (splitAppNotice(raw) !== null) return [];
      const words = wordsOf(raw);
      return words === "" ? [] : [words];
    });
    sentBefore.current = keepSameList(sentBefore.current, now);
    return sentBefore.current;
  }, [snapshot.entries]);

  const list = useRef<FlashListRef<TranscriptRow>>(null);
  // More than a screen above the end: the "jump to latest" button shows (as in the ChatGPT and Claude apps).
  const [away, setAway] = useState(false);
  const awayLook = useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * Whether the reader is at the end: then whatever the chat grows by (a reply streaming, one that ended while the app
   * was in the background, a window read again) keeps the end in view, once FlashList has laid it out. Only the reader's
   * own scrolling and "jump to latest" change it: never the content growing, nor a scroll the app made itself.
   */
  const following = useRef(true);
  /** The place this chat was left at (`readingPlaces.ts`), until it is put back or given up. */
  const wantedPlace = useRef<KeptPlace | null | undefined>(undefined);
  if (wantedPlace.current === undefined)
    wantedPlace.current = target.kind === "existing" ? readingPlaceOf(target.threadId) : null;
  /** That place for the list's own start, where it stands with its first rows. */
  const startPlace = useRef(wantedPlace.current);
  const [placing, setPlacing] = useState(wantedPlace.current !== null);
  /** The list starts at that place: with its row not read yet, it starts at the chat's end and is hidden until it is there. */
  const startsThere = useRef(false);
  const placeWindows = useRef(0);
  const laidOutAt = useRef(0);
  /** Whether FlashList has laid the rows out once (`onLoad`): a place is put back only then. */
  const [laidOut, setLaidOut] = useState(false);
  const [hand] = useState(() => new ReaderHand());
  /** Where the list is, from its newest scroll event: whether it is pulled past its end (iOS's bounce). */
  const metrics = useRef({ offset: 0, content: 0, view: 0 });
  /** The rows' height as last laid out: a scroll event comes only with the next move. */
  const contentHeight = useRef(0);
  /**
   * The list or its rows took another height without a move. The keyboard going down made the list taller than its rows
   * for a moment, the last scroll event said so, and from then on the end was never brought in view (`pinEnd` took it for
   * iOS's bounce): the last lines stayed under the box (iPad, 2026-12-23).
   */
  const resized = (size: { readonly view: number } | { readonly content: number }) => {
    if (metrics.current.view > 0) metrics.current = { ...metrics.current, ...size };
  };
  const pinned = useRef(() => {});
  // How smoothly it scrolls under the finger, and whether what is read stays put while nobody moves it.
  const scrollFrames = useScrollFrames(client);
  /** The row at the top of the screen. (Of the list's own rows: those drawn next may hold others above.) */
  const placeNow = useCallback((): Place | null => {
    const shown = list.current;
    if (shown === null) return null;
    const at = shown.computeVisibleIndices().startIndex;
    const row = shown.props.data?.[at];
    const layout = shown.getLayout(at);
    if (row === undefined || layout === undefined) return null;
    const y = shown.getFirstItemOffset() + layout.y - shown.getAbsoluteLastScrollOffset();
    return { key: row.key, y, height: layout.height };
  }, []);
  const reading = useMemo(
    () =>
      new ReadingPlace(
        {
          top: placeNow,
          of: (key) => {
            const at = rowsNow.current.findIndex((row) => row.key === key);
            const layout = at < 0 ? undefined : list.current?.getLayout(at);
            if (list.current === null || layout === undefined) return null;
            return (
              list.current.getFirstItemOffset() +
              layout.y -
              list.current.getAbsoluteLastScrollOffset()
            );
          },
          below: () => contentHeight.current - metrics.current.offset - metrics.current.view,
          toEnd: () => pinned.current(),
          standsAtEnd: () => {
            const content = contentHeight.current;
            const view = list.current?.getWindowSize().height ?? 0;
            metrics.current = { offset: Math.max(0, content - view), content, view };
          },
          following: () => following.current,
        },
        (what, px, from) => {
          client.noteEvent({ type: "jump", name: what, px }, from);
          // Where the list stands by then: at 0 iOS took it to its top (a tap on the clock); a chat stood 1,155 pt off
          // on Dec 24 and nothing said what had moved it.
          const shown = list.current;
          if (shown === null) return;
          client.noteTrace({
            marks: {
              px,
              offset: Math.round(shown.getAbsoluteLastScrollOffset()),
              content: Math.round(contentHeight.current),
              header: Math.round(shown.getFirstItemOffset()),
              start: shown.computeVisibleIndices().startIndex,
              rows: rowsNow.current.length,
            },
            gaps: [],
            supported: ["text-moved", "native", what.replaceAll(" ", "-")],
          });
        },
      ),
    [client, placeNow],
  );
  useEffect(() => {
    // The keyboard moves the whole screen up or down on purpose; back from the background, the end is pinned again.
    const watches = [
      Keyboard.addListener("keyboardWillShow", () => reading.moves()),
      Keyboard.addListener("keyboardWillHide", () => reading.moves()),
      Keyboard.addListener("keyboardDidShow", () => setTimeout(() => reading.rests(), SETTLE_MS)),
      Keyboard.addListener("keyboardDidHide", () => setTimeout(() => reading.rests(), SETTLE_MS)),
      AppState.addEventListener("change", (state) => {
        if (state === "active") setTimeout(() => reading.rests(), 2 * SETTLE_MS);
        else reading.moves();
      }),
    ];
    return () => {
      reading.stop();
      for (const watch of watches) watch.remove();
    };
  }, [reading]);
  /**
   * When rows were last read in above (the oldest entry shown changed). FlashList keeps the reader's place a frame or
   * more after they land: until then its first row on screen is the new first row at the top, so the list looked
   * scrolled to its start (first row 0 at offset 16 right after a window, row 459 at offset 116,016 250 ms later, test
   * iPhone 2026-12-09). Neither the next window's check nor the scroll thumb reads the list before it settles.
   */
  const landed = useRef<{ oldest: string | null; at: number }>({ oldest: null, at: 0 });
  const oldestShown = snapshot.entries[0]?.id ?? null;
  if (landed.current.oldest !== oldestShown)
    landed.current = { oldest: oldestShown, at: Date.now() };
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
   * is padded to the screen when it renders from the bottom.
   *
   * While the reader sits at the end, only an unfilled screen loads more: each window that lands above the end shows the
   * text a window's height lower for a frame before the end is pinned again (FlashList keeps its place a frame late),
   * and the two-screen reach read 10 windows of a long chat of tool runs one after another, the whole screen jumping and
   * snapping back each time (the owner's phone, 2026-12-10).
   */
  const fillList = useCallback(() => {
    const shown = list.current;
    // (Not on the way to the top either: what lands there takes the list to another place.)
    if (shown === null || settling() || hand.toTop) return;
    const start = shown.computeVisibleIndices().startIndex;
    const room = shown.getFirstItemOffset();
    const first = shown.getLayout(0);
    const offset = shown.getAbsoluteLastScrollOffset();
    const atEnd = following.current && !hand.moves;
    const reach = atEnd ? 0 : 2 * shown.getWindowSize().height;
    const firstBottom = first === undefined ? null : room + first.y + first.height;
    const fill = start === 0 || (firstBottom !== null && firstBottom > offset - reach);
    if (fill) void chat.loadOlder(linkSpeed.pick(FILL_WINDOW_BYTES, SLOW_FILL_WINDOW_BYTES));
  }, [chat, settling, hand]);
  // After each window that landed, not only after a read: one the phone had is there at once, no load began or ended with
  // it, and a glide to the top ended in the empty room above its first row, where nothing asked for the next one (the
  // simulator, Dec 30: 2.9 and 4.3 s, until the keyboard came).
  useEffect(() => {
    if (snapshot.olderLoad !== "idle" || oldestShown === null) return;
    const laidOut = setTimeout(fillList, SETTLE_MS);
    return () => clearTimeout(laidOut);
  }, [snapshot.olderLoad, oldestShown, fillList]);
  /** A row the reader opened or closed holds the list where it is, until they are back at the end. */
  const readerToggled = useCallback(() => {
    following.current = false;
    // What moves for it moves by their own hand (a long one shut near the chat's end takes the text down with it).
    reading.moves();
    setTimeout(() => {
      if (!hand.moves) reading.rests();
    }, 2 * SETTLE_MS);
  }, [reading, hand]);
  const settledAt = (nativeEvent: {
    contentSize: { height: number };
    contentOffset: { y: number };
    layoutMeasurement: { height: number };
  }) => {
    const { contentSize, contentOffset, layoutMeasurement } = nativeEvent;
    hand.rests();
    wayToTop.stops();
    // (A tap on the clock moves the list without a finger on it.)
    held.letGo();
    following.current = isNearEnd({
      offset: contentOffset.y,
      content: contentSize.height,
      view: layoutMeasurement.height,
    });
    end.rests(contentSize.height - (contentOffset.y + layoutMeasurement.height));
    scrollFrames.rested();
    reading.rests();
    keepPlace();
    // (In the room above the first row nothing is to be seen until older messages stand there.)
    fillList();
  };
  /** Where the reader rests, for coming back: the first row on screen and how far into it the top is. */
  const keepPlace = () => {
    // (A new chat has its id by the time there is something to read in it.)
    const { threadId } = chat;
    // Not where it was left yet: that place stays the one kept.
    if (threadId === null || wantedPlace.current !== null || held.held) return;
    const shown = list.current;
    // (One still on its way from a finger is left where it is by now, not where that finger found it.)
    if (hand.moves ? isNearEnd(metrics.current) : following.current) {
      keepReadingPlace(threadId, null);
      return;
    }
    if (shown === null) return;
    const start = shown.computeVisibleIndices().startIndex;
    const row = rows[start];
    const layout = shown.getLayout(start);
    if (row === undefined || layout === undefined) return;
    // Asked of the list: this screen may have heard last of a place from before older messages landed.
    const offset = shown.getAbsoluteLastScrollOffset();
    keepReadingPlace(threadId, placeIn(row, offset - (shown.getFirstItemOffset() + layout.y)));
  };
  // As the app leaves the front (iOS may end it there) and as the chat is left, while its list is there still: a reader who
  // went to the end by a send or "jump to latest" has no place to come back to.
  const keepPlaceNow = useRef(keepPlace);
  keepPlaceNow.current = keepPlace;
  useEffect(() => {
    const watch = AppState.addEventListener("change", (state) => {
      if (state === "active") return;
      keepPlaceNow.current();
      chat.keepAsLeft();
    });
    return () => watch.remove();
  }, [chat]);
  useLayoutEffect(() => () => keepPlaceNow.current(), []);
  const swing = useSwingWatch(client, "chat");
  /**
   * The end in view, while the reader follows it: the only thing that moves the list to its end (FlashList's own
   * autoscroll at the end is off: it jumped back mid-drag, so a pull up met resistance). Never while the list is pulled
   * past its end or springs back from there (`ReaderHand`): a jump then cut it short, a jitter at the bottom (2026-12-02).
   * One that stands past its end with nobody's hand on it is brought back: "Jump to latest" goes on to where the end was
   * as it set out, whatever the rows turn out to be on the way.
   *
   * Straight to the scroll view's end, not FlashList's `scrollToEnd`: with the last row not drawn yet (rows just read in
   * above, or a fast scroll down to the end) that one steps toward the row's estimated place and holds the list's own
   * place-keeping off for 200 ms, so the view sat 315 px above the end for 225 ms and then snapped down (the owner's
   * phone, 2026-12-10: following, at rest, 8 pins). The content's height already counts every row.
   *
   * Nor on the way of "Jump to latest" (`wayToEnd.ts`): the end stood there with each line omp wrote, then the place the
   * list glides from, above it, then the end again (the simulator, 2026-12-28: 4,434 pt to and fro).
   *
   * From further up (a message sent there) the last rows are drawn first, and the list goes to them with that layout:
   * gone there before, the whole chat was empty for 0.2 s (the robot in the simulator, 2026-12-28).
   */
  const cameToEnd = useLatest(() => {
    reading.rests();
    pinEnd();
  });
  const wayToEnd = useMemo(
    () =>
      new WayToEnd(
        () => list.current,
        (y, animated) => {
          swing.put("end");
          (list.current?.getNativeScrollRef() as unknown as ScrollViewInstance | null)?.scrollTo({
            y,
            animated,
          });
        },
        cameToEnd,
      ),
    [swing, cameToEnd],
  );
  useEffect(() => () => wayToEnd.stops(), [wayToEnd]);
  /** The layouts waited for: the rows' true heights may bring others to the end. */
  const drawingEnd = useRef(0);
  const pinEnd = useCallback(() => {
    if (!following.current || hand.moves || wayToEnd.goes) return;
    if (drawingEnd.current < DRAWS_OF_END && list.current?.drawEnd() === true) {
      drawingEnd.current += 1;
      return;
    }
    drawingEnd.current = 0;
    swing.put("end");
    // FlashList types the ref as ScrollView's component; it holds the instance.
    (list.current?.getNativeScrollRef() as unknown as ScrollViewInstance | null)?.scrollToEnd({
      animated: false,
    });
  }, [swing, hand, wayToEnd]);
  pinned.current = pinEnd;
  /** Where across it a scroll last went that iOS had to answer. */
  const aside = useRef(0);
  /** Where the list is held while its rows are laid out: the place the chat was left at, or the text being read. */
  const held = useMemo(
    () =>
      new HeldPlace(
        {
          top: () => list.current?.getAbsoluteLastScrollOffset() ?? null,
          lowest: () =>
            Math.max(0, contentHeight.current - (list.current?.getWindowSize().height ?? 0)),
          layout: (at) => {
            const shown = list.current;
            const layout = shown?.getLayout(at);
            if (shown === null || layout === undefined) return null;
            return {
              y: shown.getFirstItemOffset() + layout.y,
              height: layout.height,
              measured: layout.isHeightMeasured === true,
            };
          },
          scrollTo: (y, answers) => {
            swing.put("held");
            // One to where the list is already gets no answer: that one is to another place, some thousandths of a point
            // to the side.
            if (answers) aside.current = aside.current === 0.003 ? 0.006 : 0.003;
            (list.current?.getNativeScrollRef() as unknown as ScrollViewInstance | null)?.scrollTo({
              x: answers ? aside.current : 0,
              y,
              animated: false,
            });
          },
          toEnd: pinEnd,
        },
        (off) => {
          // It never came to stand there.
          if (off !== 0)
            client.noteEvent({ type: "jump", name: "the place held", px: Math.abs(off) });
          reading.rests();
        },
      ),
    [client, pinEnd, reading, swing],
  );
  useEffect(() => () => held.letGo(), [held]);
  const hasRows = rows.length > 0;
  useEffect(() => {
    if (!placing || !hasRows || !laidOut) return;
    // Not one on its way to its place: it is shown when it stands there. Only iOS is behind then, at work on the first rows
    // for longer than this as the app started: it showed the list first and moved it after (the iPad's simulator,
    // 2026-12-28: 4,000 pt off for 86 ms).
    const timer = setTimeout(() => held.whenThere(() => setPlacing(false)), PLACE_HIDDEN_MS);
    return () => clearTimeout(timer);
  }, [placing, hasRows, laidOut, held]);
  /** The list's foot: room for the box that floats over it, and for what the chat's end lost while omp works. */
  const end = useMemo(
    () =>
      new EndSpace(
        {
          rows: () => list.current?.props.data ?? [],
          layout: (row) => list.current?.getLayout(row),
          first: () => list.current?.getFirstItemOffset() ?? 0,
          height: () => list.current?.getWindowSize().height ?? 0,
          following: () => following.current,
          atEnd: () => {
            const { offset, content, view } = metrics.current;
            return offset + view >= content - 2;
          },
          free: () => !hand.moves && !held.held,
        },
        BOX_HEIGHT,
        (px) => {
          client.noteEvent({ type: "jump", name: "the text at a chat's end", px });
          client.noteTrace({
            marks: { down_px: px, rows: rowsNow.current.length },
            gaps: [],
            supported: ["text-down", "native", ...swing.steps()],
          });
        },
      ),
    [client, held, hand, swing],
  );
  const grew = useCallback(
    (row: string, by: number) => {
      reading.grew(row, by);
      end.grew(by);
    },
    [reading, end],
  );
  // A scroll event tells how high all of the list is, its foot included: which rows it is of, the list knows by the
  // heights its foot has had.
  useEffect(() => end.subscribe(() => list.current?.noteFoot()), [end]);
  const undrawn = useMemo(
    () =>
      new UndrawnRows((px, ms, reader) =>
        client.noteEvent(
          reader
            ? { type: "wait", name: "chat: rows while it scrolls", ms, screen: "chat" }
            : { type: "jump", name: "the chat, empty for a moment", px, ms },
        ),
      ),
    [client],
  );
  const [leaps] = useState(() => new Leaps());
  /** The reader's hand moves the list: whether what they read leapt meanwhile. */
  const underFinger = (offset: number) => {
    const shown = list.current;
    const index = shown?.computeVisibleIndices().startIndex ?? -1;
    const row = rows[index];
    const layout = shown?.getLayout(index);
    if (shown === null || row === undefined || layout === undefined) return;
    const { was } = leaps;
    const before =
      was === null || rows[was.index]?.key === was.key
        ? was?.index
        : rows.findIndex(({ key }) => key === was.key);
    const px = leaps.scrolled(
      {
        index,
        key: row.key,
        y: shown.getFirstItemOffset() + layout.y,
        offset,
        time: performance.now(),
      },
      before === undefined || before < 0
        ? undefined
        : shown.getFirstItemOffset() + (shown.getLayout(before)?.y ?? Number.NaN),
    );
    if (px !== null) client.noteEvent({ type: "jump", name: "the text, under a finger", px });
  };
  /** With another width the list draws its last rows at once, as `pinEnd` goes to them, not once it was told it is there. */
  const roomAtEnd = useCallback(
    () => (following.current && !hand.moves && !wayToEnd.goes ? end.foot() : undefined),
    [end, hand, wayToEnd],
  );
  // What stays empty under the last line of a chat at rest, just opened or done with a turn, is there until the next
  // one: a lot of it goes to the server's log.
  useEffect(() => {
    if (!laidOut || snapshot.working) return;
    const look = setTimeout(() => {
      if (!following.current || end.left < EMPTY_PT) return;
      client.noteTrace({
        marks: { room_px: end.left, rows: rowsNow.current.length },
        gaps: [],
        supported: ["end-room", "native"],
      });
    }, EMPTY_MS);
    return () => clearTimeout(look);
  }, [laidOut, snapshot.working, end, client]);
  /**
   * Back in a chat left away from its end: older windows are read until the row it was left at is in, then the list
   * goes to it and is held there until the rows around it are laid out (`heldPlace.ts`), without following the end.
   */
  useEffect(() => {
    const wanted = wantedPlace.current;
    if (wanted == null || !laidOut || rows.length === 0) return;
    const index = rowOfPlace(rows, wanted);
    if (index < 0) {
      if (snapshot.olderLoad === "loading") return;
      if (
        Date.now() - laidOutAt.current < PLACE_WITHIN_MS &&
        snapshot.hasOlder &&
        snapshot.olderLoad === "idle" &&
        placeWindows.current < PLACE_WINDOWS
      ) {
        placeWindows.current++;
        void chat.loadOlder();
        return;
      }
      wantedPlace.current = null;
      setPlacing(false);
      return;
    }
    wantedPlace.current = null;
    // Come too late: the end is being read by now.
    if (Date.now() - laidOutAt.current >= PLACE_WITHIN_MS) return;
    following.current = false;
    reading.moves();
    held.keep(
      {
        row: () => rowOfPlace(rowsNow.current, wanted),
        // (A group of steps left open is folded again: no further than its end.)
        into: (height) => Math.min(wanted.into, height),
      },
      () => setPlacing(false),
    );
    held.hold();
  }, [rows, laidOut, snapshot.hasOlder, snapshot.olderLoad, chat, reading, held]);
  /**
   * A message sent from this box: back to following the end. Told by the send itself, never read off the entries: the
   * newest of the reader's own changes its id when a turn's end reads the file, and notices and older windows bring
   * others, each of which took the list to its end under someone reading further up.
   */
  const sending = useLatest(() => {
    wantedPlace.current = null;
    setPlacing(false);
    toLatest();
    end.sent();
  });
  /** The end is followed from here on, and neither a flick that still runs nor the way to the top has the list any more. */
  const toLatest = () => {
    held.letGo();
    hand.rests();
    wayToTop.stops();
    wayToEnd.stops();
    following.current = true;
    // The place left earlier goes now: an app that iOS ends in front has no later moment for it, and opened there again.
    keepPlaceNow.current();
  };
  /**
   * The chat got wider or narrower (the iPad turned, a column came or went, a line was dragged), or the room above its
   * first row did (`headRoom`: the iPad turned with this column as wide as before), or all type another size: its rows
   * take other heights and places, and the text being read stays at the top of the screen, or the end in view. The place
   * is read as the new size comes in, while the list still stands at the old one, as a part of its row: the row's height
   * changes too. Type is drawn in its new size by iOS itself, and the rows may be laid out for it before the app hears of
   * it: there the place is the one of the last rest (the text moved by 493 to 533 points, the robot in the simulator).
   *
   * It is held until the list has been quiet for a moment, not put back at set times: the list is laid out more than
   * once then, and a chat left at one question came back seven further down (iPad, 2026-12-23).
   */
  const { height: windowHeight, width: windowWidth, fontScale } = useWindowDimensions();
  const windowWas = useRef(windowWidth);
  useLayoutEffect(() => {
    if (windowWas.current !== windowWidth) undrawn.turned();
    windowWas.current = windowWidth;
  }, [undrawn, windowWidth]);
  const headRoom = topHeight + windowHeight;
  const drawnSize = useRef({ width, headRoom, fontScale });
  const { current: was } = drawnSize;
  const retyped = was.fontScale !== fontScale;
  const resizing = was.width !== width || was.headRoom !== headRoom || retyped;
  if (was.width !== width || retyped) end.wraps();
  if (resizing && !held.held && !following.current) {
    const read = (retyped ? reading.place : null) ?? placeNow();
    if (read !== null && read.height > 0) {
      const into = -read.y;
      const part = into / read.height;
      held.keep({
        row: () => rowsNow.current.findIndex((row) => row.key === read.key),
        // (Over the first row of all there is only room, which stays as high as it is.)
        into: (height) => (into < 0 ? into : part * height),
      });
    }
  }
  // (Held before the list lays its rows out for the new width, which it does before any of this shows.)
  useLayoutEffect(() => {
    const { current: was } = drawnSize;
    if (was.width === width && was.headRoom === headRoom && was.fontScale === fontScale) return;
    drawnSize.current = { width, headRoom, fontScale };
    // What the end lost as its rows were laid out before the app heard of the new size is no room for the next ones.
    end.laidOut();
    reading.moves();
    held.hold();
  }, [width, headRoom, fontScale, held, reading, end]);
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
   * The list laid out narrower or wider than the chat (a phone's window), or its rows wider than the list: a scroll bar
   * showed in the middle of the screen over rows of full width, under an empty top, until the next layout (2026-12-02).
   * Each such layout goes to the server's log (a `list-width` trace, at most one in 30 s) with the widths and the app's
   * state, to find what lays it out so.
   */
  const widths = useRef({ list: 0, content: 0, toldAt: 0 });
  const checkWidths = (where: "layout" | "content") => {
    const { list: listW, content: contentW, toldAt } = widths.current;
    const off =
      listW > 0 &&
      (Math.abs(listW - width) > 2 || (contentW > 0 && Math.abs(contentW - listW) > 2));
    // A column that just took another width: the rows follow a moment later.
    if (!off || laidOutLately() || Date.now() - toldAt < 30_000) return;
    widths.current.toldAt = Date.now();
    client.noteTrace({
      marks: {
        list_w: Math.round(listW),
        content_w: Math.round(contentW),
        window_w: Math.round(width),
        rows: snapshot.entries.length,
      },
      gaps: [],
      supported: ["list-width", "native", `at-${where}`, `app-${AppState.currentState}`],
    });
  };
  const [selecting, setSelecting] = useState<string | null>(null);
  // The chat's details (ⓘ) in a sheet, on a tab; null while closed.
  const [details, setDetails] = useState<DetailsTab | null>(null);
  useEffect(() => {
    host.detailsOver(details !== null);
    // The panel's tab bar is at its foot, where the keyboard of the box under it would sit: it goes down as the panel
    // opens, as iOS apps put it away for a side panel.
    if (details !== null) Keyboard.dismiss();
  }, [details, host]);
  useEffect(() => () => host.detailsOver(false), [host]);
  // In a wide window the details are the side panel, a column beside the chats: none over the chat.
  useEffect(() => {
    if (wide) setDetails(null);
  }, [wide]);
  const showDetails = useCallback(
    (tab: DetailsTab) => {
      if (wide) host.showPanel(paneKey, { tab });
      else setDetails(tab);
    },
    [wide, host, paneKey],
  );
  // The chat list's "All 12" opens them on Subagents, and a helper's screen that leads back here shuts them.
  const askedFor = chat.threadId;
  useEffect(() => {
    if (askedFor === null) return;
    return onDetailsAsked(askedFor, (tab) => {
      if (tab !== null) showDetails(tab);
      else setDetails(null);
    });
  }, [askedFor, showDetails]);
  // The details open on Progress while omp keeps a todo list or the chat has no subagents, else on those. (No pill under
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
    !wide,
  );
  /** The Details button: a wide window's side panel is shut by it too. */
  const detailsButton = () => {
    if (wide) host.showPanel(paneKey, { tab: firstTab, toggle: true });
    else setDetails(firstTab);
  };
  // The Workbench tour opens the panel on Workbench first.
  useTourAction(tourName("open-workbench", front), () => showDetails("workbench"));
  // The floating box's height: the transcript ends that far above the screen's bottom, so its last line clears it.
  const [boxHeight, setBoxHeight] = useState(BOX_HEIGHT);
  /** The panel in the keyboard's place, of that height, frame by frame; and the box's height without one. */
  const boxPanel = useSharedValue(0);
  const boxAlone = useSharedValue(BOX_HEIGHT);
  /** The box's height, and the room over it that the key for the keyboard takes of an error's card. */
  const over = useRef({ box: BOX_HEIGHT, key: 0 }).current;
  const keyTakes = useCallback(
    (px: number) => {
      over.key = px;
      end.box(over.box + px);
    },
    [end, over],
  );
  const boxIs = (px: number) => {
    over.box = px;
    end.box(px + over.key);
    setBoxHeight(px);
    if (boxPanel.value === 0) boxAlone.value = px;
  };
  // As the chat opens: `onLayout` waits its turn among all else a launch does, and a chat with a longer text in its box, or
  // a row over it, ended behind the box until then (37 points for 0.4 s in the simulator).
  const boxView = useRef<ComponentRef<typeof View>>(null);
  const boxDrawn = () => boxView.current?.getBoundingClientRect().height ?? 0;
  const startsTaller = useRef(0);
  /** Its height at that first drawing, until iOS tells of it; null before. */
  const boxBegan = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, before anything is drawn
  useLayoutEffect(() => {
    boxBegan.current = boxDrawn();
    if (boxBegan.current > 0) boxIs(boxBegan.current + startsTaller.current);
  }, []);
  // From then on with each drawing of what stands in it.
  const measuresBox = useLatest(() => {
    const height = boxBegan.current === 0 ? boxDrawn() : 0;
    if (height > 0) boxIs(height);
  });
  useLayoutEffect(measuresBox);
  /**
   * Around what stands in the middle of an empty chat: a box grown by its ＋ panel or a long text moves it up. The panel
   * counts in the same frame as the keyboard: counted later, both had their room at once as one gave way to the other,
   * and the words left the screen at its top and came back.
   */
  const middle = useAnimatedStyle(() => ({
    paddingTop: topHeight,
    paddingBottom: Math.max(CENTER_PADDING, boxAlone.value - BOX_HEIGHT + boxPanel.value),
  }));
  /** Where the box begins in the window while the keyboard is up: text pulled down onto it closes the keyboard. */
  const boxEdge = useDerivedValue(() => {
    const keyboard = keyboardRoom.height.value;
    return keyboard > 0 ? windowHeight - keyboard - boxHeight : 0;
  }, [windowHeight, boxHeight]);
  // The rows and the box keep the reading width in the middle of a wide chat.
  const gutter = wide ? gutterOf(width) : 0;
  // The chat's own scroll thumb (`chatThumb.tsx`): iOS's bar is off on the transcript, as its place jumped with each
  // row measured and each older window read in.
  const thumb = useRef<ChatThumbHandle>(null);
  const thumbOffset = useRef(0);
  const [entryPlaces] = useState(() => new EntryPlaces());
  const [lateEvents] = useState(() => new LateEvents());
  const [thumbWay] = useState(() => new ThumbWay());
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
    const header = shown.getFirstItemOffset();
    // The content by the app's own count, with the rows as they are laid out now.
    const high = header + shown.getChildContainerDimensions().height + end.foot();
    const now = Date.now();
    if (lateEvents.isLate(nativeEvent.contentSize.height - high, now)) return;
    const points = thumbWay.byPoints(
      now,
      () =>
        !snapshot.hasOlder &&
        rows.every((_, index) => shown.getLayout(index)?.isHeightMeasured === true),
    );
    const { start: startIndex, end: endIndex } = rowsAt(
      (row) => shown.getLayout(row),
      Math.min(rows.length, shown.props.data?.length ?? 0),
      shown.computeVisibleIndices().startIndex,
      offset - header,
      offset - header + view,
    );
    const first = shown.getLayout(startIndex);
    const last = shown.getLayout(endIndex);
    const top = header + (first?.y ?? 0);
    const counted: CountedRows = {
      rows,
      places: entryPlaces.of(snapshot.entries),
      entries: snapshot.entries.length,
    };
    // How far down its row each edge of the screen is (0 to 1), so the thumb moves with the text inside a tall row.
    const through = (layout: typeof first, from: number, at: number) =>
      layout === undefined || layout.height <= 0 ? 0 : (at - from) / layout.height;
    thumb.current.place(
      points
        ? pointPlace(offset, view, nativeEvent.contentSize.height)
        : thumbPlace({
            top: entryAt(counted, startIndex, through(first, top, offset)),
            bottom: entryAt(
              counted,
              endIndex,
              through(last, header + (last?.y ?? 0), offset + view),
            ),
            entries: snapshot.entries.length,
            olderEntries: older,
            atEnd: nativeEvent.contentSize.height - (offset + view) < 2,
            // The first row on screen too: right after a window is read in above, one scroll event still says 0 before
            // the list keeps its place.
            atTop: offset <= 0 && startIndex === 0 && !snapshot.hasOlder,
          }),
      offset - thumbOffset.current,
      view,
      nativeEvent.contentSize.height - view,
      {
        start: startIndex,
        end: endIndex,
        rows: rows.length,
        points: points ? 1 : 0,
        first_entry: rowEntry(counted, startIndex),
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
  useEffect(() => {
    if (!front) setMenuOpen(false);
  }, [front]);
  const rowNow = () => {
    const { rows: listed, elsewhere, older, persistent } = host.chats();
    return [...listed, ...persistent, ...elsewhere, ...older].find(
      (each) => each.id === chat.threadId,
    );
  };
  /** Its wake-ups are open, from that menu. */
  const [waking, setWaking] = useState<WakeUpsFor | null>(null);
  const row = menuOpen ? rowNow() : undefined;
  const runAction = (what: string, action: () => Promise<void>) => {
    action().then(
      () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success),
      (error: unknown) => Alert.alert(what, error instanceof Error ? error.message : String(error)),
    );
  };
  const menuItems: PopMenuItem[] =
    row === undefined
      ? []
      : chatActions(
          row,
          host.chats(),
          runAction,
          hasWakeUps(client) ? () => setWaking(row) : null,
          () => host.deleted(paneKey),
        ).map((action) => ({
          icon: action.icon,
          label: action.label,
          onPress: action.act,
          ...(action.destructive === true ? { destructive: true } : {}),
        }));
  const menuTitle =
    folder === null ? "This chat" : (folder.split("/").filter(Boolean).pop() ?? folder);
  // (The agents are new with each step of any of them, their ids only with another agent.)
  const idsBefore = useRef<readonly string[]>([]);
  const agentIds = useMemo(() => {
    const now = snapshot.agents.map((agent) => agent.id);
    idsBefore.current = keepSameList(idsBefore.current, now);
    return idsBefore.current;
  }, [snapshot.agents]);
  // This chat's Workbench threads that wait on you (amber, counted) or have news (an accent dot), on the Details button,
  // as the web's Workbench button shows them.
  // Only the two numbers are followed: the list is new with each thing any agent writes in any thread.
  const here = chat.threadId;
  const toAnswer = useToAnswer(client);
  const workWaiting = useThreads(client, (threads) => waitsIn(here, threads, toAnswer), sight);
  const workNew = useThreads(client, (threads) => newIn(here, threads) > 0, sight);
  const workLit = litOf(workWaiting > 0, workNew);
  // A tap on a file that a message brought opens it.
  const canFile = client.hasCapability("host.chat-folder");
  const openSent = useMemo(
    () => (canFile ? opensSent(chatFolder(client, here), host.openFile) : undefined),
    [client, here, canFile, host.openFile],
  );
  // A thread's id in a reply stands there as its name, which opens it (`nameThreadIds`, `ThreadLinks`).
  const openThread = useCallback(
    (thread: ThreadToOpen) => host.openThread(paneKey, thread),
    [host, paneKey],
  );
  const { names: threadNames, open: openLinkedThread } = useThreadLinks(client, openThread, sight);
  const detailsBadge = useMemo(
    () =>
      workLit === "waits"
        ? ({ kind: "waits", count: workWaiting } as const)
        : workLit === "news"
          ? ({ kind: "news" } as const)
          : null,
    [workLit, workWaiting],
  );
  const openHelper = useCallback((id: string) => host.openHelper(paneKey, id), [host, paneKey]);
  const agentLinks = useMemo(
    () => ({
      ids: agentIds,
      open: openHelper,
    }),
    [agentIds, openHelper],
  );
  const noticeActions = useMemo(
    () => ({
      dismiss: (id: number) => chat.closeNotice(id),
      shareUsed: (shareId: string) => chat.shareLinkUsed(shareId),
    }),
    [chat],
  );
  const wholeEntry = useCallback((entryId: string) => chat.wholeEntry(entryId), [chat]);
  const stopShell = useCallback((): void => {
    chat.stopShell().catch(() => undefined);
  }, [chat]);
  /** The chat's name: its menu, or its details while omp does not know the chat yet; reconnects while the link is down. */
  const pressName = useLatest(() => {
    if (reconnecting) client.reconnectNow();
    else if (rowNow() === undefined) showDetails(firstTab);
    else setMenuOpen(true);
  });
  const pressClose = useCallback(() => host.close(paneKey), [host, paneKey]);

  // What the parts below are handed stays the same from one piece of a reply to the next, so that only the transcript is
  // drawn for each: the box, the buttons over the chat and the details follow what they show themselves.
  const drawRow = useCallback(
    ({ item }: { readonly item: TranscriptRow }) => (
      <View style={atReadingWidth}>
        <RowView row={item} results={results} />
      </View>
    ),
    [results],
  );
  const [draft] = useState(() => host.draft(paneKey));
  const keepTyped = useCallback((text: string) => host.keepDraft(paneKey, text), [host, paneKey]);
  const pressDetails = useLatest(detailsButton);
  const shutDetails = useCallback(() => setDetails(null), []);
  const showQuestions = useCallback(() => showDetails("questions"), [showDetails]);
  const showTodos = useCallback(() => showDetails("progress"), [showDetails]);
  const showAgents = useCallback(() => showDetails("agents"), [showDetails]);
  const showAsks = useCallback(() => {
    if (chat.threadId !== null) host.openAsks(chat.threadId, "answer");
  }, [chat, host]);
  const pills = useCallback(
    (room: number) => (
      <ChatPills
        chat={chat}
        room={room}
        onAsks={showAsks}
        onTodos={showTodos}
        onAgents={showAgents}
      />
    ),
    [chat, showAsks, showTodos, showAgents],
  );

  /**
   * Rows above a reader who rests near the chat's end turned out so much shorter that the list stood lower than it now
   * goes. iOS puts it at its lowest place first and moves it up by the rows' difference after, twice as far as they went:
   * it is told where it belongs. (Under a finger it keeps its place, and a list held or at its end is taken there anyway.)
   */
  const putBack = () => {
    const shown = list.current;
    const { offset, view } = metrics.current;
    if (shown === null || view === 0 || following.current || hand.moves || held.held) return;
    const rowsEnd = shown.getFirstItemOffset() + shown.getChildContainerDimensions().height;
    const lowest = rowsEnd + end.foot() - view;
    if (offset <= lowest) return;
    (shown.getNativeScrollRef() as unknown as ScrollViewInstance | null)?.scrollTo({
      y: Math.max(0, Math.min(lowest, shown.getAbsoluteLastScrollOffset())),
      animated: false,
    });
  };
  // The list is handed the same functions from one draw to the next, and is drawn again only for what it shows
  // (`transcriptView`): each piece of a reply that changes no row drew the whole of it.
  const rowsLaidOut = useLatest((loaded: boolean) => {
    chat.noteDrawn(rows.length);
    undrawn.laidOut(list.current?.getDrawnStretch());
    if (loaded) stepDone("rows");
    else {
      reading.changed();
      held.laid();
      putBack();
    }
    swing.laid(end.left);
    pinEnd();
    wayToTop.laidOut();
    wayToEnd.laidOut();
    if (!loaded) return;
    laidOutAt.current = Date.now();
    setLaidOut(true);
  });
  const listLaidOut = useLatest(({ nativeEvent }: LayoutChangeEvent) => {
    resized({ view: nativeEvent.layout.height });
    widths.current.list = nativeEvent.layout.width;
    checkWidths("layout");
    held.laidOut();
  });
  // The rows' height changed (a row measured, a window read): the first row may be on screen now with nothing above it.
  const contentSized = useLatest((contentWidth: number, height: number) => {
    widths.current.content = contentWidth;
    contentHeight.current = height;
    // Opened where it was left, at its very first row, the list stands there and never scrolls: nothing told how far the
    // end is, and "Jump to latest" was missing (the simulator's run of 2026-12-26).
    const view = list.current?.getWindowSize().height ?? 0;
    if (view > 0 && metrics.current.view === 0 && !following.current) setAway(height > 2 * view);
    // Nor does a reply that is written on below a reader who stands still. Looked at a moment later: older messages that
    // land above make the content longer first, and move the reader's place after.
    awayLook.current ??= setTimeout(() => {
      awayLook.current = null;
      const shown = metrics.current;
      const below = contentHeight.current - (shown.offset + shown.view);
      if (shown.view > 0 && !following.current) setAway(below > shown.view);
    }, SETTLE_MS);
    resized({ content: height });
    checkWidths("content");
    held.laidOut();
    reading.changed();
    // The rows are taller than when `rowsLaidOut` asked for their end: it stayed a line below the screen as omp's next
    // message began (24 pt, Dec 24).
    if (metrics.current.view > 0 && height > metrics.current.offset + metrics.current.view + 1)
      pinEnd();
    fillList();
  });
  /** The way to the chat's top is over, and nothing told of its end. */
  const cameToTop = useLatest(() => {
    if (!hand.toTop) return;
    const { offset, content, view } = metrics.current;
    settledAt({
      contentOffset: { y: offset },
      contentSize: { height: content },
      layoutMeasurement: { height: view },
    });
  });
  const wayToTop = useMemo(
    () =>
      new WayToTop(
        () => list.current,
        (y, animated) => {
          swing.put("top");
          (list.current?.getNativeScrollRef() as unknown as ScrollViewInstance | null)?.scrollTo({
            y,
            animated,
          });
        },
        cameToTop,
      ),
    [swing, cameToTop],
  );
  useEffect(() => () => wayToTop.stops(), [wayToTop]);
  /** The reader takes the list: no place the app had in mind for it holds any more. */
  const taken = () => {
    wantedPlace.current = null;
    held.letGo();
    wayToTop.stops();
    wayToEnd.stops();
    reading.moves();
  };
  const clockTapped = useLatest(() => {
    taken();
    // The first message right under the top bar. Over it there is only the room for older ones, which come then.
    const goal = headHeight - topHeight;
    hand.tapsClock(goal);
    wayToTop.begins(goal);
  });
  const scrolled = useLatest(({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
    // Where the list is by its own count: iOS may still tell of the place from before rows above it were laid out.
    const stands = list.current?.getAbsoluteLastScrollOffset() ?? contentOffset.y;
    placeThumb(nativeEvent);
    // Until it stands where the chat was left (`placing`) the app takes the list there: no move of its own.
    if (!placing) {
      swing.moved(nativeEvent, hand.moves);
      end.scrolled(nativeEvent, hand.moves);
      const from = stands - (list.current?.getFirstItemOffset() ?? 0);
      undrawn.stands(
        { from, to: from + layoutMeasurement.height },
        list.current?.getChildContainerDimensions().height ?? 0,
        hand.moves ? "reader" : "app",
      );
      // (Not with an event from before the last rows were laid out: another one comes.)
      if (!hand.moves || hand.toTop) leaps.rests();
      else if (Math.abs(stands - contentOffset.y) <= 1) underFinger(contentOffset.y);
    }
    metrics.current = {
      offset: contentOffset.y,
      content: contentSize.height,
      view: layoutMeasurement.height,
    };
    contentHeight.current = contentSize.height;
    held.told(contentOffset.y);
    // The room above the first row, where the spinner is, is in view.
    reached.change({ top: stands < (list.current?.getFirstItemOffset() ?? 0) });
    const below = contentSize.height - (contentOffset.y + layoutMeasurement.height);
    setAway(below > layoutMeasurement.height);
  });
  const dragBegan = useLatest(() => {
    hand.pulls();
    taken();
    scrollFrames.began();
  });
  // A drag let go without a flick rests here; a flick rests at its momentum's end.
  const dragEnded = useLatest(({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (hand.letGo(nativeEvent)) settledAt(nativeEvent);
  });
  const momentumEnded = useLatest(({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (hand.momentumEnded(nativeEvent.contentOffset.y)) settledAt(nativeEvent);
  });
  // While older messages are left, a screen of room above the first one read: a finger dragging at the very top kept
  // FlashList from holding the reader's place as a window landed, and the text moved to the new rows (test iPhone,
  // 2026-12-09).
  const headHeight = topHeight + (snapshot.hasOlder ? windowHeight : 0);
  const { olderLoad } = snapshot;
  // The chat's first entry is shown: its beginning and the day, as the web's.
  const beginning =
    snapshot.hasOlder || snapshot.entries.length === 0
      ? null
      : beginningWords(snapshot.entries[0]?.timestamp);
  // Where the list starts: at the row the chat was left at when it is read already, else at its end. From the end the
  // list went back there at each of its first layouts and this screen to the place in between, up to 9,411 pt to and
  // fro, and the text showed only once they were done (Dec 26).
  const start = useMemo(() => {
    const place = startPlace.current;
    const at = place === null ? -1 : rowOfPlace(rows, place);
    return place === null || at < 0
      ? { at: rows.length > 0 ? rows.length - 1 : undefined, params: AT_END }
      : { at, params: { viewOffset: place.into } };
  }, [rows]);
  if (!laidOut && wantedPlace.current !== null && start.params !== AT_END) {
    startsThere.current = true;
    following.current = false;
  }
  const hidden = placing && !startsThere.current;
  useWaitProbe(client, "chat: the place it was left at", hidden && rows.length > 0, "chat");
  // A tap on the clock takes the list to its top, as everywhere in iOS; not while the details lie over it, whose × is
  // right under the clock (11,152 pt, Dec 23).
  const mayGo = useToTop();
  const goesToTop = front && details === null && mayGo;
  const transcriptView = useMemo(
    () => (
      <FlashList<TranscriptRow>
        // Every scroll view of the app sets this: with it on, iOS adds the safe area to the scroll bar's place, and a list
        // laid out while the screen is slid over by the chats drawer (84%) took the off-screen part as a right inset, so
        // its bar stayed 58 pt from the left edge (stray-bar traces, 2026-12-03; react-navigation#8452).
        automaticallyAdjustsScrollIndicatorInsets={false}
        showsVerticalScrollIndicator={false}
        ref={list}
        style={hidden ? styles.placing : undefined}
        // The side swipes run alongside its scroll and stop it when they take over.
        renderScrollComponent={TranscriptScroll}
        data={rows}
        keyExtractor={keyOfRow}
        getItemType={kindOfRow}
        renderItem={drawRow}
        // Another width: the list looks at once how wide it is now and lays its rows out for that, all in one picture with
        // the chat around it. By itself it heard of it from iOS, some pictures later.
        extraData={width}
        initialScrollIndex={start.at}
        initialScrollIndexParams={start.params}
        // The app takes it there (`ClockTap`).
        scrollsToTop={false}
        maintainVisibleContentPosition={FROM_THE_END}
        // Not while rows just read in settle (`landed`): the list still reads as at its start then, and windows were read
        // five in a row; the check after each load asks again.
        onStartReached={() => {
          if (!settling() && !hand.toTop) void chat.loadOlder();
        }}
        // Older messages load while the reader is still two screens below the top, so they are in before the reader gets
        // there; at FlashList's 0.2 of a screen the reader waited at the spinner for every window (2026-12-02).
        onStartReachedThreshold={2}
        // Earlier windows load while the first row is on screen (`fillList`); a list laid out at another width than the
        // window's is logged (`checkWidths`).
        viewabilityConfig={FIRST_ROW_SEEN}
        onViewableItemsChanged={fillList}
        onLayout={listLaidOut}
        onContentSizeChange={contentSized}
        onScroll={scrolled}
        // Every frame: the bounce at the end is seen while it runs (`pinEnd`).
        scrollEventThrottle={16}
        onScrollBeginDrag={dragBegan}
        onScrollEndDrag={dragEnded}
        onMomentumScrollEnd={momentumEnded}
        // Before each layout FlashList draws the room under its rows, after it the end.
        onWillCommitLayout={() => end.laidOut()}
        roomAtEnd={roomAtEnd}
        footHeight={end.foot}
        onCommitLayoutEffect={() => rowsLaidOut(false)}
        onLoad={() => rowsLaidOut(true)}
        ListHeaderComponent={
          <View style={{ paddingTop: headHeight }}>
            {olderLoad === "loading" ? (
              <ActivityIndicator style={styles.older} color={colors.muted} />
            ) : olderLoad === "failed" ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => void chat.loadOlder()}
                style={styles.older}
              >
                <Text style={styles.problem}>Could not load older messages. Tap to try again.</Text>
              </Pressable>
            ) : beginning === null ? null : (
              <Text style={styles.beginning}>{beginning}</Text>
            )}
          </View>
        }
        ListFooterComponent={<ListFoot end={end} onDrawn={pinEnd} />}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
      />
    ),
    [
      chat,
      rows,
      width,
      start,
      hidden,
      headHeight,
      olderLoad,
      beginning,
      end,
      roomAtEnd,
      pinEnd,
      drawRow,
      settling,
      hand,
      fillList,
      listLaidOut,
      contentSized,
      scrolled,
      dragBegan,
      dragEnded,
      momentumEnded,
      rowsLaidOut,
    ],
  );

  return (
    <SelectTextContext.Provider value={setSelecting}>
      <LinkPlace client={client} folder={folder} onOpenFile={host.openFile}>
        <SentPlace.Provider value={openSent}>
          <ChatWaits
            client={client}
            sight={sight}
            reached={reached}
            opening={
              opening ? (rows.length === 0 ? "first" : snapshot.landed ? null : "newest") : null
            }
            nothingNew={snapshot.landed === 0 && !snapshot.working && snapshot.stream === null}
            // (Whether anything asked for them yet or not: the reader waits all the same.)
            older={snapshot.hasOlder && olderLoad !== "failed"}
          />
          <ThreadLinks onOpenThread={openLinkedThread} onOpenChat={host.openChat}>
            <ThreadNamesContext.Provider value={threadNames}>
              <EditContext.Provider value={canEdit ? edit : null}>
                <FailureContext.Provider value={failureActions}>
                  <ShellStopContext.Provider value={stopShell}>
                    <NoticeActionsContext.Provider value={noticeActions}>
                      <AgentsContext.Provider value={agentLinks}>
                        <WholeStepContext.Provider value={chat.wholeStep}>
                          <WholeEntryContext.Provider value={wholeEntry}>
                            <ReaderToggleContext.Provider value={readerToggled}>
                              <GrewContext.Provider value={grew}>
                                <SightContext.Provider value={sight}>
                                  <ClockTap on={goesToTop} onTap={clockTapped} />
                                  {/* The list and the box move up with the keyboard; the box stays right above it. */}
                                  <Animated.View style={[styles.screen, keyboardRoom.screenStyle]}>
                                    <View style={styles.listArea}>
                                      <BoxEdgeContext.Provider value={boxEdge}>
                                        <PanelSwipeContext.Provider value={panel.openSwipe}>
                                          <GestureDetector gesture={panel.openSwipe}>
                                            <View style={styles.swipeArea}>
                                              {problem !== null && rows.length === 0 ? (
                                                <Animated.View style={[styles.center, middle]}>
                                                  <Text style={styles.problem}>{problem}</Text>
                                                  <Pressable
                                                    accessibilityRole="button"
                                                    onPress={retry}
                                                    hitSlop={10}
                                                  >
                                                    <Text style={styles.retry}>Retry</Text>
                                                  </Pressable>
                                                </Animated.View>
                                              ) : snapshot.phase === "connecting" &&
                                                rows.length === 0 &&
                                                target.kind === "existing" ? (
                                                <Animated.View style={[styles.center, middle]}>
                                                  <ActivityIndicator color={colors.muted} />
                                                </Animated.View>
                                              ) : nothingSaid ? (
                                                <Animated.View style={[styles.center, middle]}>
                                                  <Text style={styles.hello}>
                                                    What do you want to work on?
                                                  </Text>
                                                </Animated.View>
                                              ) : (
                                                transcriptView
                                              )}
                                            </View>
                                          </GestureDetector>
                                        </PanelSwipeContext.Provider>
                                      </BoxEdgeContext.Provider>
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
                                            void Haptics.impactAsync(
                                              Haptics.ImpactFeedbackStyle.Light,
                                            );
                                            toLatest();
                                            reading.moves();
                                            wayToEnd.begins();
                                          }}
                                          style={[styles.jump, { bottom: boxHeight + 10 }]}
                                        >
                                          <Glass style={styles.jumpGlass}>
                                            <Icon name="arrow.down" size={16} />
                                          </Glass>
                                        </Pressable>
                                      ) : null}
                                      {/* The details over the chat have their own. */}
                                      {details === null ? <KeyboardKey bottom={boxHeight} /> : null}
                                      {details === null && rows.at(-1)?.kind === "failure" ? (
                                        <KeyOverRow onRoom={keyTakes} />
                                      ) : null}
                                      {/* After the list: a BlurView drawn before the content it covers does not blur it (expo-blur). The
              frosted fade under the status bar and the top buttons keeps the clock readable over the transcript. */}
                                      {several ? (
                                        <PaneHead
                                          words={
                                            reconnecting
                                              ? `${status ?? ""} Tap to retry`
                                              : (status ?? title)
                                          }
                                          title={title}
                                          front={front}
                                          badge={detailsBadge}
                                          onChats={listButton ? host.showChats : null}
                                          onName={pressName}
                                          onDetails={pressDetails}
                                          onClose={pressClose}
                                        />
                                      ) : (
                                        <ChatTop
                                          client={client}
                                          title={title}
                                          status={status}
                                          reconnecting={reconnecting}
                                          front={front}
                                          wide={wide}
                                          listButton={listButton}
                                          badge={detailsBadge}
                                          onChats={host.showChats}
                                          onName={pressName}
                                          onDetails={pressDetails}
                                          onNew={host.newChat}
                                        />
                                      )}
                                      <BoxSizedContext.Provider value={measuresBox}>
                                        <View
                                          style={[styles.bottom, { left: gutter, right: gutter }]}
                                          pointerEvents="box-none"
                                          ref={boxView}
                                          onLayout={({ nativeEvent }) => {
                                            // (What the chat opened with is told of only now, without its text's height.)
                                            const { height } = nativeEvent.layout;
                                            const began =
                                              Math.abs(height - (boxBegan.current ?? 0)) < 1;
                                            boxBegan.current = 0;
                                            if (!began) boxIs(height);
                                          }}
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
                                              client={client}
                                              chat={chat.threadId ?? ""}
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
                                          <SignInSoonStrip
                                            chat={chat}
                                            provider={snapshot.model?.provider}
                                            hidden={
                                              snapshot.requests.length > 0 ||
                                              snapshot.proposal !== null ||
                                              lacks.has("signIn")
                                            }
                                          />
                                          {asksProgram && programs.length > 0 ? (
                                            <TourTarget name={tourName("runs-on", front)}>
                                              <RunsOnChoice
                                                chat={chat}
                                                onPick={(program) =>
                                                  host.runOn(paneKey, {
                                                    program,
                                                    persistent: chat.beginsPersistent,
                                                  })
                                                }
                                              />
                                            </TourTarget>
                                          ) : null}
                                          {asksKind ? (
                                            <TourTarget name={tourName("new-chat-kind", front)}>
                                              <NewChatKind chat={chat} />
                                            </TourTarget>
                                          ) : null}
                                          <TourTarget name={tourName("message-box", front)}>
                                            <Composer
                                              client={client}
                                              chat={chat}
                                              title={title}
                                              working={snapshot.working}
                                              stoppable={snapshot.activity !== null}
                                              queue={snapshot.queue}
                                              going={snapshot.going}
                                              stopping={snapshot.stopping}
                                              draft={draft}
                                              onDraft={keepTyped}
                                              onSending={sending}
                                              model={snapshot.model}
                                              thinking={snapshot.thinkingLevel}
                                              planMode={snapshot.planMode}
                                              mention={mention}
                                              modelsAsked={modelsAsked}
                                              pausedAt={snapshot.pausedAt}
                                              sent={sent}
                                              onBtw={showQuestions}
                                              onRoles={host.openRoles}
                                              onSignIn={
                                                lacks.has("signIn") ? undefined : openSignIn
                                              }
                                              gutter={gutter}
                                              panelHeight={boxPanel}
                                              startsTaller={startsTaller}
                                              pills={pills}
                                            />
                                          </TourTarget>
                                        </View>
                                      </BoxSizedContext.Provider>
                                    </View>
                                  </Animated.View>
                                </SightContext.Provider>
                              </GrewContext.Provider>
                            </ReaderToggleContext.Provider>
                          </WholeEntryContext.Provider>
                        </WholeStepContext.Provider>
                      </AgentsContext.Provider>
                    </NoticeActionsContext.Provider>
                  </ShellStopContext.Provider>
                </FailureContext.Provider>
              </EditContext.Provider>
              {wide ? null : (
                <RightPanel
                  state={panel}
                  open={details !== null}
                  onClose={shutDetails}
                  onCovers={underDetails}
                  closeLabel="Back to the chat"
                >
                  <SightContext.Provider value={paneSight}>
                    <DetailsPanel
                      client={client}
                      chat={chat}
                      threadId={here}
                      folder={folder}
                      tab={details ?? firstTab}
                      onTab={setDetails}
                      onClose={shutDetails}
                      onOpenThread={openThread}
                      onAsks={host.openAsks}
                      onOpenFile={host.openFile}
                      onOpenChat={host.openChat}
                      onOpenHelper={openHelper}
                    />
                  </SightContext.Provider>
                </RightPanel>
              )}
              <PopMenu
                open={menuOpen}
                top={insets.top + (several ? CHAT_HEAD + 4 : 54)}
                title={menuTitle}
                items={menuItems}
                onClose={() => setMenuOpen(false)}
              />
              <WakeUpsSheet client={client} chat={waking} onClose={() => setWaking(null)} />
              {/* Select Text: the message in a sheet of its own, its text selectable by the system. */}
              <Sheet visible={selecting !== null} onClose={() => setSelecting(null)}>
                <SheetHead
                  title="Select text"
                  right={{ label: "Done", onPress: () => setSelecting(null) }}
                />
                <ScrollView
                  automaticallyAdjustsScrollIndicatorInsets={false}
                  contentContainerStyle={styles.sheetBody}
                >
                  <Text selectable style={styles.sheetText}>
                    {selecting ?? ""}
                  </Text>
                </ScrollView>
              </Sheet>
            </ThreadNamesContext.Provider>
          </ThreadLinks>
        </SentPlace.Provider>
      </LinkPlace>
    </SelectTextContext.Provider>
  );
});

/** The list's foot (`EndSpace`); a part of its own, so its new height draws nothing else. */
function ListFoot({ end, onDrawn }: { end: EndSpace; onDrawn: () => void }) {
  const height = useSyncExternalStore(end.subscribe, end.foot);
  // The end in view before its new height shows: apart, the lines would go down and up again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new height is the cue
  useLayoutEffect(onDrawn, [height]);
  return <View style={{ height }} />;
}

/** The waits of a chat its person looks at, told as they end; a part of its own, so nothing is drawn for them. */
function ChatWaits({
  client,
  sight,
  reached,
  opening,
  nothingNew,
  older,
}: {
  client: AppClient;
  sight: Sight;
  reached: Held<{ readonly top: boolean }>;
  /** The chat is being opened, with nothing on the screen yet or with what the phone kept of it, until what came since shows. */
  opening: "first" | "newest" | null;
  /** Nothing came since, in the file or as a reply being written: nobody waits for that. */
  nothingNew: boolean;
  /** There are older messages, and they may still come. */
  older: boolean;
}) {
  const seen = useInSight(sight);
  const { top } = useSyncExternalStore(reached.subscribe, reached.getSnapshot);
  useWaitProbe(client, "chat: first messages", seen && opening === "first", "chat");
  useWaitProbe(client, "chat: newest messages", seen && opening === "newest", "chat", nothingNew);
  useWaitProbe(client, "chat: older messages", seen && top && older, "chat");
  return null;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  listArea: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: CENTER_PADDING },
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
  swipeArea: { flex: 1 },
  placing: { opacity: 0 },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0 },
  jump: { position: "absolute", alignSelf: "center" },
  jumpGlass: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  sheetBody: { padding: 16, paddingBottom: 40 },
  sheetText: { color: colors.text, fontSize: 17, lineHeight: 25 },
});
