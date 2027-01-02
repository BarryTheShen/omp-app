import type { AppClient, ConnectionStateEvent } from "@omp-app/client";
import {
  type AgentId,
  AppPort,
  asSentence,
  type FolderPath,
  type RunningChat,
  RunningChatsPort,
  type ScanLink,
  type SessionFile,
  type ThreadId,
  type TodoChat,
  TodosPort,
} from "@omp-app/contracts";
import { cn } from "cn";
import { ChevronLeft, PanelLeftOpen, SquarePen } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useHotkeys } from "react-hotkeys-hook";
import { Button } from "@/components/ui/button";
import { Boundary } from "./Boundary";
import { ConnectionBanner, REFUSED_WORDS } from "./ConnectionBanner";
import { ConnectionDot } from "./ConnectionDot";
import type { ChatController, ChatTarget } from "./chat/controller";
import { deliverUnsentChats } from "./chat/deliverUnsentChats";
import { newChatsOn, OMP_ID } from "./chat/newChatsOn";
import { OpenSignIn } from "./chat/openSignIn";
import { PhoneDetailsButton } from "./chat/PhoneDetailsButton";
import { prefetchWindow } from "./chat/prefetch";
import { chatNamed } from "./chat/savedTitles";
import { forgetAllWindows } from "./chat/windowCache";
import { connect, readToken, tokenForTicket } from "./connection";
import { dashboardPlace } from "./dashboard/DashboardPlace";
import { useDashboardWaiting } from "./dashboard/waiting";
import { desktopBridge, openDesktopWindow, refusalText } from "./desktop/bridge";
import {
  useNotifySettings,
  useSettledNotifications,
  useWaitingNotifications,
} from "./desktop/notify";
import { onDesktopOpenChat } from "./desktop/openChat";
import { AddServer, ServerMenu } from "./desktop/ServerMenu";
import { runUndoKeys } from "./desktop/undo";
import { keptZoom, setDesktopZoom, stepZoom } from "./desktop/zoom";
import { DownloadsTray } from "./downloads/DownloadsTray";
import { FolderMenu } from "./folders/FolderMenu";
import {
  forgetLaunchFolder,
  keepLaunchFolder,
  keepLinkFolder,
  keptLaunchFolder,
} from "./folders/folder";
import { useFolder } from "./folders/useFolder";
import { GoalDialog } from "./goal/GoalDialog";
import { GoOnDialog } from "./goOn/GoOnDialog";
import { useRunningInbox } from "./inbox/feed";
import { inbox, setInboxOpen, useInbox } from "./inbox/inbox";
import { useReadElsewhere } from "./inbox/readElsewhere";
import { KEYS, keycap } from "./keys/table";
import { forgetLastSeen } from "./lastSeen";
import { watchLink } from "./linkCheck";
import { whenLinkQuiet } from "./linkQuiet";
import { watchStuckLink } from "./linkRescue";
import { LinkEngine } from "./links/LinkEngine";
import { embed } from "./lite/embed";
import { LiteShell } from "./lite/LiteShell";
import { isLiteView } from "./lite/lite";
import { loadable } from "./loadable";
import { startLookSync } from "./look/sync";
import { setPageErrorSink } from "./pageErrors";
import { reloadPage, traceReloads } from "./pageReload";
import { PairingScreen } from "./pairing/PairingScreen";
import { takePairingCode, takeScan } from "./pairing/pairing-api";
import { RequestPrompt } from "./pairing/RequestPrompt";
import { WordsNotice } from "./pairing/WordsNotice";
import { Palette } from "./palette/Palette";
import { Shortcuts } from "./palette/Shortcuts";
import { useRequestNotifications } from "./panels/access/requestNotifications";
import { ChatDetails } from "./panels/ChatDetails";
import { PanelRail } from "./panels/PanelRail";
import { hidePanel, showPanel, togglePanel, usePanelState } from "./panels/panel-state";
import { useToAnswer } from "./panels/workbench/questionTypes";
import { questionRound } from "./panels/workbench/RoundDialog";
import { useShowThread } from "./panels/workbench/showThread";
import { browserThreadKeep, forgetKeptThreads } from "./panels/workbench/threadKeep";
import {
  newIn,
  setThreadKeep,
  usePreloadThreads,
  useWorkbenchWaiting,
  useWorkThreadList,
} from "./panels/workbench/threads";
import { showThreadIn } from "./panels/workbench/WorkbenchPanel";
import { traceDrags } from "./perf/dragTrace";
import { traceFollow } from "./perf/followTrace";
import { traceScrolling } from "./perf/scrollTrace";
import { traceStillness } from "./perf/stillness";
import { traceViewport } from "./perf/viewportTrace";
import { isPhone, usePhone } from "./phone";
import { chatCache } from "./place/chatCache";
import { takeLinkChat } from "./place/linkChat";
import { Middle, type MiddleHandle, PlaceName, takeLeftOver } from "./place/Middle";
import { PlaceStore } from "./place/placeStore";
import { type ChatPlace, chatUnder, isFresh, NEW_CHAT, now } from "./place/places";
import { useStepCloses } from "./place/useStepCloses";
import { useNotificationOpens } from "./push/push";
import { loadKeepsChat, openAgain } from "./reloadKeepsChat";
import { SecretNotice } from "./secrets/SecretNotice";
import { keptServerCan } from "./serverCan";
import { loadSettingsData } from "./settings/data";
import type { SettingsPlace } from "./settings/SettingsPage";
import { UpdatePopup } from "./settings/UpdatePopup";
import { interviewPrompt } from "./setup/proposal";
import { SetupHost } from "./setup/SetupHost";
import { ColumnEdge, LIST_COLUMN } from "./sidebar/ColumnEdge";
import type { HelperOfChat } from "./sidebar/HelperRows";
import { type InTheMiddle, Sidebar } from "./sidebar/Sidebar";
import { useChatListSize, useNarrowForPanel } from "./sidebar/size";
import { TitleMenu } from "./sidebar/TitleMenu";
import { useChatList } from "./sidebar/useChatList";
import { useRunningChats } from "./sidebar/useRunningChats";
import { agentPlace } from "./standing/AgentPlace";
import { MessageToAll } from "./standing/MessageToAll";
import { isAgentFolder } from "./standing/useAgents";
import { setTourReveal } from "./tour/runner";
import { WhatsNewList } from "./tour/WhatsNewList";
import { UndoLine } from "./UndoLine";
import {
  ChatLinkContext,
  ThreadLinkContext,
} from "./vendor/collab-web/components/transcript/Markdown";
import { ThreadNamesContext } from "./vendor/collab-web/components/transcript/threadNames";
import { GoToVoiceContext } from "./voice/place";

