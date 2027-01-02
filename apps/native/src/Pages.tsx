/**
 * The app's pages: the chats' own screen, and what is pushed over it (Workbench and its threads, files, the dashboard,
 * the questions, Settings). Made once: what is around them (how the link is, the room between a wide window's columns,
 * the chats themselves) reaches them by context, so a page is drawn again only for what it shows. As a part of
 * `Navigator` every page was, a thread being read too, each time the chat list or a running chat changed.
 */
import type { AppClient } from "@omp-app/client";
import type {
  AgentId,
  FolderPath,
  ThreadId,
  WorkspaceRelativePath,
  WorkThreadSummary,
} from "@omp-app/contracts";
import {
  createNativeStackNavigator,
  type NativeStackNavigationProp,
} from "@react-navigation/native-stack";
import { createContext, memo, type ReactNode, type RefObject, useContext } from "react";
import { StyleSheet, Text } from "react-native";
import { baseName } from "../../ui/src/panels/files/names";
import { agentNamed } from "../../ui/src/standing/useAgents";
import { type DashboardPart, DashboardPartScreen, DashboardScreen } from "./DashboardScreen";
import { askDetails } from "./detailsAsked";
import { FileScreen } from "./FileScreen";
import { FilesScreen } from "./FilesScreen";
import type { Place } from "./goTo";
import { type HelperPlace, HelperScreen } from "./HelperScreen";
import { SightContext } from "./inView";
import { KeyboardArea } from "./KeyboardArea";
import { KeyboardKeyPlace } from "./KeyboardKey";
import { gutterOf, READING_WIDTH } from "./layout";
import { type PanePlace, PanePlaceContext } from "./panePlace";
import { QuestionRound } from "./QuestionRound";
import { SettingsScreen } from "./SettingsScreen";
import { useScreenSight } from "./screenSight";
import { AppPartScreen, AppScreen } from "./settings/AppScreen";
import { RoleScreen } from "./settings/models/RoleScreen";
import { RolesScreen } from "./settings/models/RolesScreen";
import { lastSection, type OpenSettings, partPage } from "./settings/place";
import { SettingsColumns } from "./settings/SettingsColumns";
import { SettingsTabScreen } from "./settings/SettingsTabScreen";
import { AgentScreen } from "./standing/AgentScreen";
import { ThreadScreen } from "./ThreadScreen";
import { ToDoScreen } from "./ToDoScreen";
import { clockStyle, colors } from "./theme";
import type { ThreadToOpen } from "./threadLinks";
import { WorkbenchScreen } from "./WorkbenchScreen";

export type Screens = {
  Chat: undefined;
  Workbench: { readonly chatId: ThreadId; readonly folder: FolderPath | null };
  Thread: {
    readonly id: WorkThreadSummary["id"];
    readonly title: string;
    readonly at?: ThreadToOpen["at"];
    /** The chat the Workbench was opened from; null from the dashboard. */
    readonly chatId: ThreadId | null;
    /** The folder of the chat the Workbench was opened from. */
    readonly folder: FolderPath | null;
  };
  File: { readonly folder: FolderPath; readonly path: WorkspaceRelativePath };
  Files: { readonly folder: FolderPath; readonly dir: string };
  Dashboard: DrawerOpened;
  DashboardPart: { readonly part: DashboardPart };
  /** One of a chat's helpers (omp's subagents). */
  Helper: HelperPlace & { readonly fromDrawer?: true };
  /** An agent's page. */
  Agent: { readonly id: AgentId; readonly fromDrawer?: true };
  /**
   * Every question that waits, one at a time, over everything; `chat`: only that one's; `toDo`: those to do yourself, from
   * this one on.
   */
  Questions: { readonly toDo?: string; readonly chat?: ThreadId } | undefined;
  /** What the person has to do themselves, in a list; `chat`: only that one's. */
  ToDo: { readonly chat?: ThreadId } | undefined;
  /** `open`: the page at the right in a wide window, where none of those below is a screen of its own (`place.ts`). */
  Settings: { readonly open?: OpenSettings; readonly fromDrawer?: true } | undefined;
  /** `signIn`: at this program's sign-in (`signInPage`). */
  SettingsTab: {
    readonly tabId: string;
    readonly title: string;
    readonly signIn?: string;
    readonly fromDrawer?: true;
  };
  SettingsApp: DrawerOpened;
  /** One of the app's parts (`appParts.ts`); `back`: what it was opened over, when not the list of them. */
  SettingsPart: {
    readonly part: string;
    readonly title: string;
    readonly back?: string;
    readonly fromDrawer?: true;
  };
  SettingsRoles: DrawerOpened;
  SettingsRole: { readonly roleId: string; readonly title: string; readonly fromDrawer?: true };
};

/** What the chats' screen is given to push pages over itself. */
export type ChatsNavigation = NativeStackNavigationProp<Screens, "Chat">;

