/**
 * The paired app, laid out as the ChatGPT, Claude and Notion apps are: it opens into a chat (the newest), the chats are
 * in a drawer from the left (☰, or a swipe right anywhere on the chat; a swipe left anywhere closes it), and Workbench
 * and its threads are pushed over the chat (iOS's own navigation: a swipe right anywhere goes back). Code blocks and
 * tables scroll sideways under a finger that starts inside them, and give way to these swipes at their left edge
 * (react-native-enriched-markdown's scroll view).
 *
 * A window of 700 pt and more has columns instead, as the web app's (`layout.ts`; an iPad, by its width and not by its
 * name): the chat list at the left, up to three chats side by side (`chatPanes.ts`), and the details of the one in front
 * at the right (`SidePanel`). Both side columns stay beside what is pushed over the chats; only Settings, which has two
 * columns itself, lies over them where it needs their room. The drawer and its swipes are
 * then out of use; everything else is the same.
 */
import type { AppClient, ConnectionState } from "@omp-app/client";
import { type FolderPath, type ThreadId, WorkThreadsPort } from "@omp-app/contracts";
import {
  createDrawerNavigator,
  type DrawerContentComponentProps,
  type DrawerNavigationOptions,
} from "@react-navigation/drawer";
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
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { forgetNewChatDraft } from "../../ui/src/chat/drafts";
import { harnessOf } from "../../ui/src/chat/harness";
import { newChatsOn, OMP_ID, useNewChatsOn } from "../../ui/src/chat/newChatsOn";
import { follow } from "../../ui/src/follow";
import { useReadElsewhere } from "../../ui/src/inbox/readElsewhere";
import { parentOf } from "../../ui/src/panels/files/names";
import { setThreadKeep } from "../../ui/src/panels/workbench/threads";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { useRunningChats } from "../../ui/src/sidebar/useRunningChats";
import { Glance } from "../modules/glance";
import { stepDone } from "./appTimes";
import { startBackgroundCheck } from "./backgroundCheck";
import { useBannerNews } from "./bannerNews";
import { boxAttachments, NEW_CHAT_BOX } from "./boxAttachments";
import { ChatColumn, type ChatListCalls, type ColumnCalls, SlidingChats } from "./ChatDrawer";
import type { ChatHost } from "./ChatScreen";
import { ChatWindow } from "./ChatWindow";
import { type ColumnLine, ColumnLines } from "./ColumnLines";
import { chatOfLink, threadOfLink } from "./chatLink";
import {
  asKept,
  asListed,
  type ChatPane,
  chatPanes,
  folderOf,
  freeHome,
  frontPane,
  keptOf,
  keptUnlisted,
  NO_CHATS,
  type OpenedChat,
  restored,
  shownPanes,
} from "./chatPanes";
import { LIST_LIMIT } from "./chatRefresh";
import type { ChatRow } from "./chatRows";
import { askDetails } from "./detailsAsked";
import { lastDetailsTab, rememberDetailsTab } from "./detailsTab";
import { crumb } from "./diagnostics";
import { goInFiles } from "./filesPlace";
import { GoOnSheet } from "./GoOnSheet";
import { InboxBanner } from "./InboxBanner";
import { inFront, type PageOver, useInboxFeed } from "./inboxFeed";
import { KeyboardArea } from "./KeyboardArea";
import { KeyboardFollowed } from "./KeyboardNow";
import { keepLayout, keptLayout, listOpen, withList, withPanel } from "./keptLayout";
import { columnsChanged } from "./laidOut";
import { lastChats, rememberChats } from "./lastChat";
import { useLatest } from "./latest";
import {
  besideTwoColumns,
  CHAT_MIN,
  chatWidths,
  columnsFor,
  draggedWidths,
  type LayoutAsk,
  madeRoom,
  PANEL_MAX,
  PANEL_MIN,
  panelWidthWithin,
} from "./layout";
import { NamedThreads } from "./NamedThreads";
import { chooseProgram, programChosen } from "./newChatPrograms";
import {
  ChatsContext,
  type ChatsNavigation,
  Pages,
  type PagesAround,
  PagesAroundContext,
  pageOf,
} from "./Pages";
import { PairPrompt } from "./PairPrompt";
import { PopMenu, type RowMenu } from "./PopMenu";
import { paced } from "./paced";
import type { DetailsTab } from "./panelTabs";
import type { PanePlace } from "./panePlace";
import { SidePanel } from "./SidePanel";
import { partOf } from "./settings/appParts";
import {
  asColumns,
  asScreens,
  isSettings,
  openAt,
  partPage,
  ROLES,
  signInPage,
} from "./settings/place";
import { WhatsNewAtLaunch } from "./settings/WhatsNewSheet";
import { LIST_START } from "./sideSwipe";
import {
  ListShutSwipe,
  SideSwipeProvider,
  sideRule,
  useSideSwipeScrollState,
  useSwipeTrack,
} from "./sideSwipeScroll";
import { smoothScreen } from "./smoothness";
import { startLink } from "./startLink";
import { closesPages } from "./swipeBack";
import { colors } from "./theme";
import { takeReopenLook } from "./themeBoot";
import { phoneThreadKeep } from "./threadKeep";
import { toTop } from "./toTop";
import { TourProvider } from "./tours/TourOverlay";
import { TourTarget, useTourAction } from "./tours/targets";
import { UndoLine } from "./UndoLine";
import { UpdateBanner } from "./UpdateBanner";
import { type ChatList, useChatList } from "./useChatList";
import { VoiceHost } from "./VoiceControls";