/** The settings sheet, loaded a little after the app is ready (`preloadPages`). */
const settingsPage = loadable("settings", () =>
  import("./settings/SettingsPage").then((module) => module.SettingsPage),
);
const SettingsPage = settingsPage.Component;

/** The dashboard (#2836) as a phone's page, loaded a little after the app is ready (`preloadPages`). */
const dashboardPage = loadable("dashboard", () =>
  import("./dashboard/DashboardPage").then((module) => module.DashboardPage),
);
const DashboardPage = dashboardPage.Component;

/** An agent's page as a phone's, loaded as the dashboard's. */
const agentPage = loadable("agent", () =>
  import("./standing/AgentPage").then((module) => module.AgentPage),
);
const AgentPage = agentPage.Component;

/**
 * What nearly every formula is set in, 60 kB: a browser fetches a font once something is written in it, and the first
 * bracket or integral of each page was missing until its font was there.
 */
const FORMULA_FONTS = [
  "1em KaTeX_Main",
  "italic 1em KaTeX_Math",
  ...[1, 2, 3, 4].map((size) => `1em KaTeX_Size${size}`),
];

/** How long the page may wait for an idle moment once the link is quiet. */
const PRELOAD_IDLE_MS = 2_000;

/**
 * Loads Settings, omp's settings (about 260 kB) and the dashboard in the background once the app has settled, so that
 * their first open draws at once instead of fetching them first (about 400 ms on a fast network, more over a slower
 * one, and again after every release, which renames the files) and then waiting out React's hold on content that was
 * loading (`loadable`); with them the fonts of formulas. They wait for the link to go quiet (`whenLinkQuiet`): on a slow one the 140 kB they download
 * went beside the chat's open. Returns what cancels it.
 */
function preloadPages(client: AppClient): () => void {
  const load = (): void => {
    void settingsPage.preload().catch(() => undefined);
    void import("./settings/data").then((data) => data.loadSettingsData()).catch(() => undefined);
    void dashboardPage.preload().catch(() => undefined);
    void dashboardPlace.preload().catch(() => undefined);
    void agentPage.preload().catch(() => undefined);
    void agentPlace.preload().catch(() => undefined);
    void questionRound.preload().catch(() => undefined);
    for (const font of FORMULA_FONTS) void document.fonts.load(font).catch(() => undefined);
  };
  let idle: number | undefined;
  const stop = whenLinkQuiet(client, () => {
    if (typeof window.requestIdleCallback === "function")
      idle = window.requestIdleCallback(load, { timeout: PRELOAD_IDLE_MS });
    else load();
  });
  return () => {
    stop();
    if (idle !== undefined) window.cancelIdleCallback(idle);
  };
}

type Connection =
  | { readonly kind: "connecting" }
  | { readonly kind: "no-link" }
  | { readonly kind: "pairing"; readonly linkRefused: boolean }
  | { readonly kind: "failed"; readonly message: string }
  | {
      readonly kind: "refused";
      /** `used`: the link's ticket was used before, or is too old. */
      readonly refusal: NonNullable<ConnectionStateEvent["refusal"]> | "used";
    }
  | { readonly kind: "ready"; readonly client: AppClient; readonly folder: FolderPath };