/**
 * A screen the chats drawer opens: it is there at once, under the drawer as it slides shut, so the reader sees one
 * motion; pushed with its slide as well, two screens moved in two directions at once (owner's phone, 2026-12-02). Once
 * it is shown the flag goes, so going back slides as any screen does.
 */
type DrawerOpened = { readonly fromDrawer?: true } | undefined;

/** The page one of the app's places is, opened from the chat list. */
export function pageOf(place: Exclude<Place, { readonly to: "panel" }>) {
  return place.to === "SettingsPart"
    ? ([place.to, { ...partPage(place.part).params, back: "Chat", fromDrawer: true }] as const)
    : ([place.to, { fromDrawer: true }] as const);
}

/** `gone`: the screen is on its way out as the window got wide, with nothing sliding (`asColumns`). */
function drawerOpenedOptions(route: { readonly params?: DrawerOpened }, gone = false) {
  return {
    animation: gone || route.params?.fromDrawer === true ? ("none" as const) : ("default" as const),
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

/** The questions of one chat, or with none named every chat's. */
const ofChat = (chat: ThreadId | undefined): { readonly chat?: ThreadId } =>
  chat === undefined ? {} : { chat };

const Stack = createNativeStackNavigator<Screens>();

/** What is around the pages. */
export interface PagesAround {
  /** How the link to the server is, when it is not open: a strip over each page. */
  readonly status: string | null;
  /** The room between a wide window's columns; null on a phone. */
  readonly room: PanePlace | null;
  /** The folder the chat list shows. */
  readonly folder: FolderPath | null;
}
export const PagesAroundContext = createContext<PagesAround>({
  status: null,
  room: null,
  folder: null,
});
/** The chats, as the first page shows them. */
export const ChatsContext = createContext<ReactNode>(null);

export const Pages = memo(function Pages({
  client,
  origin,
  chatsRoute,
  wide,
  onForget,
  onOpenChat,
}: {
  client: AppClient;
  /** The paired server's address (Settings → App → Server). */
  origin: string;
  /** The chats' own screen, for what is pushed over it from outside. */
  chatsRoute: RefObject<ChatsNavigation | null>;
  /** The window has columns: Settings is one screen with two of its own. */
  wide: boolean;
  onForget: () => void;
  onOpenChat: (threadId: ThreadId, folder?: FolderPath | null) => void;
}) {
  return (
    // iOS asks the page in front how the clock at the top is drawn. One that does not say answers by the dark the app is
    // built with: white on a light theme's page.
    <Stack.Navigator screenOptions={{ statusBarStyle: clockStyle() }}>
      <Stack.Screen name="Chat" options={{ headerShown: false }}>
        {({ navigation }) => {
          chatsRoute.current = navigation;
          return <Chats />;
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
        {({ route, navigation }) => (
          <Page>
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
              onAsks={(chat, what) =>
                what === "toDo"
                  ? navigation.navigate("ToDo", { chat })
                  : navigation.navigate("Questions", { chat })
              }
            />
          </Page>
        )}
      </Stack.Screen>
      <Stack.Screen
        name="Thread"
        options={({ route }) => ({
          title: route.params.title,
          fullScreenGestureEnabled: true,
        })}
      >
        {({ route, navigation }) => (
          <Page>
            <ThreadScreen
              client={client}
              id={route.params.id}
              at={route.params.at}
              chatId={route.params.chatId}
              folder={route.params.folder}
              onOpenFile={(folder, path) => navigation.push("File", { folder, path })}
              onOpenThread={(thread) =>
                navigation.push("Thread", {
                  id: thread.id,
                  title: thread.title,
                  at: thread.at,
                  chatId: route.params.chatId,
                  folder: route.params.folder,
                })
              }
              onOpenChat={(threadId) => {
                onOpenChat(threadId);
                navigation.popToTop();
              }}
            />
          </Page>
        )}
      </Stack.Screen>
      <Stack.Screen
        name="Files"
        options={({ route }) => ({
          title: route.params.dir === "" ? "Files" : baseName(route.params.dir),
          fullScreenGestureEnabled: true,
        })}
      >
        {({ route, navigation }) => (
          <Page>
            <FilesScreen
              client={client}
              folder={route.params.folder}
              dir={route.params.dir}
              onOpenFile={(path) => navigation.push("File", { folder: route.params.folder, path })}
              onOpenDir={(dir) => navigation.push("Files", { folder: route.params.folder, dir })}
            />
          </Page>
        )}
      </Stack.Screen>
      <Stack.Screen
        name="File"
        options={({ route }) => ({
          title: baseName(route.params.path),
          fullScreenGestureEnabled: true,
        })}
      >
        {({ route, navigation }) => (
          <Page>
            <FileScreen
              client={client}
              folder={route.params.folder}
              path={route.params.path}
              onOpenFile={(folder, path) => navigation.push("File", { folder, path })}
            />
          </Page>
        )}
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
        {({ navigation }) => (
          <Page>
            <DashboardScreen
              client={client}
              onOpenChat={(threadId, folder) => {
                onOpenChat(threadId, folder);
                navigation.popToTop();
              }}
              onOpenThread={(thread, folder) =>
                navigation.push("Thread", {
                  id: thread.id,
                  title: thread.title,
                  chatId: null,
                  folder,
                })
              }
              onOpenPart={(part) => navigation.push("DashboardPart", { part })}
              onAnswer={() => navigation.navigate("Questions")}
              onToDo={() => navigation.navigate("ToDo")}
            />
          </Page>
        )}
      </Stack.Screen>
      <Stack.Screen
        name="DashboardPart"
        options={({ route }) => ({
          title: route.params.part,
          headerBackTitle: "Dashboard",
          fullScreenGestureEnabled: true,
        })}
      >
        {({ route, navigation }) => (
          <Page>
            <DashboardPartScreen
              client={client}
              part={route.params.part}
              onOpenChat={(threadId, folder) => {
                onOpenChat(threadId, folder);
                navigation.popToTop();
              }}
              onOpenThread={(thread, folder) =>
                navigation.push("Thread", {
                  id: thread.id,
                  title: thread.title,
                  chatId: null,
                  folder,
                })
              }
            />
          </Page>
        )}
      </Stack.Screen>
      <Stack.Screen
        name="Helper"
        options={({ route }) => ({
          title: "",
          headerBackTitle: "Back",
          fullScreenGestureEnabled: true,
          ...drawerOpenedOptions(route),
        })}
        listeners={drawerOpenedListeners}
      >
        {({ route, navigation }) => (
          <Page>
            <HelperScreen
              key={`${route.params.chat}:${route.params.id}`}
              client={client}
              helper={route.params}
              onChat={() => {
                onOpenChat(route.params.chat, route.params.folder);
                // Its details may lie over the chat: this leads to the chat itself.
                askDetails(route.params.chat, null);
                navigation.popToTop();
              }}
            />
          </Page>
        )}
      </Stack.Screen>
      <Stack.Screen
        name="Agent"
        options={({ route }) => ({
          title: agentNamed(route.params.id),
          headerBackTitle: "Chat",
          fullScreenGestureEnabled: true,
          ...drawerOpenedOptions(route),
        })}
        listeners={drawerOpenedListeners}
      >
        {({ route, navigation }) => (
          <Page>
            <AgentScreen
              // One agent's page after another's starts anew: what was open in it is not the next one's.
              key={route.params.id}
              client={client}
              id={route.params.id}
              onOpenThread={({ id, title }, folder) =>
                navigation.push("Thread", { id, title, chatId: null, folder })
              }
              onOpenFile={(folder, path) => navigation.push("File", { folder, path })}
              onGone={() => navigation.popToTop()}
            />
          </Page>
        )}
      </Stack.Screen>
      <Stack.Screen
        name="Questions"
        options={{ headerShown: false, presentation: "fullScreenModal" }}
      >
        {({ route, navigation }) => (
          <PanePlaceContext.Provider value={null}>
            <QuestionRound
              client={client}
              chat={route.params?.chat}
              toDo={route.params?.toDo}
              onClose={() => navigation.goBack()}
              onToDo={() => {
                navigation.goBack();
                navigation.navigate("ToDo", ofChat(route.params?.chat));
              }}
              onOpenChat={(threadId) => {
                onOpenChat(threadId);
                navigation.popToTop();
              }}
            />
          </PanePlaceContext.Provider>
        )}
      </Stack.Screen>
      <Stack.Screen
        name="ToDo"
        options={({ route }) => ({
          title: "Actions for you",
          headerBackTitle: route.params?.chat === undefined ? "Dashboard" : "Chat",
          fullScreenGestureEnabled: true,
        })}
      >
        {({ route, navigation }) => (
          <Page>
            <ToDoScreen
              client={client}
              chat={route.params?.chat}
              onOpen={(toDo) =>
                navigation.navigate("Questions", { toDo, ...ofChat(route.params?.chat) })
              }
            />
          </Page>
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
        {({ route, navigation }) => (
          <Page twoColumns>
            <Around>
              {({ folder, room }) =>
                room === null ? (
                  <SettingsScreen
                    client={client}
                    folder={folder}
                    onTab={(tabId, title) => navigation.push("SettingsTab", { tabId, title })}
                    onApp={() => navigation.push("SettingsApp")}
                    onPart={(part) =>
                      navigation.push("SettingsPart", {
                        ...partPage(part).params,
                        back: "Settings",
                      })
                    }
                  />
                ) : (
                  <SettingsColumns
                    client={client}
                    origin={origin}
                    folder={folder}
                    room={room}
                    open={route.params?.open ?? lastSection()}
                    onOpen={(open) => navigation.setParams({ open })}
                    onForget={onForget}
                  />
                )
              }
            </Around>
          </Page>
        )}
      </Stack.Screen>
      <Stack.Screen
        name="SettingsApp"
        options={({ route }) => ({
          title: "App",
          headerBackTitle: "Settings",
          fullScreenGestureEnabled: true,
          ...drawerOpenedOptions(route, wide),
        })}
        listeners={drawerOpenedListeners}
      >
        {({ navigation }) => (
          <Page>
            <AppScreen
              client={client}
              onPart={(part) => navigation.push("SettingsPart", partPage(part).params)}
            />
          </Page>
        )}
      </Stack.Screen>
      <Stack.Screen
        name="SettingsPart"
        options={({ route }) => ({
          title: route.params.title,
          headerBackTitle: route.params.back ?? "App",
          fullScreenGestureEnabled: true,
          ...drawerOpenedOptions(route, wide),
        })}
        listeners={drawerOpenedListeners}
      >
        {({ route }) => (
          <Page>
            <AppPartScreen
              client={client}
              origin={origin}
              part={route.params.part}
              title={route.params.title}
              onForget={onForget}
            />
          </Page>
        )}
      </Stack.Screen>
      <Stack.Screen
        name="SettingsTab"
        options={({ route }) => ({
          title: route.params.title,
          headerBackTitle: "Settings",
          fullScreenGestureEnabled: true,
          ...drawerOpenedOptions(route, wide),
        })}
        listeners={drawerOpenedListeners}
      >
        {({ route, navigation }) => (
          <Page>
            <Around>
              {({ folder }) => (
                <SettingsTabScreen
                  client={client}
                  folder={folder}
                  tabId={route.params.tabId}
                  signIn={route.params.signIn}
                  onRoles={() => navigation.push("SettingsRoles")}
                  onRole={(roleId, title) => navigation.push("SettingsRole", { roleId, title })}
                />
              )}
            </Around>
          </Page>
        )}
      </Stack.Screen>
      <Stack.Screen
        name="SettingsRoles"
        options={({ route }) => ({
          title: "Roles and models",
          headerBackTitle: "Model",
          fullScreenGestureEnabled: true,
          ...drawerOpenedOptions(route, wide),
        })}
        listeners={drawerOpenedListeners}
      >
        {({ navigation }) => (
          <Page>
            <RolesScreen
              client={client}
              onRole={(roleId, title) => navigation.push("SettingsRole", { roleId, title })}
            />
          </Page>
        )}
      </Stack.Screen>
      <Stack.Screen
        name="SettingsRole"
        options={({ route }) => ({
          title: route.params.title,
          headerBackTitle: "Back",
          fullScreenGestureEnabled: true,
          ...drawerOpenedOptions(route, wide),
        })}
        listeners={drawerOpenedListeners}
      >
        {({ route }) => (
          <Page>
            <RoleScreen client={client} roleId={route.params.roleId} />
          </Page>
        )}
      </Stack.Screen>
    </Stack.Navigator>
  );
});

/** The chats, out of sight while a page covers them. */
function Chats(): ReactNode {
  const chats = useContext(ChatsContext);
  return <SightContext.Provider value={useScreenSight()}>{chats}</SightContext.Provider>;
}

/** What is pushed over the chats: at the reading width in the middle of a wide window, out of sight while covered. */
function Page({
  twoColumns = false,
  children,
}: {
  /** In a wide window it has columns of its own, and takes the whole width. */
  twoColumns?: boolean;
  children: ReactNode;
}): ReactNode {
  const { status, room } = useContext(PagesAroundContext);
  const sight = useScreenSight();
  return (
    <SightContext.Provider value={sight}>
      <KeyboardArea
        name="over the chats"
        alone={room === null}
        style={[
          styles.page,
          // (Told its width, as a chat is: `ChatWindow`.)
          room === null || twoColumns
            ? undefined
            : {
                width: Math.min(room.width, READING_WIDTH),
                marginLeft: gutterOf(room.width),
              },
        ]}
      >
        <PanePlaceContext.Provider value={room}>
          {status === null ? null : (
            <Text style={styles.strip} accessibilityLiveRegion="polite">
              {status}
            </Text>
          )}
          <KeyboardKeyPlace>{children}</KeyboardKeyPlace>
        </PanePlaceContext.Provider>
      </KeyboardArea>
    </SightContext.Provider>
  );
}

/** A page that shows something of what is around it. */
function Around({ children }: { children: (around: PagesAround) => ReactNode }): ReactNode {
  return children(useContext(PagesAroundContext));
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  strip: {
    color: colors.text,
    backgroundColor: colors.surface,
    fontSize: 13,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
});
