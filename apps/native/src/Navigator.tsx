/**
 * The paired app, laid out as the ChatGPT, Claude and Notion apps are: it opens into a chat (the newest), the chats are
 * in a drawer from the left (☰, or a swipe right anywhere on the chat; a swipe left anywhere closes it), and Workbench
 * and its threads are pushed over the chat (iOS's own navigation: a swipe right anywhere goes back). Code blocks and
 * tables scroll sideways under a finger that starts inside them, and give way to these swipes at their left edge
 * (react-native-enriched-markdown's scroll view).
 *
 * A window of 700 pt and more has columns instead, as the web app's (`layout.ts`; an iPad, by its width and not by its
 * name): the chat list at the left, up to three chats side by side (`chatPanes.ts`), and the details of the one in front
 * at the right (`SidePanel`). Both side columns stay beside what is pushed over the chats. The drawer and its swipes are
 * then out of use; everything else is the same.
 */
import type { AppClient, ConnectionState } from "@omp-app/client";
import {
  type FolderPath,
  type ThreadId,
  type WorkspaceRelativePath,
  type WorkThreadSummary,
  WorkThreadsPort,
} from "@omp-app/contracts";
import { createDrawerNavigator, type DrawerNavigationOptions } from "@react-navigation/drawer";
import {
  CommonActions,
  createNavigationContainerRef,
  DarkTheme,
  DrawerActions,
  getFocusedRouteNameFromRoute,
  NavigationContainer,
  StackActions,
} from "@react-navigation/native";
import {
  createNativeStackNavigator,
  type NativeStackNavigationProp,
} from "@react-navigation/native-stack";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Linking,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { forgetNewChatDraft } from "../../ui/src/chat/drafts";
import { useDashboardWaiting } from "../../ui/src/dashboard/waiting";
import { follow } from "../../ui/src/follow";
import { baseName, parentOf } from "../../ui/src/panels/files/names";
import { setThreadKeep } from "../../ui/src/panels/workbench/threads";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { useRunningChats } from "../../ui/src/sidebar/useRunningChats";
import { Glance } from "../modules/glance";
import { stepDone } from "./appTimes";
import { startBackgroundCheck } from "./backgroundCheck";
import { boxAttachments } from "./boxAttachments";
import { ChatDrawer, SlidingChats } from "./ChatDrawer";
import type { ChatHost } from "./ChatScreen";
import { ChatWindow } from "./ChatWindow";
import { type ColumnLine, ColumnLines } from "./ColumnLines";
import { chatOfLink, threadOfLink } from "./chatLink";
import {
  type ChatPane,
  chatPanes,
  folderOf,
  freeHome,
  frontPane,
  keptOf,
  NO_CHATS,
  type OpenedChat,
  restored,
  shownPanes,
} from "./chatPanes";
import type { ChatRow } from "./chatRows";
import { DashboardScreen } from "./DashboardScreen";
import { lastDetailsTab, rememberDetailsTab } from "./detailsTab";
import { crumb } from "./diagnostics";
import { FileScreen } from "./FileScreen";
import { FilesScreen } from "./FilesScreen";
import { goInFiles } from "./filesPlace";
import type { Place } from "./goTo";
import { InboxBanner, useBannerNews } from "./InboxBanner";
import { useInboxFeed } from "./inboxFeed";
import { KeyboardArea } from "./KeyboardArea";
import { keepLayout, keptLayout, listOpen, withList, withPanel } from "./keptLayout";
import { columnsChanged } from "./laidOut";
import { lastChats, rememberChats } from "./lastChat";
import {
  CHAT_MIN,
  chatWidths,
  columnsFor,
  draggedWidths,
  gutterOf,
  type LayoutAsk,
  madeRoom,
  PANEL_MAX,
  PANEL_MIN,
  panelWidthWithin,
} from "./layout";
import { PairPrompt } from "./PairPrompt";
import { paced } from "./paced";
import type { DetailsTab } from "./panelTabs";
import { type PanePlace, PanePlaceContext } from "./panePlace";
import { QuestionRound } from "./QuestionRound";
import { SettingsScreen } from "./SettingsScreen";
import { SidePanel } from "./SidePanel";
import { AppScreen } from "./settings/AppScreen";
import { RoleScreen } from "./settings/models/RoleScreen";
import { RolesScreen } from "./settings/models/RolesScreen";
import { SettingsTabScreen } from "./settings/SettingsTabScreen";
import { WhatsNewAtLaunch } from "./settings/WhatsNewSheet";
import { SCROLL_FIRST } from "./sideSwipe";
import {
  SideSwipeProvider,
  sideRule,
  useSideSwipeScrollState,
  useSwipeTrack,
} from "./sideSwipeScroll";
import { smoothScreen } from "./smoothness";
import { ThreadScreen } from "./ThreadScreen";
import { colors } from "./theme";
import { takeReopenLook } from "./themeBoot";
import { phoneThreadKeep } from "./threadKeep";
import { TourProvider } from "./tours/TourOverlay";
import { TourTarget } from "./tours/targets";
import { UpdateBanner } from "./UpdateBanner";
import { useChatList } from "./useChatList";
import { VoiceHost } from "./VoiceControls";
import { WorkbenchScreen } from "./WorkbenchScreen";

/** How often the widget and watch read Workbench again while it changes (each read is a connection of their own). */
const GLANCE_EVERY_MS = 2 * 60_000;

// The threads a chat read ahead are kept on the phone between launches (`preloadOpenThreads`).
setThreadKeep(phoneThreadKeep);

