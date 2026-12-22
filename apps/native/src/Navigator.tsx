/**
 * The paired app, laid out as the ChatGPT, Claude and Notion apps are: it opens into a chat (the newest), the chats are
 * in a drawer from the left (☰, or a swipe right anywhere on the chat; a swipe left anywhere closes it), and Workbench
 * and its threads are pushed over the chat (iOS's own navigation: a swipe right anywhere goes back). Code blocks and
 * tables scroll sideways under a finger that starts inside them, and give way to these swipes at their left edge
 * (react-native-enriched-markdown's scroll view).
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
} from "@react-navigation/native";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { useDashboardWaiting } from "../../ui/src/dashboard/waiting";
import { follow } from "../../ui/src/follow";
import { baseName } from "../../ui/src/panels/files/names";
import { setThreadKeep } from "../../ui/src/panels/workbench/threads";
import { useWaitProbe } from "../../ui/src/perf/waits";
import { useRunningChats } from "../../ui/src/sidebar/useRunningChats";
import { Glance } from "../modules/glance";
import { stepDone } from "./appTimes";
import { startBackgroundCheck } from "./backgroundCheck";
import { ChatDrawer } from "./ChatDrawer";
import { ChatScreen } from "./ChatScreen";
import type { ChatTarget } from "./chat";
import { chatOfLink, threadOfLink } from "./chatLink";
import type { ChatRow } from "./chatRows";
import { DashboardScreen } from "./DashboardScreen";
import { crumb } from "./diagnostics";
import { FileScreen } from "./FileScreen";
import { FilesScreen } from "./FilesScreen";
import { InboxBanner, useBannerNews } from "./InboxBanner";
import { useInboxFeed } from "./inboxFeed";
import { lastChat, rememberChat } from "./lastChat";
import { PairPrompt } from "./PairPrompt";
import { paced } from "./paced";
import { SettingsScreen } from "./SettingsScreen";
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
  Settings: DrawerOpened;
  SettingsTab: { readonly tabId: string; readonly title: string };
  /** Opened at one of its sections when a settings search found it. */
  SettingsApp: { readonly section?: string } | undefined;
  SettingsRoles: undefined;
  SettingsRole: { readonly roleId: string; readonly title: string };
};

/**
 * A screen the chats drawer opens: it is there at once, under the drawer as it slides shut, so the reader sees one
 * motion; pushed with its slide as well, two screens moved in two directions at once (owner's phone, 2026-12-02). Once
 * it is shown the flag goes, so going back slides as any screen does.
 */
type DrawerOpened = { readonly fromDrawer?: true } | undefined;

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

const STATE_WORDS: Record<Exclude<ConnectionState, "open">, string> = {
  connecting: "Connecting…",
  reconnecting: "Reconnecting…",
  closed: "Not connected",
};

/** The chat on screen: `key` stays while a new chat gets its id, so the screen is not opened again. */
type Current = {
  readonly key: string;
  readonly target: ChatTarget;
  readonly threadId: ThreadId | null;
};