/** How often the widget and watch read Workbench again while it changes (each read is a connection of their own). */
const GLANCE_EVERY_MS = 2 * 60_000;

// The threads a chat read ahead are kept on the phone between launches (`preloadOpenThreads`).
setThreadKeep(phoneThreadKeep);

/** The drawer's swipe, as its `configureGestureHandler` takes it. */
type DrawerPan = Parameters<NonNullable<DrawerNavigationOptions["configureGestureHandler"]>>[0];

const Drawer = createDrawerNavigator();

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

const NO_LINES: readonly ColumnLine[] = [];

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

/** Every chat that has a row now, the folder's older ones aside. */
const withRow = ({ rows, persistent, elsewhere }: ChatList): readonly ChatRow[] => [
  ...rows,
  ...persistent,
  ...elsewhere,
];

/** The name a new chat's box is kept under; null for any other chat. */
const newHomeOf = ({ target }: ChatPane): string | null =>
  target.kind === "new" ? (target.home ?? NEW_CHAT_BOX) : null;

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
  const { width } = useWindowDimensions();
  const { top: clock } = useSafeAreaInsets();
  useEffect(() => {
    toTop.clock = clock;
  }, [clock]);
  // While the chats list is shut its swipe takes only moves to the right, so a swipe left on the chat reaches the
  // details panel on the right (`RightPanel`), and under that panel it waits; open, a swipe left shuts it. Shut, it
  // decides as `sideRule` does, alongside the transcript's scroll (`sideSwipeScroll.tsx`): by the
  // touch's whole path, and a clear sideways run takes over a scroll already going (a wide code block still scrolls
  // sideways first: its scroll view starts on a sideways move). Open, it takes only a swipe left, by the same rule: one
  // to the right is a chat row's own (Pin, Delete), and so is one that shuts such a row again (`held`).
  const drawerTrack = useSwipeTrack();
  const [drawerOpen, setDrawerOpen] = useState(false);
  // The chat's details panel is open (`ChatScreen`): the update's banner is not over the chat then.
  const [detailsOpen, setDetailsOpen] = useState(false);
  // The drawer makes its pan again whenever an option it is made from changes (open or shut, `swipeEdgeWidth`): the
  // transcript renders again with the new one.
  const side = useSideSwipeScrollState(`${drawerOpen}|${width}`);
  const rightwardOnly = useCallback(
    (gesture: DrawerPan) => {
      const { taken, covered, held } = side;
      const pan = drawerOpen
        ? sideRule(gesture, -1, { track: drawerTrack, taken, waits: held, soon: LIST_START })
        : sideRule(gesture, 1, { track: drawerTrack, taken, waits: covered });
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
  // Turned while it had the whole screen, it has the whole new one: what stands beside the chat then comes with the
  // first drawing after the turn. Told by the layout alone, the chat stood by itself first and the list pushed it aside.
  const [screenWidth, setScreenWidth] = useState(width);
  if (screenWidth !== width) {
    setScreenWidth(width);
    if (windowWidth === screenWidth) setWindowWidth(width);
  }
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
  // The side panel's tab, the one it was left on.
  const [panelTab, setPanelTab] = useState<DetailsTab>(() => lastDetailsTab() ?? "progress");
  useWaitProbe(client, "app: the first chat", current === null && list.problem === null, "chat");
  // The inbox follows every running chat; what is in front of the person is not told (`inFront`).
  // Another chat that starts waiting for you, or ends its turn, also shows a banner while the app is open.
  const running = useRunningChats(client);
  const [stack, setStack] = useState<readonly PageOver[]>([]);
  useReadElsewhere(client);
  const currentId = current?.threadId ?? null;
  // In a wide window the other chats stand beside it.
  const besideIds = (wide ? chats.panes : [])
    .flatMap(({ threadId }) => (threadId === null || threadId === currentId ? [] : threadId))
    .join(" ");
  const front = useMemo(
    () => inFront(stack, currentId, besideIds.split(" ").filter(Boolean) as ThreadId[]),
    [stack, currentId, besideIds],
  );
  const banner = useBannerNews(front);
  useInboxFeed(client, running, front, banner.tell);
  // The chats shown last (`lastChat.ts`), read once at launch; then each chat shown, once it has its id.
  const [saved] = useState(lastChats);
  // Those of them that were opened again though nothing said that the server still has them.
  const unlisted = useRef(new Set<string>()).current;
  // A chat the list doesn't hold may still run (a new chat's first reply): the running list comes a moment later.
  const [runningWaited, setRunningWaited] = useState(false);
  // The chat the app was started for (a notification, the widget), while the chats side by side are not back yet: opened
  // at once it stood alone, and the others were gone.
  const linked = useRef<ThreadId | null>(null);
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
  /** Settings is open, which in a wide window has two columns of its own: the columns beside it leave it the room. */
  const [settingsOpen, setSettingsOpen] = useState(false);
  const beside = settingsOpen ? besideTwoColumns(columns) : columns;
  // (The questions lie over the app and have no swipe; in a wide window the edge is the chat list's.)
  const closePage = useLatest(() => {
    const pages = chatsRoute.current?.getState();
    const front = pages?.routes[pages.index]?.name;
    if (wide || drawerOpen || front === "Chat" || front === "Questions") return;
    nav.goBack();
  });
  useEffect(() => closesPages(closePage), [closePage]);
  // The window got wide or narrow: Settings is one screen with two columns, or the phone's screens, at the same page.
  const laidOutWide = useRef(wide);
  useEffect(() => {
    if (laidOutWide.current === wide) return;
    laidOutWide.current = wide;
    const pages = chatsRoute.current?.getState();
    if (pages === undefined) return;
    const routes = wide ? asColumns(pages.routes) : asScreens(pages.routes);
    if (routes.some((route, at) => route !== pages.routes[at]))
      chatsRoute.current?.dispatch(
        CommonActions.reset({ ...pages, routes: [...routes], index: routes.length - 1 }),
      );
  }, [wide]);

  /**
   * A chat by its id (a thread's chat, a link to one, the dashboard's): its row when the list has it, else in `folder`
   * when known, else in the one it runs in; else the chat itself asks for it as it opens (`NativeChat.folder`).
   */
  function chatOf(threadId: ThreadId, folder: FolderPath | null = null): OpenedChat {
    const row = withRow(list).find((each) => each.id === threadId);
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
  /**
   * A new chat in the list's folder; its text is kept under `home` until it has an id. `harness`: the program it is to
   * run on, undefined for omp; without the word, the one chosen for the words under `home`, or that of new chats.
   */
  const newChat = useCallback(
    (
      folder: FolderPath,
      home: string,
      {
        harness,
        persistent = false,
      }: { readonly harness: string | undefined; readonly persistent?: boolean } = {
        harness: newChatsOn(client).runs(programChosen(home)),
      },
    ): OpenedChat => {
      made.current += 1;
      return {
        key: `new-${made.current}`,
        target: {
          kind: "new",
          folder,
          home,
          ...(harness === undefined ? {} : { harness }),
          ...(persistent ? { persistent } : {}),
        },
        threadId: null,
      };
    },
    [client],
  );
  /** A new chat that is left with nothing in its box: the next one there runs on the program of new chats again. */
  function leftNew({ key, target }: ChatPane): void {
    if (target.kind !== "new") return;
    const home = target.home ?? NEW_CHAT_BOX;
    if ((drafts.get(key) ?? "").trim() === "" && boxAttachments.of(home).length === 0)
      chooseProgram(home, null);
  }
  const leftNewNow = useLatest(leftNew);
  const panesBefore = useRef<readonly ChatPane[]>([]);
  useEffect(() => {
    const before = panesBefore.current;
    panesBefore.current = chats.panes;
    const homes = new Set(chats.panes.map(newHomeOf));
    for (const pane of before) if (!homes.has(newHomeOf(pane))) leftNewNow(pane);
  }, [chats.panes, leftNewNow]);
  /** A new chat in the window in front. */
  function startNew(): void {
    if (list.folder === null) return;
    const home = freeHome(chats, current?.key ?? null);
    if (current !== null && newHomeOf(current) === home) leftNew(current);
    act({ type: "open", chat: newChat(list.folder, home) });
  }
  /** In a wide window: back from what is pushed over the chats. */
  function toChats(): void {
    if (!onChats) chatsRoute.current?.popToTop();
  }
  const openChatHere = useLatest(openChat);
  const forget = useLatest(onForget);
  // The chat list's own calls, the same for as long as the app runs: it is drawn again only for what it shows. The
  // drawer's shut it as they go.
  const drawerRoute = useRef<DrawerContentComponentProps["navigation"] | null>(null);
  const toPage = (page: string, params?: object): void => {
    drawerRoute.current?.navigate("Main", { screen: page, params });
    drawerRoute.current?.closeDrawer();
  };
  // A tour points into the chat list.
  useTourAction("open-chats", () => {
    if (wide) setLayout((was) => withList(was, windowWidth, true));
    else drawerRoute.current?.openDrawer();
  });
  const drawerCalls = useSteady<ChatListCalls>({
    onOpen: (row) => {
      openRow(row);
      toPage("Chat");
    },
    onNew: () => {
      startNew();
      toPage("Chat");
    },
    onDashboard: () => toPage("Dashboard", { fromDrawer: true }),
    onAgent: (id) => toPage("Agent", { id, fromDrawer: true }),
    onHelper: (helper) => toPage("Helper", { ...helper, fromDrawer: true }),
    onAllHelpers: (threadId, folder) => {
      openChat(threadId, folder);
      askDetails(threadId, "agents");
      toPage("Chat");
    },
    onOpenChatId: (threadId, folder) => {
      openChat(threadId, folder);
      toPage("Chat");
    },
    onSettings: () => toPage("Settings", { fromDrawer: true }),
    onGo: (place) => {
      if (place.to === "panel") return;
      const [page, params] = pageOf(place);
      toPage(page, params);
    },
  });
  /** The menu of a row of the chat list's column. */
  const [rowMenu, setRowMenu] = useState<RowMenu | null>(null);
  const columnCalls = useSteady<ChatListCalls & ColumnCalls>({
    onOpen: (row) => {
      openRow(row);
      toChats();
    },
    onNew: () => {
      startNew();
      toChats();
    },
    onDashboard: () => {
      toChats();
      chatsRoute.current?.navigate("Dashboard", { fromDrawer: true });
    },
    onAgent: (id) => {
      toChats();
      chatsRoute.current?.navigate("Agent", { id, fromDrawer: true });
    },
    onHelper: (helper) => {
      toChats();
      chatsRoute.current?.navigate("Helper", { ...helper, fromDrawer: true });
    },
    onAllHelpers: (threadId, folder) => {
      openChat(threadId, folder);
      toChats();
      setPanelTab("agents");
      setLayout((was) => withPanel(was, true));
    },
    onOpenChatId: (threadId, folder) => {
      openChat(threadId, folder);
      toChats();
    },
    onSettings: () => {
      toChats();
      setSettingsOpen(true);
      chatsRoute.current?.navigate("Settings", { fromDrawer: true });
    },
    onGo: (place) => {
      if (place.to === "panel") {
        setPanelTab(place.tab);
        setLayout((was) => withPanel(was, true));
        return;
      }
      toChats();
      if (place.to === "SettingsPart") {
        setSettingsOpen(true);
        const open = openAt([partPage(place.part)]);
        chatsRoute.current?.navigate("Settings", { open, fromDrawer: true });
      } else chatsRoute.current?.navigate(...pageOf(place));
    },
    onHide: () => setLayout((was) => withList(was, windowWidth, false)),
    onBeside: (row) => {
      openBeside(row);
      toChats();
    },
    onMenu: setRowMenu,
  });
  const openIds = chats.panes.flatMap(({ threadId }) => threadId ?? []).join(" ");
  const search = useRef("");
  const column = useMemo(
    () => ({
      search,
      onHide: columnCalls.onHide,
      onBeside: columnCalls.onBeside,
      onMenu: columnCalls.onMenu,
      openIds: new Set(openIds.split(" ")),
    }),
    [columnCalls, openIds],
  );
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
      if (pane?.target.kind === "new" && pane.isBegun !== true && pane.target.home !== undefined) {
        void forgetNewChatDraft(pane.target.home);
        boxAttachments.change(pane.target.home, () => []);
        chooseProgram(pane.target.home, null);
      }
    },
    named: (key, threadId) => act({ type: "named", key, threadId }),
    begun: (key) => act({ type: "begun", key }),
    inFolder: (key, folder) => act({ type: "folder", key, folder }),
    lost: (key) => {
      const target = chats.panes.find((each) => each.key === key)?.target;
      if (target?.kind !== "new") return;
      // The same name: what the lost one had on its way waits under it (`NativeChat`). On the same program: with none
      // named, that would go to omp, with its model and account.
      const { harness } = target;
      const next = newChat(target.folder, target.home ?? freeHome(chats, key), { harness });
      const text = drafts.get(key);
      if (text !== undefined) drafts.set(next.key, text);
      act({ type: "replace", key, chat: next });
    },
    runOn: (key, { program, persistent }) => {
      const target = chats.panes.find((each) => each.key === key)?.target;
      if (target?.kind !== "new") return;
      const home = target.home ?? NEW_CHAT_BOX;
      if (program !== undefined) chooseProgram(home, program);
      const harness = newChatsOn(client).runs(programChosen(home));
      if (harness === target.harness) return;
      const next = newChat(target.folder, home, { harness, persistent });
      const text = drafts.get(key);
      if (text !== undefined) drafts.set(next.key, text);
      drafts.delete(key);
      act({ type: "replace", key, chat: next });
    },
    gone: (key) => {
      const pane = chats.panes.find((each) => each.key === key);
      if (pane === undefined || !unlisted.has(key)) return;
      const [text, of] = [drafts.get(key) ?? "", folderOf(pane)];
      if (text.trim() === "" || of === null) act({ type: "gone", key, next: instead() });
      else {
        // A new chat whose first message was never sent, on a server that started again: its words go on in another.
        const home = freeHome(chats, key);
        const harness = harnessOf(pane.threadId);
        if (newChatsOn(client).getSnapshot().programs.length > 0)
          chooseProgram(home, harness ?? OMP_ID);
        const next = newChat(of, home, { harness });
        drafts.set(next.key, text);
        act({ type: "replace", key, chat: next });
      }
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
    // (`navigate`: a second tap finds it open.)
    openAsks: (chat, what) => {
      if (what === "toDo") chatsRoute.current?.navigate("ToDo", { chat });
      else chatsRoute.current?.navigate("Questions", { chat });
    },
    openChat: (threadId) => showChat(threadId),
    openRoles: () => {
      if (!wide) return over("SettingsRoles", undefined);
      setSettingsOpen(true);
      over("Settings", { open: openAt([ROLES]) });
    },
    openSignIn: (program) => {
      const page = signInPage(program);
      if (!wide) return over(page.name, page.params);
      setSettingsOpen(true);
      over("Settings", { open: openAt([page]) });
    },
    draft: (key) => drafts.get(key) ?? "",
    keepDraft: (key, text) => {
      if (text === "") drafts.delete(key);
      else drafts.set(key, text);
    },
    chats: () => list,
    detailsOver: setDetailsOpen,
    openHelper: (key, id) => {
      const pane = chats.panes.find((each) => each.key === key);
      if (pane === undefined || pane.threadId === null) return;
      over("Helper", {
        chat: pane.threadId,
        folder: folderOf(pane),
        title: listedTitle(pane),
        chatFile: null,
        id,
        file: null,
      });
    },
    showPanel: (key, { tab, toggle }) => {
      const wasFront = touched.current?.key === key ? touched.current.before === key : true;
      act({ type: "front", key });
      if (toggle === true && columns.panel > 0) {
        // The button of a chat behind brings that chat's details; the button of the one in front shuts them.
        if (wasFront) setLayout((was) => withPanel(was, false));
        return;
      }
      setPanelTab(tab);
      setLayout((was) => withPanel(was, true));
    },
  });
  useEffect(() => {
    if (columns.panel > 0) rememberDetailsTab(panelTab);
  }, [columns.panel, panelTab]);

  /** A chat on screen from outside the chat list (a banner, a notification's link): the list closes, back to the chat. */
  function showChat(threadId: ThreadId): void {
    if (current === null && saved !== null && saved.chats.length > 1) linked.current = threadId;
    else openChat(threadId);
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
    void startLink().then((url) => fromLink.current(url));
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

  const { loaded, folder } = list;
  const { known: programsKnown } = useNewChatsOn(client);
  // This folder's chats, wherever they stand in the list: one moved to Agents is not gone.
  const rows = useMemo(
    () => [...list.rows, ...list.persistent.filter((row) => row.elsewhere === null)],
    [list.rows, list.persistent],
  );
  /** What takes the place of a chat that is gone: the newest one, or a new one in a folder with none. */
  const instead = useCallback((): OpenedChat | null => {
    const row = newest(rows);
    if (row !== undefined) return existing(row, folder);
    return folder === null ? null : newChat(folder, freeHome(NO_CHATS, null));
  }, [rows, folder, newChat]);
  // The app opens into the chat it showed last while the server still has it (listed, or running: a new chat has no
  // row until its first reply ends; one the list cannot show is asked for, and gives way when it is gone), else the
  // newest chat, or a new one in a folder with none.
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
    const openLinked = (): boolean => {
      const threadId = linked.current;
      linked.current = null;
      if (threadId !== null) openChatHere(threadId);
      return threadId !== null;
    };
    if (saved !== null) {
      const back = restored(saved, (kept) => {
        const { threadId } = kept;
        const row = withRow(list).find((each) => each.id === threadId);
        if (row !== undefined) return asListed(kept, existing(row, folder));
        const live = running.find((each) => each.threadId === threadId);
        if (live !== undefined) return asKept(kept, live.folder);
        const blind = keptUnlisted(kept, { folder, full: rows.length >= LIST_LIMIT });
        if (blind !== null) unlisted.add(blind.key);
        return blind;
      });
      if (back.whole || (runningWaited && back.panes.panes.length > 0)) {
        act({ type: "restore", panes: back.panes });
        openLinked();
        return;
      }
      if (!runningWaited) return;
    }
    if (openLinked()) return;
    const row = newest(rows);
    if (row !== undefined) act({ type: "open", chat: existing(row, folder) });
    // (A phone that never heard what new chats run on hears it in a moment.)
    else if (folder !== null && programsKnown)
      act({ type: "open", chat: newChat(folder, freeHome(NO_CHATS, null)) });
  }, [
    current,
    loaded,
    rows,
    folder,
    saved,
    running,
    runningWaited,
    unlisted,
    list,
    openChatHere,
    newChat,
    programsKnown,
  ]);

  // A chat deleted elsewhere while it is on screen gives way to the newest one (or a new one), or its window closes when
  // others are open. Only a chat seen on the list counts: a new chat has no row until its first reply, and the list holds
  // the newest 50 only. Of several, or in a wide window, a chat of another folder than the list's stays: choosing a
  // folder there changes the list beside the chats, not the chats. Nor is one deleted whose program the server no longer
  // has (an older version of it runs again), though its list has it no more: it stays, and says what it needs.
  const seen = useRef(new Set<string>()).current;
  useEffect(() => {
    for (const row of rows) seen.add(row.id);
    if (!loaded || rows.length >= LIST_LIMIT) return;
    for (const pane of chats.panes) {
      const { key, threadId } = pane;
      if (threadId === null || !seen.has(threadId)) continue;
      if (rows.some((row) => row.id === threadId)) continue;
      const harness = harnessOf(threadId);
      if (harness !== undefined && !client.harnesses.some(({ id }) => id === harness)) continue;
      const listed = rows.some((row) => row.file?.folder === folderOf(pane));
      if ((wide || chats.panes.length > 1) && !listed) continue;
      act({ type: "gone", key, next: instead() });
    }
  }, [chats, loaded, rows, instead, seen, wide, client]);

  // A chat's name: from this folder's list, the other folders' rows, or the running chats (a chat of another folder,
  // opened from the list or from an agent, is in neither of the first two until its folder is read).
  function listedTitle({ threadId }: ChatPane): string | null {
    if (threadId === null) return null;
    const listed = withRow(list).find((each) => each.id === threadId);
    return listed?.title ?? running.find((each) => each.threadId === threadId)?.title ?? null;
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
        label: "Divider between the chats",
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
    (): PanePlace | null => (wide ? { left: beside.list, width: beside.room } : null),
    [wide, beside.list, beside.room],
  );
  const around = useMemo(
    (): PagesAround => ({ status, room, folder: list.folder }),
    [status, room, list.folder],
  );
  const pages = useCallback(
    () => (
      <Pages
        client={client}
        origin={origin}
        chatsRoute={chatsRoute}
        wide={wide}
        onForget={forget}
        onOpenChat={openChatHere}
      />
    ),
    [client, origin, wide, forget, openChatHere],
  );
  // How much of the list and of the panel Settings lies over. The chats under it stay where they are in the window, for
  // the swipe that goes back to them.
  const listCovered = columns.list - beside.list;
  const panelCovered = columns.panel - beside.panel;
  const chatsShown =
    current === null ? (
      <View style={[styles.app, styles.center]}>
        {list.problem === null ? (
          <ActivityIndicator color={colors.muted} />
        ) : (
          <Text style={styles.problem}>{list.problem}</Text>
        )}
      </View>
    ) : (
      <View style={[styles.app, { marginLeft: listCovered, marginRight: panelCovered }]}>
        {chats.panes.map((pane) => {
          const place = places.get(pane.key);
          return (
            <ChatWindow
              key={pane.key}
              client={client}
              paneKey={pane.key}
              target={pane.target}
              listedTitle={listedTitle(pane)}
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

  return (
    <KeyboardFollowed>
      <TourProvider
        // A tour points at the chat screen: one started from Settings goes back to the chat first.
        prepare={() =>
          nav.dispatch(CommonActions.navigate({ name: "Main", params: { screen: "Chat" } }))
        }
      >
        <SideSwipeProvider value={side}>
          <NamedThreads
            client={client}
            onOpenThread={(thread) => {
              if (current !== null) host.openThread(current.key, thread);
            }}
            onOpenChat={host.openChat}
          >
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
                  const look = partPage(partOf("look"));
                  const over = wide
                    ? [{ screen: "Settings", params: { open: openAt([look]) } }]
                    : [
                        { screen: "Settings" },
                        { screen: "SettingsApp" },
                        { screen: look.name, params: look.params },
                      ];
                  for (const params of over)
                    nav.dispatch(CommonActions.navigate({ name: "Main", params }));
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
                  setStack(chatsRoute.current?.getState().routes ?? []);
                  setSettingsOpen(chatsRoute.current?.getState().routes.some(isSettings) ?? false);
                  const shown = `${route?.name ?? "?"}${drawerOpen ? " + chats" : ""}`;
                  crumb(`screen ${shown}`);
                  smoothScreen(shown, chatsRoute.current?.getState().index ?? 0);
                }}
              >
                <ColumnLines
                  lines={onChats ? lines : beside.panel === 0 ? NO_LINES : panelLine(lines)}
                  onMoved={lineMoved}
                >
                  {columns.list === 0 ? null : (
                    <KeyboardArea
                      name="chat list"
                      alone={false}
                      hidden={listCovered > 0}
                      style={[styles.listColumn, { width: columns.list }]}
                    >
                      <TourTarget name="chats" style={styles.app}>
                        <ChatColumn
                          client={client}
                          list={list}
                          column={column}
                          currentId={current?.threadId ?? null}
                          calls={columnCalls}
                        />
                      </TourTarget>
                    </KeyboardArea>
                  )}
                  <View
                    style={
                      wide
                        ? [
                            styles.middle,
                            { marginLeft: -listCovered, marginRight: -panelCovered },
                            listCovered + panelCovered > 0 && styles.over,
                          ]
                        : styles.whole
                    }
                  >
                    <PagesAroundContext.Provider value={around}>
                      <ChatsContext.Provider value={chatsShown}>
                        <Drawer.Navigator
                          drawerContent={({ navigation }) => {
                            drawerRoute.current = navigation;
                            return wide ? null : (
                              <ListShutSwipe>
                                <SlidingChats
                                  client={client}
                                  list={list}
                                  currentId={current?.threadId ?? null}
                                  calls={drawerCalls}
                                />
                              </ListShutSwipe>
                            );
                          }}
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
                            // details panel it shuts the panel (`covered` of the side swipes).
                            options={({ route }) => ({
                              swipeEnabled:
                                !wide && (getFocusedRouteNameFromRoute(route) ?? "Chat") === "Chat",
                            })}
                          >
                            {pages}
                          </Drawer.Screen>
                        </Drawer.Navigator>
                      </ChatsContext.Provider>
                    </PagesAroundContext.Provider>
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
                      onAsks={host.openAsks}
                      onOpenFile={host.openFile}
                      onOpenWide={(folder, path) => over("File", { folder, path })}
                      onOpenChat={host.openChat}
                      onOpenHelper={(id) => {
                        if (current !== null) host.openHelper(current.key, id);
                      }}
                      hidden={panelCovered > 0}
                    />
                  )}
                </ColumnLines>
              </NavigationContainer>
              <UpdateBanner client={client} overChat={onChats && !drawerOpen && !detailsOpen} />
              <WhatsNewAtLaunch />
              <GoOnSheet client={client} onOpen={showChat} />
              <InboxBanner
                news={banner.news}
                onClose={banner.clear}
                onOpen={(news) => {
                  banner.clear();
                  showChat(news.chat.threadId);
                }}
              />
              <UndoLine />
              {rowMenu === null ? null : (
                <PopMenu
                  open
                  top={rowMenu.at}
                  title={rowMenu.title}
                  items={rowMenu.items}
                  onClose={() => setRowMenu(null)}
                />
              )}
            </View>
          </NamedThreads>
        </SideSwipeProvider>
      </TourProvider>
    </KeyboardFollowed>
  );
}

const styles = StyleSheet.create({
  app: { flex: 1, backgroundColor: colors.background },
  whole: { flex: 1 },
  // The chats' room between the columns: a page sliding in over them stays inside it.
  middle: { flex: 1, overflow: "hidden" },
  over: { zIndex: 1 },
  listColumn: {
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: colors.border,
  },
  center: { alignItems: "center", justifyContent: "center", padding: 24 },
  problem: { color: colors.danger, fontSize: 15 },
});