type Screens = {
  Chat: undefined;
  Workbench: { readonly chatId: ThreadId; readonly folder: FolderPath | null };
  Thread: {
    readonly id: WorkThreadSummary["id"];
    readonly title: string;
    /** The chat the Workbench was opened from; null from the dashboard. */
    readonly chatId: ThreadId | null;
    /** The folder of the chat the Workbench was opened from. */
    readonly folder: FolderPath | null;
  };
  File: { readonly folder: FolderPath; readonly path: WorkspaceRelativePath };
  Files: { readonly folder: FolderPath; readonly dir: string };
  Dashboard: DrawerOpened;
  /** Every question that waits, one at a time, over everything. */
  Questions: undefined;
  Settings: DrawerOpened;
  SettingsTab: { readonly tabId: string; readonly title: string };
  /** Opened at one of its sections when a search found it; `back`: what it was opened over, when not the settings. */
  SettingsApp:
    | { readonly section?: string; readonly back?: string; readonly fromDrawer?: true }
    | undefined;
  SettingsRoles: undefined;
  SettingsRole: { readonly roleId: string; readonly title: string };
};

/**
 * A screen the chats drawer opens: it is there at once, under the drawer as it slides shut, so the reader sees one
 * motion; pushed with its slide as well, two screens moved in two directions at once (owner's phone, 2026-12-02). Once
 * it is shown the flag goes, so going back slides as any screen does.
 */
type DrawerOpened = { readonly fromDrawer?: true } | undefined;

/** The page one of the app's places is, opened from the chat list. */
function pageOf(place: Exclude<Place, { readonly to: "panel" }>) {
  return place.to === "SettingsApp"
    ? ([place.to, { section: place.section, back: "Chat", fromDrawer: true }] as const)
    : ([place.to, { fromDrawer: true }] as const);
}

function drawerOpenedOptions(route: { readonly params?: DrawerOpened }) {
  return {
    animation: route.params?.fromDrawer === true ? ("none" as const) : ("default" as const),
  };
}

function drawerOpenedListeners({
  navigation,
  route,
}: {
  readonly navigation: { setParams(params: { fromDrawer: undefined }): void };
  readonly route: { readonly params?: DrawerOpened };
}) {
  return {
    transitionEnd: () => {
      if (route.params?.fromDrawer === true) navigation.setParams({ fromDrawer: undefined });
    },
  };
}

/** The drawer's swipe, as its `configureGestureHandler` takes it. */
type DrawerPan = Parameters<NonNullable<DrawerNavigationOptions["configureGestureHandler"]>>[0];

const Drawer = createDrawerNavigator();
const Stack = createNativeStackNavigator<Screens>();

const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.background,
    card: colors.background,
    text: colors.text,
    border: colors.border,
    primary: colors.accent,
  },
};

/** The id of the line at the side panel's edge (`ColumnLines`); a line between two chats has its place in the row. */
const PANEL_LINE = "panel";
/** Under a page over the chats only the side panel's edge can be dragged. */
const panelLine = (lines: readonly ColumnLine[]): readonly ColumnLine[] =>
  lines.filter((line) => line.id === PANEL_LINE);

/** What the chats' screen is given to push pages over itself. */
type ChatsNavigation = NativeStackNavigationProp<Screens, "Chat">;

const STATE_WORDS: Record<Exclude<ConnectionState, "open">, string> = {
  connecting: "Connecting…",
  reconnecting: "Reconnecting…",
  closed: "Not connected",
};

/** A listed chat as the screen opens it, with its folder: its file's, another folder it runs in, or the list's. */
function existing(row: ChatRow, listFolder: FolderPath | null): OpenedChat {
  return {
    key: row.id,
    target: {
      kind: "existing",
      threadId: row.id,
      folder: row.file?.folder ?? row.elsewhere ?? listFolder,
      sessionFile: row.file?.sessionFile ?? null,
    },
    threadId: row.id,
  };
}

/** The chat that changed last (one working now counts as now). */
function newest(rows: readonly ChatRow[]): ChatRow | undefined {
  return rows.reduce<ChatRow | undefined>((best, row) => {
    if (best === undefined) return row;
    return (row.updatedAt ?? "9") > (best.updatedAt ?? "9") ? row : best;
  }, undefined);
}

/**
 * `calls` as one object that never changes, each call running the newest one: what is given it (a chat's screen) is not
 * drawn again because the app around it was.
 */
function useSteady<Calls extends object>(calls: Calls): Calls {
  const latest = useRef(calls);
  latest.current = calls;
  const [steady] = useState(
    () =>
      Object.fromEntries(
        Object.keys(calls).map((name) => [
          name,
          (...given: unknown[]) =>
            (latest.current as Record<string, (...all: unknown[]) => unknown>)[name]?.(...given),
        ]),
      ) as Calls,
  );
  return steady;
}