/** A listed chat as the screen opens it, with its folder: its file's, another folder it runs in, or the list's. */
function existing(row: ChatRow, listFolder: FolderPath | null): Current {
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
  const [current, setCurrent] = useState<Current | null>(null);
  useWaitProbe(client, "app: the first chat", current === null && list.problem === null, "chat");
  // The inbox follows every running chat; the one on screen is the one being looked at. Another chat that starts
  // waiting for you, or ends its turn, also shows a banner while the app is open.
  const banner = useBannerNews();
  const running = useRunningChats(client);
  useInboxFeed(client, running, current?.threadId ?? null, banner.tell);
  // The chat shown last (`lastChat.ts`), read once at launch; then each chat shown, once it has its id.
  const [saved] = useState(lastChat);
  // A chat the list doesn't hold may still run (a new chat's first reply): the running list comes a moment later.
  const [runningWaited, setRunningWaited] = useState(false);
  useEffect(() => {
    if (current?.threadId == null) return;
    const target = current.target;
    rememberChat({
      threadId: current.threadId,
      folder: target.kind === "new" ? target.folder : (target.folder ?? null),
    });
  }, [current]);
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

  function openRow(row: ChatRow): void {
    setCurrent((was) => (was?.threadId === row.id ? was : existing(row, list.folder)));
  }
  /**
   * A chat by its id (a thread's chat, a link to one, the dashboard's): its row when the list has it, else in `folder`
   * when known, else the list's.
   */
  function openChat(threadId: ThreadId, folder: FolderPath | null = null): void {
    const row = [...list.rows, ...list.elsewhere].find((each) => each.id === threadId);
    setCurrent((was) =>
      was?.threadId === threadId
        ? was
        : row !== undefined
          ? existing(row, list.folder)
          : {
              key: threadId,
              target: { kind: "existing", threadId, folder: folder ?? list.folder },
              threadId,
            },
    );
  }
  /** A new chat in the list's folder, its box holding `text`. */
  function startNew(text = ""): void {
    const folder = list.folder;
    if (folder === null) return;
    made.current += 1;
    const key = `new-${made.current}`;
    if (text !== "") drafts.set(key, text);
    setCurrent({ key, target: { kind: "new", folder }, threadId: null });
  }
  /** A chat on screen from outside the chat list (a banner, a notification's link): the list closes, back to the chat. */
  function showChat(threadId: ThreadId): void {
    openChat(threadId);
    if (!nav.isReady()) return;
    nav.dispatch(DrawerActions.closeDrawer());
    (nav.navigate as (route: string, params: object) => void)("Main", { screen: "Chat" });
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
    nav.dispatch(DrawerActions.closeDrawer());
    (nav.navigate as (route: string, params: object) => void)("Main", {
      screen: "Thread",
      params: { id: thread.thread, title: "", chatId: thread.chat, folder: list.folder },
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
      const row = [...rows, ...list.elsewhere].find((each) => each.id === saved.threadId);
      if (row !== undefined) {
        setCurrent(existing(row, folder));
        return;
      }
      const live = running.find((each) => each.threadId === saved.threadId);
      if (live !== undefined) {
        setCurrent({
          key: live.threadId,
          target: { kind: "existing", threadId: live.threadId, folder: live.folder },
          threadId: live.threadId,
        });
        return;
      }
      if (!runningWaited) return;
    }
    const row = newest(rows);
    if (row !== undefined) setCurrent(existing(row, folder));
    else if (folder !== null)
      setCurrent({ key: "new-0", target: { kind: "new", folder }, threadId: null });
  }, [current, loaded, rows, folder, saved, running, runningWaited, list.elsewhere]);

  // A chat deleted elsewhere while it is on screen gives way to the newest one (or a new one). Only a chat seen on the
  // list counts: a new chat has no row until its first reply, and the list holds the newest 50 only.
  const seen = useRef(new Set<string>()).current;
  useEffect(() => {
    for (const row of rows) seen.add(row.id);
    const id = current?.threadId;
    if (!loaded || id == null || !seen.has(id) || rows.length >= 50) return;
    if (rows.some((row) => row.id === id)) return;
    const next = newest(rows);
    if (next !== undefined) setCurrent(existing(next, folder));
    else if (folder !== null) {
      made.current += 1;
      setCurrent({ key: `new-${made.current}`, target: { kind: "new", folder }, threadId: null });
    }
  }, [current, loaded, rows, folder, seen]);

  // The chat's name: from this folder's list, the other folders' rows, or the running chats (a chat of another folder,
  // opened from the list's "Running in other folders", is in neither of the first two until its folder is read).
  const shownId = current?.threadId ?? null;
  const row =
    shownId === null
      ? undefined
      : [...list.rows, ...list.elsewhere].find((each) => each.id === shownId);
  const runningTitle =
    shownId === null ? null : (running.find((each) => each.threadId === shownId)?.title ?? null);
  const title =
    row?.title ??
    runningTitle ??
    (current === null || current.key.startsWith("new-") ? "New chat" : "Chat");

  const strip = (children: ReactNode) => (
    <View style={styles.app}>
      {status === null ? null : (
        <Text style={styles.strip} accessibilityLiveRegion="polite">
          {status}
        </Text>
      )}
      {children}
    </View>
  );

  return (
    <TourProvider
      // A tour points at the chat screen: one started from Settings goes back to the chat first.
      prepare={() =>
        nav.dispatch(CommonActions.navigate({ name: "Main", params: { screen: "Chat" } }))
      }
    >
      <SideSwipeProvider value={side}>
        <View style={styles.app}>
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
              const shown = `${route?.name ?? "?"}${drawerOpen ? " + chats" : ""}`;
              crumb(`screen ${shown}`);
              smoothScreen(shown);
            }}
          >
            <Drawer.Navigator
              drawerContent={({ navigation }) => (
                <ChatDrawer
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
                  onOpenChatId={(threadId) => {
                    openChat(threadId);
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
                />
              )}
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
                    (getFocusedRouteNameFromRoute(route) ?? "Chat") === "Chat" && !detailsOpen,
                })}
              >
                {() => (
                  <Stack.Navigator>
                    <Stack.Screen name="Chat" options={{ headerShown: false }}>
                      {({ navigation }) =>
                        current === null ? (
                          <View style={[styles.app, styles.center]}>
                            {list.problem === null ? (
                              <ActivityIndicator color={colors.muted} />
                            ) : (
                              <Text style={styles.problem}>{list.problem}</Text>
                            )}
                          </View>
                        ) : (
                          <ChatScreen
                            key={current.key}
                            client={client}
                            target={current.target}
                            title={title}
                            status={status}
                            onReconnect={
                              state === "reconnecting" ? () => client.reconnectNow() : null
                            }
                            onMenu={() => navigation.dispatch(DrawerActions.openDrawer())}
                            onNew={() => startNew()}
                            onThread={(threadId) =>
                              setCurrent((was) =>
                                was?.key === current.key ? { ...was, threadId } : was,
                              )
                            }
                            onOpenFile={(folder, path) => navigation.push("File", { folder, path })}
                            onOpenThread={(thread) =>
                              navigation.push("Thread", {
                                id: thread.id,
                                title: thread.title,
                                chatId: current.threadId,
                                folder: current.target.folder,
                              })
                            }
                            onOpenChat={showChat}
                            chats={list}
                            onRoles={() => navigation.push("SettingsRoles")}
                            draft={drafts.get(current.key) ?? ""}
                            onDraft={(text) => {
                              if (text === "") drafts.delete(current.key);
                              else drafts.set(current.key, text);
                            }}
                            onGone={(unsent) => startNew(unsent ?? drafts.get(current.key) ?? "")}
                            onDetails={setDetailsOpen}
                          />
                        )
                      }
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
                            onOpenFile={(folder, path) => navigation.push("File", { folder, path })}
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
                            onOpenFile={(folder, path) => navigation.push("File", { folder, path })}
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
                            onOpenFile={(folder, path) => navigation.push("File", { folder, path })}
                            onOpenThread={(thread, folder) =>
                              navigation.push("Thread", {
                                id: thread.id,
                                title: thread.title,
                                chatId: null,
                                folder,
                              })
                            }
                          />,
                        )
                      }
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
                      options={{
                        title: "App",
                        headerBackTitle: "Settings",
                        fullScreenGestureEnabled: true,
                      }}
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
          </NavigationContainer>
          <UpdateBanner />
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