/** Connects with the page's launch link, or as a paired device, then shows the app; a device not paired pairs first. */
export function App(): ReactNode {
  const [connection, setConnection] = useState<Connection>({ kind: "connecting" });
  // A QR code's one-time code, out of the address at once: a paired device that scans one keeps a clean address.
  const scannedCode = useRef<string | null>(null);
  const scan = useRef<ScanLink | null>(null);
  const ticket = useRef<ReturnType<typeof tokenForTicket>>(undefined);

  // Before the first paint: a browser that kept the app shows it in its first frame.
  useLayoutEffect(() => {
    keepLinkFolder();
    setThreadKeep(browserThreadKeep);
    scannedCode.current ??= takePairingCode();
    scan.current ??= takeScan();
    ticket.current ??= tokenForTicket();
    let token = readToken();
    let ticketUsed = false;
    let active = true;
    let stop = (): void => undefined;
    const start = (device: string | null): void => {
      const client = connect(token, device);
      // The page's errors go to the debug log over this connection, once it opens.
      setPageErrorSink((report) => client.port(AppPort).reportClientError(report));
      // A refusal shows at once, in place of the app this browser kept too: a device not paired pairs; a refused link
      // says why. Once the link was welcomed the app stays, under the banner's words.
      let welcomed = false;
      const stopWatching = client.onConnectionState(({ state, refusal }) => {
        if (state === "open") welcomed = true;
        if (!active || refusal === undefined) return;
        // What this browser kept of the server belonged to a pairing it no longer has. What was typed here and not sent
        // stays: it is this person's, and a device paired anew has it back.
        if (refusal === "unpaired") {
          forgetAllWindows();
          forgetKeptThreads();
          forgetLastSeen();
          forgetLaunchFolder();
        }
        setConnection((now) => {
          if (now.kind === "ready" && welcomed) return now;
          if (ticketUsed) return { kind: "refused", refusal: "used" };
          if (refusal === "unpaired") return { kind: "pairing", linkRefused: false };
          // A server from before pairing refuses a page with no link as an invalid one.
          if (refusal === "invalid" && token === null) return { kind: "no-link" };
          return { kind: "refused", refusal };
        });
      });
      // The app shows with what this browser kept of it (its launch folder here, what the server can do in
      // `connection.ts`; the chats, their messages and the panels keep their own) before its link is up, and what it asks
      // meanwhile goes out once it is. The page used to stay empty until the server's welcome: two seconds of every
      // reload on a bad line, and all of them on a dead one (Dec 22). `serverInfo` below only corrects the folder.
      const kept = keptLaunchFolder();
      if (kept !== null && keptServerCan() !== undefined)
        setConnection({ kind: "ready", client, folder: kept });
      void (async () => {
        try {
          const info = await client.port(AppPort).serverInfo({});
          keepLaunchFolder(info.launchFolder);
          if (active)
            setConnection((now) =>
              now.kind === "ready" && now.folder === info.launchFolder
                ? now
                : { kind: "ready", client, folder: info.launchFolder },
            );
        } catch (error) {
          // The call fails when the server refuses the page: the screen the refusal chose (pairing, no link, its words)
          // stays. A refusal that comes after the failure replaces it (above). An app shown already stays: its link
          // comes back by itself.
          if (active)
            setConnection((now) =>
              now.kind === "refused" ||
              now.kind === "pairing" ||
              now.kind === "no-link" ||
              now.kind === "ready"
                ? now
                : {
                    kind: "failed",
                    message: error instanceof Error ? error.message : String(error),
                  },
            );
        }
      })();
      stop = () => {
        setPageErrorSink(undefined);
        stopWatching();
        client.dispose();
      };
    };
    if (ticket.current !== undefined) {
      ticket.current.then(
        (found) => {
          if (!active) return;
          // A used one leaves what this browser has of its own: the token of a tab it brought back, or a paired key.
          ticketUsed = found === null;
          token = found ?? token;
          start(null);
        },
        (error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          if (active) setConnection({ kind: "failed", message });
        },
      );
      // A panel whose host keeps its key (`/lite?embed=1`, `lite/embed.ts`) signs in with the key the host's hello brings.
    } else if (token === null && embed?.keepsCredential === true) {
      void embed.credential().then((device) => {
        if (active) start(device);
      });
    } else start(null);
    return () => {
      active = false;
      stop();
    };
  }, []);

  // A link pasted into this tab changes only the address's `#token=…`, which loads nothing: reload to read the token.
  useEffect(() => {
    const onHashChange = (): void => {
      const params = new URLSearchParams(window.location.hash.slice(1));
      if (params.get("token") || params.get("ticket")) reloadPage("launch-link");
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  // Settings and the dashboard load in the background once the full app is up, so they open at once.
  const readyClient = connection.kind === "ready" && !isLiteView() ? connection.client : null;
  useEffect(() => (readyClient === null ? undefined : preloadPages(readyClient)), [readyClient]);

  if (connection.kind === "pairing") {
    return (
      <PairingScreen
        linkRefused={connection.linkRefused}
        scannedCode={scannedCode.current}
        scan={scan.current}
      />
    );
  }
  if (connection.kind === "no-link") {
    return <Note>Open the app with the link omp-app printed.</Note>;
  }
  if (connection.kind === "failed") {
    return <Note>Could not reach the server. {asSentence(connection.message)}</Note>;
  }
  if (connection.kind === "refused") {
    if (connection.refusal !== "unpaired" && connection.refusal !== "origin") {
      return (
        <div data-omp-app="true" className="grid h-full place-items-center px-6 text-center">
          <div className="flex flex-col items-center gap-3">
            <p className="max-w-prose text-t3">{REFUSED_WORDS[connection.refusal]}</p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setConnection({ kind: "pairing", linkRefused: true })}
            >
              Pair this device instead
            </Button>
          </div>
        </div>
      );
    }
    return <Note>{REFUSED_WORDS[connection.refusal]}</Note>;
  }
  if (connection.kind === "connecting") {
    return <Note>Connecting…</Note>;
  }
  // The lite view (#2843): one chat for another app's side panel, on the same connection and sign-in.
  // Keyed by the launch folder: one the server corrects (it was started in another folder since) starts afresh.
  if (isLiteView())
    return (
      <LiteShell
        key={connection.folder}
        client={connection.client}
        launchFolder={connection.folder}
      />
    );
  return (
    <Shell key={connection.folder} client={connection.client} launchFolder={connection.folder} />
  );
}

/** What says where a chat is: its file and its folder. */
interface ChatLists {
  readonly sessions: readonly SessionFile[];
  readonly running: readonly RunningChat[];
  /** The folder of `sessions`. */
  readonly folder: FolderPath;
}

/** A chat as a place: what leads to it by its id alone (a notice, a link, a thread) finds its file and folder here. */
function chatPlace(
  { threadId: id, sessionFile, folder }: Omit<Extract<ChatTarget, { kind: "existing" }>, "kind">,
  { sessions, running, folder: listed }: ChatLists,
): ChatPlace {
  const saved = sessions.find((session) => session.id === id);
  const runs = running.find((chat) => chat.threadId === id);
  return {
    kind: "chat",
    id,
    file: sessionFile ?? saved?.sessionFile ?? runs?.sessionFile ?? null,
    folder: folder ?? (saved === undefined ? runs?.folder : undefined) ?? listed,
  };
}

/** Whether this page has begun already: a server that corrects its launch folder has the app drawn anew. */
let begun = false;

/** Where the page begins: at the chat its address names, on a phone's launch at New chat, else where it was. */
function startPlaces(lists: ChatLists): PlaceStore {
  const places = new PlaceStore({ folder: lists.folder });
  const linked = takeLinkChat();
  if (linked !== null) {
    places.go({ place: chatPlace({ threadId: linked.chat, sessionFile: null }, lists) });
    if (linked.thread !== null) {
      showThreadIn(linked.chat, linked.thread);
      showPanel("workbench");
    }
  } else if (isPhone() && !loadKeepsChat && !begun) {
    places.freshIn(lists.folder);
    places.go({ place: NEW_CHAT });
  }
  begun = true;
  return places;
}

/**
 * The chosen folder's chats beside the one place shown (`place/Middle.tsx`): a chat, the dashboard, an agent's page. On a
 * phone, the list or the place.
 */
function Shell({
  client,
  launchFolder,
}: {
  readonly client: AppClient;
  readonly launchFolder: FolderPath;
}): ReactNode {
  const choice = useFolder(client, launchFolder);
  const { folder } = choice;
  const list = useChatList(client, folder);
  // The chats that run on the server, from every folder (D1).
  const running = useRunningChats(client);
  const lists = useRef<ChatLists>({ sessions: list.sessions, running, folder });
  lists.current = { sessions: list.sessions, running, folder };
  const [places] = useState(() => startPlaces(lists.current));
  useEffect(() => places.follow(), [places]);
  const state = useSyncExternalStore(places.subscribe, places.getSnapshot);
  const here = now(state);
  const middle = useRef<MiddleHandle>(null);
  /** The chat in the middle, or under what lies over it: the side panel's, the rail's and the settings'. */
  const [shownChat, setShownChat] = useState<ChatController | null>(null);
  useRunningInbox(running, (id) => middle.current?.holds(id) ?? false);
  useReadElsewhere(client);
  /** The chats that wait for you, by their names. */
  const waiting = useMemo(
    () =>
      new Map(
        running
          .filter((chat) => chat.state === "waiting")
          .map((chat) => [chat.threadId, chatNamed(chat.threadId, chat.title)]),
      ),
    [running],
  );
  useWaitingNotifications(waiting);
  // A turn that ends while the window is in the background, as omp's terminal notifies it (V19b).
  useSettledNotifications(useInbox(), useNotifySettings(client, folder));
  // A link that stopped answering shows as such and is opened again (#2789).
  useRequestNotifications(client);
  useEffect(() => watchLink(client), [client]);
  useEffect(() => watchStuckLink(client), [client]);
  useEffect(() => deliverUnsentChats(client, launchFolder), [client, launchFolder]);
  // The look for every device or this one (V258), kept in step with the server.
  useEffect(() => startLookSync(client), [client]);
  // How smoothly this page scrolls, measured on a sample of scrolls and kept in the server's debug log.
  useEffect(
    () =>
      traceScrolling((trace) => {
        client.noteTrace(trace);
      }),
    [client],
  );
  // How a phone's page fits around its keyboard, measured at each change and kept in the server's debug log.
  useEffect(
    () =>
      traceViewport((trace) => {
        client.noteTrace(trace);
      }),
    [client],
  );
  // How smoothly a resize follows the pointer (the chat list's edge, the side panel's), measured on each drag and kept in
  // the server's debug log.
  useEffect(
    () =>
      traceDrags((trace) => {
        client.noteTrace(trace);
      }),
    [client],
  );
  // A transcript that leaves its end with nothing from the reader to explain it (#2778), kept in the server's debug log.
  useEffect(
    () =>
      traceFollow((trace) => {
        client.noteTrace(trace);
      }),
    [client],
  );
  // A text that goes back down under a reader who follows it, which looks like flashing (Dec 27), kept there too.
  useEffect(
    () =>
      traceStillness((trace) => {
        client.noteTrace(trace);
      }),
    [client],
  );
  // The page's own reloads, watched, in the server's debug log (`pageReload.ts`: an iPhone's Home Screen app could keep
  // a reload from finishing).
  useEffect(
    () =>
      traceReloads(
        (trace) => client.noteTrace(trace),
        (name, ms) => client.noteEvent({ type: "wait", name, ms }),
      ),
    [client],
  );
  const phone = usePhone();
  /** A phone shows one of the two: the list of chats, or the place it lies over. */
  const listInFront = phone && here.list === true;
  const showList = useCallback(
    (inFront: boolean) => {
      const { place } = now(places.getSnapshot());
      places.go(inFront ? { place, list: true } : { place });
    },
    [places],
  );
  const [palette, setPalette] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [whatsNew, setWhatsNew] = useState(false);
  const [toAll, setToAll] = useState(false);
  /** The chat the goal dialog sets a goal for, while it is open. */
  const [goalFor, setGoalFor] = useState<ChatController | null>(null);
  const [settings, setSettings] = useState(openAgain === "settings");
  const [settingsPlace, setSettingsPlace] = useState<SettingsPlace>("app");
  /** Loaded once opened, so its closing keeps its words in place. */
  const [settingsLoaded, setSettingsLoaded] = useState(settings);
  /** The chat shown when the settings opened: provider sign-in runs in it. */
  const [settingsChat, setSettingsChat] = useState<ChatController | null>(null);
  /** A phone's dashboard, which fills the screen; a computer's is a place in the middle. */
  const [dashboard, setDashboard] = useState(openAgain === "dashboard");
  /** Loaded once opened, as the settings are. */
  const [dashboardLoaded, setDashboardLoaded] = useState(dashboard);
  // A tour's step whose element is on the phone's other screen brings that screen in front: the chat, or the list, out
  // from under the settings and What's new (#2823).
  useEffect(() => {
    setTourReveal((element) => {
      if (!isPhone()) return;
      if (element.closest('[data-tour="middle"]') !== null) showList(false);
      else if (element.closest('nav[aria-label="Chats"]') !== null) showList(true);
      else return;
      setSettings(false);
      setWhatsNew(false);
    });
    return () => setTourReveal(null);
  }, [showList]);
  const openSettings = useCallback(
    (place: SettingsPlace) => {
      // They are omp's: a chat of another program has none of them to set.
      setSettingsChat(shownChat?.harness === undefined ? shownChat : null);
      setSettingsPlace(place);
      setSettingsLoaded(true);
      setSettings(true);
    },
    [shownChat],
  );
  const showSettings = useCallback(() => openSettings("app"), [openSettings]);
  const openSignIn = useCallback(
    (program: string) => openSettings({ signIn: program }),
    [openSettings],
  );
  const showSearchSettings = useCallback(() => openSettings("search"), [openSettings]);
  const showServers = useCallback(() => openSettings("server"), [openSettings]);
  // The desktop window's bridge (null in a browser); the page's globals do not change while it runs.
  const [desktopBridgeNow] = useState(desktopBridge);
  // The Add a server dialog, opened from the side bar's server menu or the palette.
  const [addingServer, setAddingServer] = useState(false);
  const addServer = useCallback(() => setAddingServer(true), []);
  /** New chat, in this folder: there is one that was not begun, so what stands in its box comes along. */
  const newChat = useCallback(
    (into: FolderPath): void => {
      places.freshIn(into);
      places.go({ place: NEW_CHAT });
      void takeLeftOver(places);
    },
    [places],
  );
  /** New chat by its key or from the palette: in the folder of the chat shown, unless that is an agent's. */
  const newChatBeside = useCallback((): void => {
    const shown = chatUnder(places.getSnapshot());
    newChat(
      shown?.kind === "chat" && !isAgentFolder(shown.folder) ? shown.folder : lists.current.folder,
    );
  }, [places, newChat]);
  // Another folder chosen while the new chat is in the middle: it begins there.
  const folderBefore = useRef(folder);
  useEffect(() => {
    if (folderBefore.current === folder) return;
    folderBefore.current = folder;
    if (isFresh(now(places.getSnapshot()).place)) places.freshIn(folder);
  }, [places, folder]);
  const openChat = useCallback(
    (target: ChatTarget): void => {
      if (target.kind === "new") newChat(target.folder);
      else places.go({ place: chatPlace(target, lists.current) });
    },
    [places, newChat],
  );
  /**
   * The setup's AI round: a new chat whose first message asks omp to interview the person and propose omp settings
   * (`setup/proposal.ts`), sent as soon as the new chat's box is there.
   */
  const fineTune = useCallback(() => {
    void loadSettingsData().then(({ settings }) => {
      const text = interviewPrompt(settings);
      newChat(folder);
      // They are omp's settings: whatever new chats run on, this one asks omp.
      if (newChatsOn(client).getSnapshot().programs.length > 0)
        places.runOn(places.getSnapshot().fresh.key, OMP_ID);
      const until = Date.now() + 10_000;
      const send = (): void => {
        const shown = middle.current?.focused();
        if (
          shown?.controller.isNew === true &&
          shown.controller.harness === undefined &&
          shown.composer !== undefined
        )
          shown.composer.suggest(text);
        else if (Date.now() < until) window.setTimeout(send, 100);
      };
      // Once the new chat is drawn, whose folder may be another than the one it had.
      window.setTimeout(send, 0);
    });
  }, [newChat, folder, places, client]);
  const openById = useCallback(
    (threadId: ThreadId) => openChat({ kind: "existing", threadId, sessionFile: null }),
    [openChat],
  );
  // A tap on one of the app's own notifications while the app is open opens its chat here.
  useNotificationOpens(client, openById);
  // A link to a chat that the desktop window was given.
  useEffect(() => onDesktopOpenChat(openById), [openById]);
  /** The agent whose page fills a phone's screen; a computer's is a place in the middle. */
  const [agent, setAgent] = useState<AgentId | null>(null);
  const showAgent = useCallback(
    (id: AgentId) => {
      if (isPhone()) setAgent(id);
      else places.go({ place: { kind: "agent", id } });
    },
    [places],
  );
  const showHelper = useCallback(
    (target: ChatTarget, { id, file }: HelperOfChat) => {
      if (target.kind === "new") return;
      places.go({ place: { kind: "helper", id, file, chat: chatPlace(target, lists.current) } });
    },
    [places],
  );
  // A Workbench thread shown in its chat: from a link to it or a thread id in a text.
  const threads = useShowThread(client, openById, showAgent);
  /**
   * A chat that is no more, or no longer runs: nothing here holds it, and a page that shows it moves on. The returned undo
   * is for one that was not deleted after all.
   */
  const forget = useCallback(
    (id: ThreadId): (() => void) => {
      chatCache.forget(id);
      return places.forget({ kind: "chat", id });
    },
    [places],
  );
  /** Stops a running chat (D1), which stays in its folder's list. */
  const stopRunning = useCallback(
    async (id: ThreadId): Promise<void> => {
      await client.port(RunningChatsPort).stop({ threadId: id });
      forget(id);
    },
    [client, forget],
  );
  /** Opens the inbox; on a phone the list of chats shows first, where the bell is. */
  const showInbox = useCallback(() => {
    if (isPhone()) showList(true);
    setInboxOpen(true);
  }, [showList]);
  const showShortcuts = useCallback(() => setShortcuts(true), []);
  const showWhatsNew = useCallback(() => setWhatsNew(true), []);
  /** Every chat's open questions and the to-dos due, counted on the dashboard's buttons (D7). */
  const dashboardWaiting = useDashboardWaiting(client);
  /** Workbench's threads, for the rail: its button counts the shown chat's that wait on you. */
  const workThreads = useWorkThreadList(client);
  const toAnswer = useToAnswer(client);
  /** A chat's row menu: an item named after the chat, linked to it, in the dashboard's to-do list. */
  const addChatTodo = useCallback(
    async (chat: TodoChat): Promise<void> => {
      await client.port(TodosPort).add({ title: chat.title ?? "A chat", chat });
    },
    [client],
  );
  const showDashboard = useCallback(() => {
    if (!isPhone()) {
      places.go({ place: { kind: "dashboard" } });
      return;
    }
    setDashboardLoaded(true);
    setDashboard(true);
  }, [places]);
  const inDashboard = !phone && here.place.kind === "dashboard" && here.file === undefined;
  /** The dashboard by its button and its key: pressed while it is shown, they give back what was shown before it. */
  const toggleDashboard = useCallback(() => {
    if (dashboard) setDashboard(false);
    else if (inDashboard) places.leave();
    else showDashboard();
  }, [dashboard, inDashboard, places, showDashboard]);
  const anywhere = { enableOnFormTags: true, preventDefault: true } as const;
  useHotkeys(KEYS.newChat.hotkey, newChatBeside, { ...anywhere, enabled: !phone });
  useHotkeys(KEYS.palette.hotkey, () => setPalette((open) => !open), anywhere);
  useHotkeys(KEYS.shortcuts.hotkey, () => setShortcuts((open) => !open), anywhere);
  useHotkeys(KEYS.dashboard.hotkey, toggleDashboard, anywhere, [toggleDashboard]);
  // The desktop window opens another window; a browser keeps its own use of the key. A refusal passes as a toast, as
  // the failure of any action just taken does.
  const newWindow = useCallback(() => {
    const bridge = desktopBridge();
    if (bridge === null) return;
    openDesktopWindow(bridge).catch((failure: unknown) =>
      middle.current?.focused()?.controller.store.toast(refusalText(failure), "error"),
    );
  }, []);
  useHotkeys(KEYS.newWindow.hotkey, newWindow, { ...anywhere, enabled: desktopBridge() !== null });
  // The desktop window's zoom, kept for the next start (#2776); a browser zooms its own pages.
  const zoomTo = useCallback((next: (current: number) => number) => {
    const bridge = desktopBridge();
    if (bridge === null) return;
    setDesktopZoom(bridge, next(keptZoom())).catch((failure: unknown) =>
      middle.current?.focused()?.controller.store.toast(refusalText(failure), "error"),
    );
  }, []);
  useEffect(() => {
    const bridge = desktopBridge();
    const kept = keptZoom();
    if (bridge !== null && kept !== 1) void setDesktopZoom(bridge, kept).catch(() => undefined);
  }, []);
  const desktopKeys = { ...anywhere, enabled: desktopBridge() !== null };
  // A browser has its own keys and buttons for these.
  useHotkeys(KEYS.back.hotkey, () => places.step(-1), desktopKeys);
  useHotkeys(KEYS.forward.hotkey, () => places.step(1), desktopKeys);
  useHotkeys(KEYS.zoomIn.hotkey, () => zoomTo((level) => stepZoom(level, 1)), desktopKeys);
  useHotkeys(KEYS.zoomOut.hotkey, () => zoomTo((level) => stepZoom(level, -1)), desktopKeys);
  useHotkeys(KEYS.zoomReset.hotkey, () => zoomTo(() => 1), desktopKeys);
  // The window's engine maps no key to undo or redo in text fields (#2792); a browser maps them itself.
  useEffect(() => (desktopBridge() === null ? undefined : runUndoKeys()), []);
  useHotkeys(KEYS.sidePanel.hotkey, togglePanel, anywhere);
  // Workbench from anywhere: the side panel opens on it, and the keys go to its first thread (else its search), where its
  // own keys work (`panels/workbench/keys.ts`).
  useHotkeys(
    KEYS.workbench.hotkey,
    () => {
      showPanel("workbench");
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          const list = document.querySelector("[data-wb-list]");
          (
            list?.querySelector<HTMLElement>("[data-wb-open]") ??
            list?.querySelector<HTMLElement>("[data-wb-search]")
          )?.focus();
        }),
      );
    },
    anywhere,
  );
  /** The chat list's width and whether it is hidden, on a desktop (#2805); a phone keeps its own list screen. */
  const chatList = useChatListSize();
  const sidePanel = usePanelState();
  /**
   * A side panel open in a window too narrow for it beside the list and the chat (#8): the list and the panel take
   * turns, so the chat keeps its room. The list steps aside while the panel is open; Show or the list's key brings it
   * back and closes the panel. Stepping aside never changes the list's kept setting.
   */
  const narrow = useNarrowForPanel(chatList.width);
  const crowded = !phone && sidePanel.open && narrow;
  const listHidden = !phone && (chatList.hidden || crowded);
  const toggleList = useCallback(() => {
    if (!crowded) {
      chatList.toggle();
      return;
    }
    hidePanel();
    if (chatList.hidden) chatList.toggle();
  }, [crowded, chatList.hidden, chatList.toggle]);
  useHotkeys(
    KEYS.chatList.hotkey,
    () => {
      if (!phone) toggleList();
    },
    anywhere,
    [phone, toggleList],
  );
  /** On a phone the shown chat's details fill the screen in its place (`ChatDetails`), from the panel state. */
  const details = phone && sidePanel.open;
  // A phone starts on its chat, never on details a closed page left open.
  useEffect(() => {
    if (isPhone()) hidePanel();
  }, []);
  /** What is in the middle, for the list's marks. */
  const under = chatUnder(state);
  const inTheMiddle: InTheMiddle = {
    chat: here.place.kind === "chat" ? here.place.id : null,
    under: under?.kind === "chat" ? under.id : null,
    agent: here.place.kind === "agent" ? here.place.id : null,
    helper: here.place.kind === "helper" ? { chat: here.place.chat.id, id: here.place.id } : null,
  };
  const waitsElsewhere = [...waiting.keys()].some((id) => id !== inTheMiddle.chat);
  const inView = here.file === undefined && !listInFront && !details ? inTheMiddle.chat : null;
  // The chat you are in is seen: what it settled with leaves the inbox when you go to it, and when the page comes to the
  // front with it shown.
  useEffect(() => {
    const look = (): void => {
      if (document.visibilityState === "visible" && document.hasFocus()) inbox.seen(inView);
    };
    look();
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [inView]);
  useEffect(
    () =>
      shownChat?.shown.startRead(
        () =>
          shownChat.threadId === inView &&
          document.visibilityState === "visible" &&
          document.hasFocus(),
      ),
    [shownChat, inView],
  );
  /** What of the chat shown waits on you: on the rail's Workbench button, on a phone on its Details button. */
  const shownWaiting = useWorkbenchWaiting(shownChat, workThreads, toAnswer);
  const shownNew = newIn(shownChat?.threadId ?? null, workThreads);
  // Once it is live, its open threads are read and kept current: any of them opens at once.
  usePreloadThreads(client, shownChat);
  // A step back closes what lies over the app, the last opened first.
  useStepCloses(places, details, hidePanel);
  useStepCloses(places, dashboard, () => setDashboard(false));
  useStepCloses(places, agent !== null, () => setAgent(null));
  useStepCloses(places, settings, () => setSettings(false));
  useStepCloses(places, whatsNew, () => setWhatsNew(false));
  useStepCloses(places, shortcuts, () => setShortcuts(false));
  useStepCloses(places, palette, () => setPalette(false));
  useStepCloses(places, goalFor !== null, () => setGoalFor(null));
  useStepCloses(places, addingServer, () => setAddingServer(false));
  useHotkeys(
    KEYS.settings.hotkey,
    () => {
      if (settings) {
        setSettings(false);
        return;
      }
      showSettings();
    },
    anywhere,
    [settings, showSettings],
  );
  return (
    <div
      className={cn(
        "grid h-full max-sm:grid-cols-1",
        // The last column is the side panel's rail, at the window's right edge; the panel opens in the middle's column. It
        // is 40 wide, or its buttons' width where they are larger (44 on a tablet, a finger's size: #2810). The first is
        // the chat list (#2805): hidden, at the width it was given, or the layout's own.
        listHidden
          ? "grid-cols-[minmax(0,1fr)_minmax(40px,auto)]"
          : chatList.width === null
            ? "grid-cols-[244px_minmax(0,1fr)_minmax(40px,auto)] max-[1360px]:grid-cols-[224px_minmax(0,1fr)_minmax(40px,auto)]"
            : "grid-cols-[var(--list-width)_minmax(0,1fr)_minmax(40px,auto)]",
      )}
      style={
        chatList.width === null
          ? undefined
          : ({ "--list-width": `${chatList.width}px` } as CSSProperties)
      }
      data-app-root="true"
    >
      {/* The app's one link engine (`links/LinkEngine.tsx`): every rendered text follows its links the same way. */}
      <LinkEngine client={client} over={places.over}>
        <ThreadLinkContext value={threads.show}>
          <ChatLinkContext value={openById}>
            <ThreadNamesContext value={threads.names}>
              <GoToVoiceContext value={threads.goToVoice}>
                <OpenSignIn value={openSignIn}>
                  <ConnectionBanner client={client} onChangeServer={showServers} />
                  <UpdatePopup client={client} />
                  <DownloadsTray />
                  <RequestPrompt client={client} />
                  <SecretNotice client={client} />
                  <WordsNotice client={client} />
                  <Sidebar
                    client={client}
                    folderMenu={<FolderMenu client={client} choice={choice} />}
                    folder={folder}
                    home={choice.home}
                    list={list}
                    running={running}
                    middle={inTheMiddle}
                    hidden={(phone && !listInFront) || listHidden}
                    onOpen={openChat}
                    onNewChat={() => newChat(folder)}
                    // A chat this page still holds open shows without its file: reading it ahead would be a read for nothing.
                    onPrefetch={(session) => {
                      if (!chatCache.holds(client, session.id))
                        prefetchWindow(client, session.id, session.sessionFile);
                    }}
                    onDelete={forget}
                    onSettings={showSettings}
                    onSearchSettings={showSearchSettings}
                    onAgent={showAgent}
                    onHelper={showHelper}
                    onAllHelpers={(target) => {
                      openChat(target);
                      showPanel("agents");
                    }}
                    onToAll={() => setToAll(true)}
                    onDashboard={showDashboard}
                    dashboardWaiting={dashboardWaiting}
                    onAddTodo={addChatTodo}
                    onStopRunning={stopRunning}
                    onWhatsNew={showWhatsNew}
                    onShortcuts={showShortcuts}
                    places={places}
                    phone={phone}
                    connection={
                      // In the desktop window the line also says which server it shows, and switches to another.
                      desktopBridgeNow !== null && !phone ? (
                        <ServerMenu
                          client={client}
                          bridge={desktopBridgeNow}
                          onAddServer={addServer}
                        />
                      ) : (
                        <ConnectionDot client={client} line={!phone} />
                      )
                    }
                    edge={
                      phone ? undefined : (
                        <ColumnEdge
                          column={LIST_COLUMN}
                          width={chatList.width}
                          onResize={chatList.resize}
                        />
                      )
                    }
                    onHide={phone ? undefined : toggleList}
                  />
                  <main
                    data-tour="middle"
                    className={cn(
                      // z-1: over the unseen sheet an open menu lays on the page. A click here closes the menu and does what it
                      // is for; the sheet would take it, and only the next one would.
                      "relative z-1 my-1.5 mr-1.5 flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-l2 bg-panel max-sm:m-0 max-sm:rounded-none max-sm:border-0",
                      listInFront && !details && "hidden",
                      listHidden && "ml-1.5",
                    )}
                  >
                    {phone && !details && (
                      // The phone's top bar: back to the list (marked while another chat waits on you), the chat's name, its
                      // details, a new chat.
                      <div
                        data-tour="phone-top-bar"
                        className="flex h-11 shrink-0 items-center gap-1 px-1"
                      >
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-11 shrink-0 text-t2"
                          aria-label={waitsElsewhere ? "Chats, one waiting for you" : "Chats"}
                          onClick={() => showList(true)}
                        >
                          <ChevronLeft />
                          {/* On the narrowest phones the chat's name needs the room more. */}
                          <span className="max-[359px]:hidden">Chats</span>
                          {waitsElsewhere && (
                            <span className="size-1.5 rounded-full bg-live" aria-hidden="true" />
                          )}
                        </Button>
                        {here.place.kind !== "chat" && here.place.kind !== "new" ? (
                          // A chat's helper; the dashboard or an agent's page of a window that was wide: a phone's own fill
                          // its screen.
                          <h1 className="min-w-0 flex-1 truncate text-center text-sm font-medium text-t1">
                            <PlaceName place={here.place} controller={shownChat} />
                          </h1>
                        ) : (
                          <TitleMenu
                            client={client}
                            list={list}
                            focused={inTheMiddle.chat}
                            onDelete={forget}
                          />
                        )}
                        <PhoneDetailsButton
                          chat={shownChat}
                          waiting={shownWaiting}
                          fresh={shownNew}
                          onOpen={(panel) => showPanel(panel ?? sidePanel.panel)}
                        />
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-11 shrink-0 text-t2"
                          aria-label="New chat"
                          onClick={() => newChat(folder)}
                        >
                          <SquarePen />
                        </Button>
                      </div>
                    )}
                    {details && (
                      <ChatDetails
                        client={client}
                        folder={folder}
                        chat={shownChat}
                        openGoal={setGoalFor}
                        openChat={(target) => {
                          hidePanel();
                          openChat(target);
                        }}
                        onBack={() => {
                          hidePanel();
                          showList(false);
                        }}
                      />
                    )}
                    {/* Kept while the details show, hidden, so the chat is as it was when they close. */}
                    <div className={cn("flex min-h-0 flex-1 flex-col", details && "hidden")}>
                      <Middle
                        ref={middle}
                        client={client}
                        places={places}
                        folder={folder}
                        phone={phone}
                        panel={!phone && sidePanel.open ? sidePanel.panel : null}
                        leading={
                          listHidden ? (
                            <Button
                              data-tour="chat-list-show"
                              variant="ghost"
                              size="icon-sm"
                              className="shrink-0 text-t3 hover:text-t1"
                              aria-label="Show the chat list"
                              title={`Show the chat list  ${keycap(KEYS.chatList)}`}
                              onClick={toggleList}
                            >
                              <PanelLeftOpen />
                            </Button>
                          ) : undefined
                        }
                        onChat={setShownChat}
                        onOpenChat={openChat}
                        onGoal={setGoalFor}
                        onThread={threads.show}
                      />
                    </div>
                  </main>
                  {!phone && (
                    <PanelRail
                      chat={shownChat}
                      onDashboard={toggleDashboard}
                      dashboardShown={inDashboard}
                      dashboardWaiting={dashboardWaiting}
                      workbenchWaiting={shownWaiting}
                      workThreads={workThreads}
                    />
                  )}
                  <Palette
                    open={palette}
                    onOpenChange={setPalette}
                    client={client}
                    list={list}
                    places={places}
                    middle={middle}
                    folder={folder}
                    onOpenChat={openChat}
                    onNewChat={newChatBeside}
                    onShortcuts={showShortcuts}
                    onSetGoal={setGoalFor}
                    onSettings={showSettings}
                    onDashboard={showDashboard}
                    onAddServer={addServer}
                    onNewWindow={newWindow}
                    onInbox={showInbox}
                    onWhatsNew={showWhatsNew}
                    onToAll={() => setToAll(true)}
                  />
                  {desktopBridgeNow !== null && (
                    <AddServer
                      bridge={desktopBridgeNow}
                      open={addingServer}
                      onOpenChange={setAddingServer}
                    />
                  )}
                  <Shortcuts open={shortcuts} onOpenChange={setShortcuts} />
                  <UndoLine />
                  <WhatsNewList open={whatsNew} onOpenChange={setWhatsNew} places={places} />
                  <SetupHost
                    client={client}
                    onSignIn={showSettings}
                    onOpening={() => setSettings(false)}
                    onFineTune={fineTune}
                  />
                  <GoalDialog controller={goalFor} onClose={() => setGoalFor(null)} />
                  <MessageToAll
                    client={client}
                    open={toAll}
                    onOpenChange={setToAll}
                    onChat={openChat}
                  />
                  <GoOnDialog
                    client={client}
                    onOpen={openById}
                    onToast={(words) => {
                      const chat = middle.current?.focused();
                      chat?.controller.store.toast(words, "error");
                      return chat != null;
                    }}
                  />
                  {settingsLoaded && (
                    <Boundary page="settings" onClose={() => setSettings(false)}>
                      <Suspense fallback={null}>
                        <ThreadLinkContext
                          value={(thread) => {
                            setSettings(false);
                            threads.show(thread);
                          }}
                        >
                          <SettingsPage
                            client={client}
                            folder={folder}
                            controller={settingsChat}
                            phone={phone}
                            place={settingsPlace}
                            open={settings}
                            onOpenChange={setSettings}
                            onWhatsNew={() => {
                              setSettings(false);
                              showWhatsNew();
                            }}
                          />
                        </ThreadLinkContext>
                      </Suspense>
                    </Boundary>
                  )}
                  {dashboardLoaded && (
                    <Boundary page="dashboard" onClose={() => setDashboard(false)}>
                      <Suspense fallback={null}>
                        <DashboardPage
                          client={client}
                          open={dashboard}
                          onOpenChange={setDashboard}
                          onOpenChat={openChat}
                        />
                      </Suspense>
                    </Boundary>
                  )}
                  {agent !== null && (
                    <Boundary onClose={() => setAgent(null)}>
                      <Suspense fallback={null}>
                        <AgentPage
                          client={client}
                          id={agent}
                          onClose={() => setAgent(null)}
                          onThread={threads.show}
                        />
                      </Suspense>
                    </Boundary>
                  )}
                </OpenSignIn>
              </GoToVoiceContext>
            </ThreadNamesContext>
          </ChatLinkContext>
        </ThreadLinkContext>
      </LinkEngine>
    </div>
  );
}

/** A one-line screen before the app is up. `data-omp-app`: the app's own marker, which the Firefox and Zen panel's tools refuse. */
function Note({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <p data-omp-app="true" className="grid h-full place-items-center px-6 text-center text-t3">
      {children}
    </p>
  );
}