export function Navigator({
  client,
  state,
  problem,
  origin,
  onForget,
}: {
  client: AppClient;
  state: ConnectionState;
  problem: string | null;
  /** The paired server's address (Settings → App → Server). */
  origin: string;
  onForget: () => void;
}) {
  const list = useChatList(client);
  const waiting = useDashboardWaiting(client);
  const { width } = useWindowDimensions();
  // While the chats list is shut its swipe takes only moves to the right, so a swipe left on the chat reaches the
  // details panel on the right (`RightPanel`); open, it takes both ways (a swipe left shuts it). Shut, it decides as
  // `sideRule` does, alongside the transcript's scroll (`sideSwipeScroll.tsx`): by the touch's whole path, and a clear
  // sideways run takes over a scroll already going (a wide code block still scrolls sideways first: its scroll view starts
  // on a sideways move). Open, it starts after 30 pt, so a chat row's own swipe (Pin, Delete) comes first, and gives up
  // once the touch is a scroll (`SCROLL_FIRST`): React Navigation's own limit, 5 pt up or down, ended most swipes.
  const drawerTrack = useSwipeTrack();
  const [drawerOpen, setDrawerOpen] = useState(false);
  // The chat's details panel is open: its own swipe right shuts it, and the chats list's swipe waits (`ChatScreen`).
  const [detailsOpen, setDetailsOpen] = useState(false);
  // The drawer makes its pan again whenever an option it is made from changes (open or shut, `swipeEnabled` as the
  // details panel opens, `swipeEdgeWidth`): the transcript renders again with the new one.
  const side = useSideSwipeScrollState(`${drawerOpen}|${detailsOpen}|${width}`);
  const rightwardOnly = useCallback(
    (gesture: DrawerPan) => {
      const pan = drawerOpen
        ? gesture.activeOffsetX([-30, 30]).failOffsetY(SCROLL_FIRST)
        : sideRule(gesture, 1, side.taken, drawerTrack);
      // Kept for the transcript's scroll, which names it as a gesture to run alongside (`sideSwipeScroll.tsx`).
      side.drawerPan.current = pan;
      return pan;
    },
    [drawerOpen, side, drawerTrack],
  );
  // The open chats: one on a phone. `current` is the one in front.
  const [chats, act] = useReducer(chatPanes, NO_CHATS);
  const current = frontPane(chats);
  // The window's own width, as laid out: beside another app it is not the screen's.
  const [windowWidth, setWindowWidth] = useState(width);
  const [layout, setLayout] = useState(keptLayout);
  useEffect(() => keepLayout(layout), [layout]);
  const ask: LayoutAsk = {
    width: windowWidth,
    chats: chats.panes.length,
    list: listOpen(layout, windowWidth),
    panel: layout.panel,
    newest: layout.newest,
    panelWidth: layout.panelWidth,
  };
  const columns = columnsFor(ask);
  const { wide } = columns;
  // The side panel's tab, the one it was left on; and a subagent a chat asked it to show.
  const [panelTab, setPanelTab] = useState<DetailsTab>(() => lastDetailsTab() ?? "progress");
  const [agentAsk, setAgentAsk] = useState<{
    readonly key: string;
    readonly ask: { readonly id: string; readonly at: number };
  } | null>(null);
  useWaitProbe(client, "app: the first chat", current === null && list.problem === null, "chat");
  // The inbox follows every running chat; the one on screen (in front) is the one being looked at. Another chat that
  // starts waiting for you, or ends its turn, also shows a banner while the app is open.
  const banner = useBannerNews();
  const running = useRunningChats(client);
  useInboxFeed(client, running, current?.threadId ?? null, banner.tell);
  // The chats shown last (`lastChat.ts`), read once at launch; then each chat shown, once it has its id.
  const [saved] = useState(lastChats);
  // A chat the list doesn't hold may still run (a new chat's first reply): the running list comes a moment later.
  const [runningWaited, setRunningWaited] = useState(false);
  useEffect(() => {
    const kept = keptOf(chats);
    if (kept !== null) rememberChats(kept);
  }, [chats]);
  // Notifications while the app is not open (iOS lets the app check now and then), unless Bark brings them.
  useEffect(() => {
    startBackgroundCheck().catch(() => undefined);
  }, []);
  const nav = useRef(createNavigationContainerRef()).current;
  const made = useRef(0);
  // What is typed in each chat's box, by the screen's key: kept while the person looks at other chats.
  const drafts = useRef(new Map<string, string>()).current;
  const status =
    state === "open" ? null : `${STATE_WORDS[state]}${problem === null ? "" : ` ${problem}`}`;

  /** The chats' own screen, for what is pushed over it and to come back to it; and whether it is the one on show. */
  const chatsRoute = useRef<ChatsNavigation | null>(null);
  const [onChats, setOnChats] = useState(true);

  /**
   * A chat by its id (a thread's chat, a link to one, the dashboard's): its row when the list has it, else in `folder`
   * when known, else in the one it runs in; else the chat itself asks for it as it opens (`NativeChat.folder`).
   */
  function chatOf(threadId: ThreadId, folder: FolderPath | null = null): OpenedChat {
    const row = [...list.rows, ...list.elsewhere].find((each) => each.id === threadId);
    return row !== undefined
      ? existing(row, list.folder)
      : {
          key: threadId,
          target: {
            kind: "existing",
            threadId,
            folder: folder ?? running.find((each) => each.threadId === threadId)?.folder ?? null,
          },
          threadId,
        };
  }
  function openRow(row: ChatRow): void {
    act({ type: "open", chat: existing(row, list.folder) });
  }
  function openChat(threadId: ThreadId, folder: FolderPath | null = null): void {
    act({ type: "open", chat: chatOf(threadId, folder) });
  }
  /** A chat in a window of its own beside the others; the list, then the panel, step aside where that takes their room. */
  function openBeside(row: ChatRow): void {
    act({ type: "beside", chat: existing(row, list.folder) });
    const room = madeRoom({ ...ask, chats: ask.chats + 1 });
    if (room.list !== ask.list) setLayout((was) => withList(was, windowWidth, room.list));
    if (room.panel !== ask.panel) setLayout((was) => withPanel(was, room.panel));
  }
  /** A new chat in the list's folder; its text is kept under `home` until it has an id. */
  function newChat(folder: FolderPath, home: string): OpenedChat {
    made.current += 1;
    return {
      key: `new-${made.current}`,
      target: { kind: "new", folder, home },
      threadId: null,
    };
  }
  /** A new chat in the window in front. */
  function startNew(): void {
    if (list.folder === null) return;
    act({ type: "open", chat: newChat(list.folder, freeHome(chats, current?.key ?? null)) });
  }
  /** In a wide window: back from what is pushed over the chats. */
  function toChats(): void {
    if (!onChats) chatsRoute.current?.popToTop();
  }
  /** A page over the chats; in a wide window the side panel beside it can open the next one, in the place of the first. */
  function over(...page: Parameters<ChatsNavigation["push"]>): void {
    const top = nav.getCurrentRoute() as { readonly name?: string } | undefined;
    if (wide && top?.name === page[0]) nav.dispatch(StackActions.replace(page[0], page[1]));
    else if (onChats) chatsRoute.current?.push(...page);
    else nav.dispatch(StackActions.push(page[0], page[1]));
  }
  /** Which chat was touched last, and which was in front before that: a chat's button can tell whether it was. */
  const touched = useRef<{ readonly key: string; readonly before: string | null } | null>(null);
  const touch = useCallback((key: string) => {
    touched.current = { key, before: frontKey.current };
    act({ type: "front", key });
  }, []);
  const frontKey = useRef<string | null>(null);
  frontKey.current = current?.key ?? null;

  const host = useSteady<ChatHost>({
    showChats: () => {
      if (wide) setLayout((was) => withList(was, windowWidth, true));
      else nav.dispatch(DrawerActions.openDrawer());
    },
    newChat: startNew,
    close: (key) => {
      const pane = chats.panes.find((each) => each.key === key);
      act({ type: "close", key });
      drafts.delete(key);
      // As on the web: a new chat's text (and what is attached) goes with its window, kept only for a start that opens the same one.
      if (pane?.target.kind === "new" && pane.target.home !== undefined) {
        void forgetNewChatDraft(pane.target.home);
        boxAttachments.change(pane.target.home, () => []);
      }
    },
    named: (key, threadId) => act({ type: "named", key, threadId }),
    inFolder: (key, folder) => act({ type: "folder", key, folder }),
    lost: (key) => {
      const target = chats.panes.find((each) => each.key === key)?.target;
      if (target?.kind !== "new") return;
      // The same name: what the lost one had on its way waits under it (`NativeChat`).
      const next = newChat(target.folder, target.home ?? freeHome(chats, key));
      const text = drafts.get(key);
      if (text !== undefined) drafts.set(next.key, text);
      act({ type: "replace", key, chat: next });
    },
    deleted: (key) => {
      if (chats.panes.length > 1) act({ type: "close", key });
      else startNew();
    },
    openFile: (folder, path) => {
      // In a wide window a file of this chat's folder opens beside the chat, under the folder's list.
      if (wide && current !== null && folderOf(current) === folder) {
        goInFiles(folder, { dir: parentOf(path), open: path });
        setPanelTab("files");
        setLayout((was) => withPanel(was, true));
      } else over("File", { folder, path });
    },
    openThread: (key, thread) => {
      const pane = chats.panes.find((each) => each.key === key) ?? current;
      over("Thread", {
        id: thread.id,
        title: thread.title,
        chatId: pane?.threadId ?? null,
        folder: pane == null ? null : folderOf(pane),
      });
    },
    openChat: (threadId) => showChat(threadId),
    openRoles: () => over("SettingsRoles", undefined),
    draft: (key) => drafts.get(key) ?? "",
    keepDraft: (key, text) => {
      if (text === "") drafts.delete(key);
      else drafts.set(key, text);
    },
    chats: () => list,
    detailsOver: setDetailsOpen,
    showPanel: (key, { tab, agent, toggle }) => {
      const wasFront = touched.current?.key === key ? touched.current.before === key : true;
      act({ type: "front", key });
      if (toggle === true && columns.panel > 0) {
        // The button of a chat behind brings that chat's details; the button of the one in front shuts them.
        if (wasFront) setLayout((was) => withPanel(was, false));
        return;
      }
      setPanelTab(tab);
      if (agent !== undefined) setAgentAsk({ key, ask: { id: agent, at: Date.now() } });
      setLayout((was) => withPanel(was, true));
    },
  });
  useEffect(() => {
    if (columns.panel > 0) rememberDetailsTab(panelTab);
  }, [columns.panel, panelTab]);

  /** A chat on screen from outside the chat list (a banner, a notification's link): the list closes, back to the chat. */
  function showChat(threadId: ThreadId): void {
    openChat(threadId);
    if (!nav.isReady()) return;
    if (wide) {
      toChats();
      return;
    }
    nav.dispatch(DrawerActions.closeDrawer());
    // Back to it: a second one over the questions (`QuestionRound`) came as their sheet, with the chat list under it.
    (nav.navigate as (route: string, params: object) => void)("Main", {
      screen: "Chat",
      pop: true,
    });
  }
  // A notification through Bark opens `ompapp-native://chat/<id>`, the widget `ompapp-native://thread/<id>?chat=<id>`:
  // at launch, or while the app runs. A thread opens over its chat.
  const fromLink = useRef<(url: string | null) => void>(() => {});
  fromLink.current = (url) => {
    const threadId = url === null ? null : chatOfLink(url);
    if (threadId !== null) return showChat(threadId);
    const thread = url === null ? null : threadOfLink(url);
    if (thread === null) return;
    if (thread.chat !== null) showChat(thread.chat);
    if (!nav.isReady()) return;
    // A page over the questions would have no way back.
    if (chatsRoute.current?.getState().routes.some(({ name }) => name === "Questions")) toChats();
    nav.dispatch(DrawerActions.closeDrawer());
    (nav.navigate as (route: string, params: object) => void)("Main", {
      screen: "Thread",
      params: {
        id: thread.thread,
        title: "",
        chatId: thread.chat,
        folder: thread.chat === null ? null : chatOf(thread.chat).target.folder,
      },
    });
  };
  useEffect(() => {
    void Linking.getInitialURL().then((url) => fromLink.current(url ?? null));
    const watch = Linking.addEventListener("url", ({ url }) => fromLink.current(url));
    return () => watch.remove();
  }, []);
  // The widget and the watch follow Workbench while the app is open (their native side reads it from the server, over
  // a connection of its own): at most once every 2 minutes, so a busy Workbench does not fill a thin link (`paced`).
  useEffect(() => {
    const glance = paced(() => Glance.refresh(), GLANCE_EVERY_MS);
    const stop = follow(client.subscribe(WorkThreadsPort, "changed"), glance.poke);
    return () => {
      stop();
      glance.stop();
    };
  }, [client]);

  // The app opens into the chat it showed last while the server still has it (listed, or running: a new chat has no
  // row until its first reply ends), else the newest chat, or a new one in a folder with none.
  const { loaded, rows, folder } = list;
  useEffect(() => {
    if (loaded) stepDone("list");
  }, [loaded]);
  useEffect(() => {
    if (!loaded || saved === null) return;
    const timer = setTimeout(() => setRunningWaited(true), 1_500);
    return () => clearTimeout(timer);
  }, [loaded, saved]);
  useEffect(() => {
    if (current !== null || !loaded) return;
    if (saved !== null) {
      const back = restored(saved, ({ threadId }) => {
        const row = [...rows, ...list.elsewhere].find((each) => each.id === threadId);
        if (row !== undefined) return existing(row, folder);
        const live = running.find((each) => each.threadId === threadId);
        return live === undefined
          ? null
          : {
              key: live.threadId,
              target: { kind: "existing", threadId: live.threadId, folder: live.folder },
              threadId: live.threadId,
            };
      });
      if (back.whole || (runningWaited && back.panes.panes.length > 0)) {
        act({ type: "restore", panes: back.panes });
        return;
      }
      if (!runningWaited) return;
    }
    const row = newest(rows);
    if (row !== undefined) act({ type: "open", chat: existing(row, folder) });
    else if (folder !== null)
      act({
        type: "open",
        chat: {
          key: "new-0",
          target: { kind: "new", folder, home: freeHome(NO_CHATS, null) },
          threadId: null,
        },
      });
  }, [current, loaded, rows, folder, saved, running, runningWaited, list.elsewhere]);

  // A chat deleted elsewhere while it is on screen gives way to the newest one (or a new one), or its window closes when
  // others are open. Only a chat seen on the list counts: a new chat has no row until its first reply, and the list holds
  // the newest 50 only. Of several, or in a wide window, a chat of another folder than the list's stays: choosing a
  // folder there changes the list beside the chats, not the chats.
  const seen = useRef(new Set<string>()).current;
  useEffect(() => {
    for (const row of rows) seen.add(row.id);
    if (!loaded || rows.length >= 50) return;
    for (const pane of chats.panes) {
      const { key, threadId } = pane;
      if (threadId === null || !seen.has(threadId)) continue;
      if (rows.some((row) => row.id === threadId)) continue;
      const listed = rows.some((row) => row.file?.folder === folderOf(pane));
      if ((wide || chats.panes.length > 1) && !listed) continue;
      const row = newest(rows);
      let next: OpenedChat | null = null;
      if (row !== undefined) next = existing(row, folder);
      else if (folder !== null) {
        made.current += 1;
        next = {
          key: `new-${made.current}`,
          target: { kind: "new", folder, home: freeHome(NO_CHATS, null) },
          threadId: null,
        };
      }
      act({ type: "gone", key, next });
    }
  }, [chats, loaded, rows, folder, seen, wide]);

  // A chat's name: from this folder's list, the other folders' rows, or the running chats (a chat of another folder,
  // opened from the list's "Running in other folders", is in neither of the first two until its folder is read).
  function titleOf({ key, threadId }: ChatPane): string {
    const listed =
      threadId === null
        ? undefined
        : ([...list.rows, ...list.elsewhere].find((each) => each.id === threadId)?.title ??
          running.find((each) => each.threadId === threadId)?.title);
    return listed ?? (key.startsWith("new-") ? "New chat" : "Chat");
  }

  // The chats on the screen, each with its width and where it stands.
  const shown = shownPanes(chats, columns.chats);
  const widths = chatWidths(
    columns.room,
    shown.map((pane) => pane.share),
  );
  const places = new Map<string, { readonly left: number; readonly width: number }>();
  let left = 0;
  shown.forEach((pane, index) => {
    const paneWidth = widths[index] ?? columns.room;
    places.set(pane.key, { left, width: paneWidth });
    left += paneWidth;
  });
  // The iPad turned, a column came or went, a line was dragged: what moves then moves on purpose (`laidOut.ts`).
  const arrangement = `${columns.list} ${columns.panel} ${widths.join(" ")}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: each new arrangement is the cue
  useLayoutEffect(() => {
    if (wide) columnsChanged();
  }, [wide, arrangement]);
  // The chats drawer is the phone's: open as the window widens, it goes, and the list is a column.
  useEffect(() => {
    if (wide && drawerOpen) nav.dispatch(DrawerActions.closeDrawer());
  }, [wide, drawerOpen, nav]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `arrangement` holds every number the lines come from
  const lines = useMemo((): readonly ColumnLine[] => {
    if (!wide) return [];
    const between = shown.slice(0, -1).map((pane, index): ColumnLine => {
      const at = places.get(pane.key) ?? { left: 0, width: 0 };
      const x = columns.list + at.left + at.width;
      return {
        id: `${index}`,
        label: "Line between the chats",
        x,
        least: x - at.width + CHAT_MIN,
        most: x + (widths[index + 1] ?? 0) - CHAT_MIN,
      };
    });
    if (columns.panel === 0) return between;
    const edge = columns.list + columns.room;
    return [
      ...between,
      {
        id: PANEL_LINE,
        label: "Edge of the side panel",
        x: edge,
        // Wider only as far as every chat on the screen still has its room.
        least: Math.min(
          edge,
          Math.max(
            edge + columns.panel - PANEL_MAX,
            columns.list + Math.max(shown.length, 1) * CHAT_MIN,
          ),
        ),
        most: edge + columns.panel - PANEL_MIN,
      },
    ];
  }, [wide, arrangement]);
  function lineMoved(id: string, by: number): void {
    if (id === PANEL_LINE) {
      setLayout((was) => ({ ...was, panelWidth: panelWidthWithin(columns.panel - by) }));
      return;
    }
    const next = draggedWidths(widths, Number(id), by);
    act({
      type: "widths",
      widths: new Map(shown.map((pane, index) => [pane.key, next[index] ?? 0])),
    });
  }

  // What is pushed over the chats: at the reading width in the middle of a wide window.
  const room = useMemo(
    (): PanePlace | null => (wide ? { left: columns.list, width: columns.room } : null),
    [wide, columns.list, columns.room],
  );
  const sides = wide ? { paddingHorizontal: gutterOf(columns.room) } : undefined;
  const strip = (children: ReactNode) => (
    <KeyboardArea name="over the chats" alone={!wide} style={[styles.app, sides]}>
      <PanePlaceContext.Provider value={room}>
        {status === null ? null : (
          <Text style={styles.strip} accessibilityLiveRegion="polite">
            {status}
          </Text>
        )}
        {children}
      </PanePlaceContext.Provider>
    </KeyboardArea>
  );

  return (
    <TourProvider
      // A tour points at the chat screen: one started from Settings goes back to the chat first.
      prepare={() =>
        nav.dispatch(CommonActions.navigate({ name: "Main", params: { screen: "Chat" } }))
      }
    >
      <SideSwipeProvider value={side}>
        <View
          style={styles.app}
          onLayout={({ nativeEvent }) => setWindowWidth(nativeEvent.layout.width)}
        >
          <VoiceHost client={client} />
          <PairPrompt client={client} />
          <NavigationContainer
            ref={nav}
            theme={theme}
            // A theme picked in Settings → App → Look reloaded the app: it opens that page again.
            onReady={() => {
              if (!takeReopenLook()) return;
              nav.dispatch(
                CommonActions.navigate({ name: "Main", params: { screen: "Settings" } }),
              );
              nav.dispatch(
                CommonActions.navigate({ name: "Main", params: { screen: "SettingsApp" } }),
              );
            }}
            onStateChange={(state) => {
              const drawerOpen = (state?.history ?? []).some(
                (entry) =>
                  typeof entry === "object" &&
                  entry !== null &&
                  "type" in entry &&
                  entry.type === "drawer" &&
                  "status" in entry &&
                  entry.status === "open",
              );
              setDrawerOpen(drawerOpen);
              // The flight recorder's line: where the app is (a crash report says what it was doing last).
              const route = nav.getCurrentRoute() as { readonly name?: string } | undefined;
              setOnChats(route?.name === "Chat");
              const shown = `${route?.name ?? "?"}${drawerOpen ? " + chats" : ""}`;
              crumb(`screen ${shown}`);
              smoothScreen(shown);
            }}
          >
            <ColumnLines lines={onChats ? lines : panelLine(lines)} onMoved={lineMoved}>
              {columns.list === 0 ? null : (
                <KeyboardArea
                  name="chat list"
                  alone={false}
                  style={[styles.listColumn, { width: columns.list }]}
                >
                  <TourTarget name="chats" style={styles.app}>
                    <ChatDrawer
                      client={client}
                      list={list}
                      shown
                      column={{
                        onHide: () => setLayout((was) => withList(was, windowWidth, false)),
                        onBeside: (row) => {
                          openBeside(row);
                          toChats();
                        },
                        openIds: new Set(chats.panes.flatMap(({ threadId }) => threadId ?? [])),
                      }}
                      currentId={current?.threadId ?? null}
                      onOpen={(row) => {
                        openRow(row);
                        toChats();
                      }}
                      onNew={() => {
                        startNew();
                        toChats();
                      }}
                      onServer={onForget}
                      waiting={waiting}
                      onDashboard={() => {
                        toChats();
                        chatsRoute.current?.navigate("Dashboard", { fromDrawer: true });
                      }}
                      onOpenChatId={(threadId, folder) => {
                        openChat(threadId, folder);
                        toChats();
                      }}
                      onSettings={() => {
                        toChats();
                        chatsRoute.current?.navigate("Settings", { fromDrawer: true });
                      }}
                      onGo={(place) => {
                        if (place.to === "panel") {
                          setPanelTab(place.tab);
                          setLayout((was) => withPanel(was, true));
                          return;
                        }
                        toChats();
                        chatsRoute.current?.navigate(...pageOf(place));
                      }}
                    />
                  </TourTarget>
                </KeyboardArea>
              )}
              <View style={wide ? styles.middle : styles.whole}>
                <Drawer.Navigator
                  drawerContent={({ navigation }) =>
                    wide ? null : (
                      <SlidingChats
                        client={client}
                        list={list}
                        currentId={current?.threadId ?? null}
                        onOpen={(row) => {
                          openRow(row);
                          navigation.navigate("Main", { screen: "Chat" });
                          navigation.closeDrawer();
                        }}
                        onNew={() => {
                          startNew();
                          navigation.navigate("Main", { screen: "Chat" });
                          navigation.closeDrawer();
                        }}
                        onServer={onForget}
                        waiting={waiting}
                        onDashboard={() => {
                          navigation.navigate("Main", {
                            screen: "Dashboard",
                            params: { fromDrawer: true },
                          });
                          navigation.closeDrawer();
                        }}
                        onOpenChatId={(threadId, folder) => {
                          openChat(threadId, folder);
                          navigation.navigate("Main", { screen: "Chat" });
                          navigation.closeDrawer();
                        }}
                        onSettings={() => {
                          navigation.navigate("Main", {
                            screen: "Settings",
                            params: { fromDrawer: true },
                          });
                          navigation.closeDrawer();
                        }}
                        onGo={(place) => {
                          if (place.to === "panel") return;
                          const [screen, params] = pageOf(place);
                          navigation.navigate("Main", { screen, params });
                          navigation.closeDrawer();
                        }}
                      />
                    )
                  }
                  screenOptions={{
                    headerShown: false,
                    drawerType: "slide",
                    drawerStyle: { width: "84%", backgroundColor: colors.background },
                    overlayColor: "rgba(0,0,0,0.45)",
                    // A swipe right anywhere on the chat opens the drawer, not only from the screen's edge.
                    swipeEdgeWidth: width,
                    configureGestureHandler: rightwardOnly,
                  }}
                >
                  <Drawer.Screen
                    name="Main"
                    // A swipe right opens the drawer from the chat; over Workbench it goes back instead; over the chat's
                    // details panel it shuts the panel.
                    options={({ route }) => ({
                      swipeEnabled:
                        !wide &&
                        (getFocusedRouteNameFromRoute(route) ?? "Chat") === "Chat" &&
                        !detailsOpen,
                    })}
                  >
                    {() => (
                      <Stack.Navigator>
                        <Stack.Screen name="Chat" options={{ headerShown: false }}>
                          {({ navigation }) => {
                            chatsRoute.current = navigation;
                            return current === null ? (
                              <View style={[styles.app, styles.center]}>
                                {list.problem === null ? (
                                  <ActivityIndicator color={colors.muted} />
                                ) : (
                                  <Text style={styles.problem}>{list.problem}</Text>
                                )}
                              </View>
                            ) : (
                              <View style={styles.app}>
                                {chats.panes.map((pane) => {
                                  const place = places.get(pane.key);
                                  return (
                                    <ChatWindow
                                      key={pane.key}
                                      client={client}
                                      paneKey={pane.key}
                                      target={pane.target}
                                      title={titleOf(pane)}
                                      status={status}
                                      reconnecting={state === "reconnecting"}
                                      host={host}
                                      wide={wide}
                                      left={place?.left ?? null}
                                      windowLeft={columns.list + (place?.left ?? 0)}
                                      width={place?.width ?? 0}
                                      front={pane.key === current.key}
                                      several={shown.length > 1}
                                      listButton={wide && columns.list === 0 && place?.left === 0}
                                      onTouch={touch}
                                    />
                                  );
                                })}
                              </View>
                            );
                          }}
                        </Stack.Screen>
                        <Stack.Screen
                          name="Workbench"
                          options={{
                            title: "Workbench",
                            headerBackTitle: "Chat",
                            fullScreenGestureEnabled: true,
                          }}
                        >
                          {({ route, navigation }) =>
                            strip(
                              <WorkbenchScreen
                                client={client}
                                chatId={route.params.chatId}
                                onOpen={(thread) =>
                                  navigation.push("Thread", {
                                    id: thread.id,
                                    title: thread.title,
                                    chatId: route.params.chatId,
                                    folder: route.params.folder,
                                  })
                                }
                              />,
                            )
                          }
                        </Stack.Screen>
                        <Stack.Screen
                          name="Thread"
                          options={({ route }) => ({
                            title: route.params.title,
                            fullScreenGestureEnabled: true,
                          })}
                        >
                          {({ route, navigation }) =>
                            strip(
                              <ThreadScreen
                                client={client}
                                id={route.params.id}
                                chatId={route.params.chatId}
                                folder={route.params.folder}
                                onOpenFile={(folder, path) =>
                                  navigation.push("File", { folder, path })
                                }
                                onOpenThread={(thread) =>
                                  navigation.push("Thread", {
                                    id: thread.id,
                                    title: thread.title,
                                    chatId: route.params.chatId,
                                    folder: route.params.folder,
                                  })
                                }
                                onOpenChat={(threadId) => {
                                  openChat(threadId);
                                  navigation.popToTop();
                                }}
                              />,
                            )
                          }
                        </Stack.Screen>
                        <Stack.Screen
                          name="Files"
                          options={({ route }) => ({
                            title: route.params.dir === "" ? "Files" : baseName(route.params.dir),
                            fullScreenGestureEnabled: true,
                          })}
                        >
                          {({ route, navigation }) =>
                            strip(
                              <FilesScreen
                                client={client}
                                folder={route.params.folder}
                                dir={route.params.dir}
                                onOpenFile={(path) =>
                                  navigation.push("File", { folder: route.params.folder, path })
                                }
                                onOpenDir={(dir) =>
                                  navigation.push("Files", { folder: route.params.folder, dir })
                                }
                              />,
                            )
                          }
                        </Stack.Screen>
                        <Stack.Screen
                          name="File"
                          options={({ route }) => ({
                            title: baseName(route.params.path),
                            fullScreenGestureEnabled: true,
                          })}
                        >
                          {({ route, navigation }) =>
                            strip(
                              <FileScreen
                                client={client}
                                folder={route.params.folder}
                                path={route.params.path}
                                onOpenFile={(folder, path) =>
                                  navigation.push("File", { folder, path })
                                }
                              />,
                            )
                          }
                        </Stack.Screen>
                        <Stack.Screen
                          name="Dashboard"
                          options={({ route }) => ({
                            title: "Dashboard",
                            headerBackTitle: "Chat",
                            fullScreenGestureEnabled: true,
                            ...drawerOpenedOptions(route),
                          })}
                          listeners={drawerOpenedListeners}
                        >
                          {({ navigation }) =>
                            strip(
                              <DashboardScreen
                                client={client}
                                onOpenChat={(threadId, folder) => {
                                  openChat(threadId, folder);
                                  navigation.popToTop();
                                }}
                                onOpenFile={(folder, path) =>
                                  navigation.push("File", { folder, path })
                                }
                                onOpenThread={(thread, folder) =>
                                  navigation.push("Thread", {
                                    id: thread.id,
                                    title: thread.title,
                                    chatId: null,
                                    folder,
                                  })
                                }
                                onAnswer={() => navigation.navigate("Questions")}
                              />,
                            )
                          }
                        </Stack.Screen>
                        <Stack.Screen
                          name="Questions"
                          options={{ headerShown: false, presentation: "fullScreenModal" }}
                        >
                          {({ navigation }) => (
                            <PanePlaceContext.Provider value={null}>
                              <QuestionRound
                                client={client}
                                onClose={() => navigation.goBack()}
                                onOpenChat={(threadId) => {
                                  openChat(threadId);
                                  navigation.popToTop();
                                }}
                              />
                            </PanePlaceContext.Provider>
                          )}
                        </Stack.Screen>
                        <Stack.Screen
                          name="Settings"
                          options={({ route }) => ({
                            title: "Settings",
                            headerBackTitle: "Chat",
                            fullScreenGestureEnabled: true,
                            ...drawerOpenedOptions(route),
                          })}
                          listeners={drawerOpenedListeners}
                        >
                          {({ navigation }) =>
                            strip(
                              <SettingsScreen
                                client={client}
                                folder={list.folder}
                                onTab={(tabId, title) =>
                                  navigation.push("SettingsTab", { tabId, title })
                                }
                                onApp={(section) =>
                                  navigation.push(
                                    "SettingsApp",
                                    section === undefined ? undefined : { section },
                                  )
                                }
                              />,
                            )
                          }
                        </Stack.Screen>
                        <Stack.Screen
                          name="SettingsApp"
                          options={({ route }) => ({
                            title: "App",
                            headerBackTitle: route.params?.back ?? "Settings",
                            fullScreenGestureEnabled: true,
                            ...drawerOpenedOptions(route),
                          })}
                          listeners={drawerOpenedListeners}
                        >
                          {({ route }) =>
                            strip(
                              <AppScreen
                                client={client}
                                origin={origin}
                                onForget={onForget}
                                section={route.params?.section}
                              />,
                            )
                          }
                        </Stack.Screen>
                        <Stack.Screen
                          name="SettingsTab"
                          options={({ route }) => ({
                            title: route.params.title,
                            headerBackTitle: "Settings",
                            fullScreenGestureEnabled: true,
                          })}
                        >
                          {({ route, navigation }) =>
                            strip(
                              <SettingsTabScreen
                                client={client}
                                folder={list.folder}
                                tabId={route.params.tabId}
                                onRoles={() => navigation.push("SettingsRoles")}
                                onRole={(roleId, title) =>
                                  navigation.push("SettingsRole", { roleId, title })
                                }
                              />,
                            )
                          }
                        </Stack.Screen>
                        <Stack.Screen
                          name="SettingsRoles"
                          options={{
                            title: "Roles and models",
                            headerBackTitle: "Model",
                            fullScreenGestureEnabled: true,
                          }}
                        >
                          {({ navigation }) =>
                            strip(
                              <RolesScreen
                                onRole={(roleId, title) =>
                                  navigation.push("SettingsRole", { roleId, title })
                                }
                              />,
                            )
                          }
                        </Stack.Screen>
                        <Stack.Screen
                          name="SettingsRole"
                          options={({ route }) => ({
                            title: route.params.title,
                            headerBackTitle: "Back",
                            fullScreenGestureEnabled: true,
                          })}
                        >
                          {({ route }) => strip(<RoleScreen roleId={route.params.roleId} />)}
                        </Stack.Screen>
                      </Stack.Navigator>
                    )}
                  </Drawer.Screen>
                </Drawer.Navigator>
              </View>
              {columns.panel === 0 ? null : (
                <SidePanel
                  client={client}
                  left={columns.list + columns.room}
                  width={columns.panel}
                  tab={panelTab}
                  onTab={setPanelTab}
                  onClose={() => setLayout((was) => withPanel(was, false))}
                  onOpenThread={(thread) => {
                    if (current !== null) host.openThread(current.key, thread);
                  }}
                  onOpenFile={host.openFile}
                  onOpenWide={(folder, path) => over("File", { folder, path })}
                  onOpenChat={host.openChat}
                  agentAsk={agentAsk?.key === current?.key ? (agentAsk?.ask ?? null) : null}
                />
              )}
            </ColumnLines>
          </NavigationContainer>
          <UpdateBanner client={client} />
          <WhatsNewAtLaunch />
          <InboxBanner
            news={banner.news}
            onClose={banner.clear}
            onOpen={(news) => {
              banner.clear();
              showChat(news.chat.threadId);
            }}
          />
        </View>
      </SideSwipeProvider>
    </TourProvider>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: colors.background },
  whole: { flex: 1 },
  // The chats' room between the columns: a page sliding in over them stays inside it.
  middle: { flex: 1, overflow: "hidden" },
  listColumn: {
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: colors.border,
  },
  center: { alignItems: "center", justifyContent: "center", padding: 24 },
  problem: { color: colors.danger, fontSize: 15 },
  strip: {
    color: colors.text,
    backgroundColor: colors.surface,
    fontSize: 13,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
});
