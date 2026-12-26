import type { AppClient, ConnectionStateEvent } from "@omp-app/client";
import {
  type AgentId,
  AppPort,
  type FolderPath,
  RunningChatsPort,
  type ScanLink,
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
} from "react";
import { useHotkeys } from "react-hotkeys-hook";
import { Button } from "@/components/ui/button";
import { Boundary } from "./Boundary";
import { ConnectionBanner, REFUSED_WORDS } from "./ConnectionBanner";
import { ConnectionDot } from "./ConnectionDot";
import type { ChatController, ChatTarget } from "./chat/controller";
import { deliverUnsentChats } from "./chat/deliverUnsentChats";
import { PhoneDetailsButton } from "./chat/PhoneDetailsButton";
import { prefetchWindow } from "./chat/prefetch";
import { forgetAllWindows } from "./chat/windowCache";
import { connect, readToken, tokenForTicket } from "./connection";
import { dashboardBody } from "./dashboard/DashboardPane";
import { useDashboardWaiting } from "./dashboard/waiting";
import { desktopBridge, openDesktopWindow, refusalText } from "./desktop/bridge";
import {
  useNotifySettings,
  useSettledNotifications,
  useWaitingNotifications,
} from "./desktop/notify";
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
import { inbox, setInboxOpen, useInbox } from "./inbox/inbox";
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
import { Palette } from "./palette/Palette";
import { Shortcuts } from "./palette/Shortcuts";
import { ChatDetails } from "./panels/ChatDetails";
import { PanelRail } from "./panels/PanelRail";
import { hidePanel, showPanel, togglePanel, usePanelState } from "./panels/panel-state";
import { SidePaneContext } from "./panels/SidePane";
import { useToAnswer } from "./panels/workbench/questionTypes";
import { useShowThread } from "./panels/workbench/showThread";
import { browserThreadKeep, forgetKeptThreads } from "./panels/workbench/threadKeep";
import {
  newIn,
  setThreadKeep,
  usePreloadThreads,
  useWorkbenchWaiting,
  useWorkThreadList,
} from "./panels/workbench/threads";
import { traceDrags } from "./perf/dragTrace";
import { traceFollow } from "./perf/followTrace";
import { traceScrolling } from "./perf/scrollTrace";
import { traceViewport } from "./perf/viewportTrace";
import { isPhone, usePhone, useShort } from "./phone";
import { useNotificationOpens } from "./push/push";
import { openAgain } from "./reloadKeepsChat";
import { SecretNotice } from "./secrets/SecretNotice";
import { keptServerCan } from "./serverCan";
import { loadSettingsData } from "./settings/data";
import type { SettingsPlace } from "./settings/SettingsPage";
import { UpdatePopup } from "./settings/UpdatePopup";
import { interviewPrompt } from "./setup/proposal";
import { SetupHost } from "./setup/SetupHost";
import { ListEdge } from "./sidebar/ListEdge";
import { Sidebar } from "./sidebar/Sidebar";
import { useChatListSize, useNarrowForPanel } from "./sidebar/size";
import { TitleMenu } from "./sidebar/TitleMenu";
import { useChatList } from "./sidebar/useChatList";
import { useRunningChats } from "./sidebar/useRunningChats";
import { agentBody } from "./standing/AgentPane";
import { setTourReveal } from "./tour/runner";
import { WhatsNewList } from "./tour/WhatsNewList";
import {
  ThreadIdsContext,
  ThreadLinkContext,
} from "./vendor/collab-web/components/transcript/Markdown";
import { GoToVoiceContext } from "./voice/place";
import { chatCache } from "./workspace/chatCache";
import { takeLinkChat } from "./workspace/linkChat";
import {
  type OpenHow,
  Workspace,
  type WorkspaceHandle,
  type WorkspaceView,
} from "./workspace/Workspace";
import { WorkspacesStore } from "./workspace/workspaces";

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

/** How long the page may wait for an idle moment once the link is quiet. */
const PRELOAD_IDLE_MS = 2_000;

/**
 * Loads Settings, omp's settings (about 260 kB) and the dashboard in the background once the app has settled, so that
 * their first open draws at once instead of fetching them first (about 400 ms on a fast network, more over a slower
 * one, and again after every release, which renames the files) and then waiting out React's hold on content that was
 * loading (`loadable`). They wait for the link to go quiet (`whenLinkQuiet`): on a slow one the 140 kB they download
 * went beside the chat's open. Returns what cancels it.
 */
function preloadPages(client: AppClient): () => void {
  const load = (): void => {
    void settingsPage.preload().catch(() => undefined);
    void import("./settings/data").then((data) => data.loadSettingsData()).catch(() => undefined);
    void dashboardPage.preload().catch(() => undefined);
    void dashboardBody.preload().catch(() => undefined);
    void agentPage.preload().catch(() => undefined);
    void agentBody.preload().catch(() => undefined);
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

const NOTHING_OPEN: WorkspaceView = {
  focused: null,
  agent: null,
  open: new Set(),
  waiting: new Map(),
  side: null,
};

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
    return <Note>Could not reach the app: {connection.message}</Note>;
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

/**
 * The chosen folder's chats beside the workspace of chat panes (kitty's tabs and splits); on a phone, the list or one
 * chat. A click opens a chat in the focused pane, Alt+click beside it.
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
  /** A chat the address named (`#chat=<id>`, the lite view's "Open in the full app"), with its file if the list has it. */
  const [linkedChat] = useState<ChatTarget | null>(() => {
    const id = takeLinkChat();
    if (id === null) return null;
    const saved = list.sessions.find((session) => session.id === id);
    return { kind: "existing", threadId: id, sessionFile: saved?.sessionFile ?? null };
  });
  // The chats that run on the server, from every folder (D1).
  const running = useRunningChats(client);
  const [view, setView] = useState<WorkspaceView>(NOTHING_OPEN);
  useWaitingNotifications(view.waiting);
  // A turn that ends while the window is in the background, as omp's terminal notifies it (V19b).
  useSettledNotifications(useInbox(), useNotifySettings(client, folder));
  // A link that stopped answering shows as such and is opened again (#2789).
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
  // How smoothly a resize follows the pointer (a pane divider, the side panel's included, or the chat list's edge),
  // measured on each drag and kept in the server's debug log.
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
  /** On a phone: the list of chats, or the chat. A phone opens on the chat: the workspace starts it on a new one. */
  const [showChat, setShowChat] = useState(isPhone);
  const workspace = useRef<WorkspaceHandle>(null);
  /** The workspaces, from the workspace to the chat list, which shows them while it is open. */
  const [workspaces] = useState(() => new WorkspacesStore());
  const phone = usePhone();
  /** A short window keeps the chat list's room for chats: the workspaces stay tabs on top there. */
  const short = useShort();
  // A window that narrows into the phone layout (an iPad's Split View) goes on showing the chat in front, not the
  // list; a blank window shows the list. Set while rendering, so the list is never drawn over the chat first (#2822).
  const [phoneBefore, setPhoneBefore] = useState(phone);
  if (phone !== phoneBefore) {
    setPhoneBefore(phone);
    if (phone && view.focused !== null) setShowChat(true);
  }
  const [palette, setPalette] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  const [whatsNew, setWhatsNew] = useState(false);
  /** The chat the goal dialog sets a goal for, while it is open. */
  const [goalFor, setGoalFor] = useState<ChatController | null>(null);
  const [settings, setSettings] = useState(openAgain === "settings");
  const [settingsPlace, setSettingsPlace] = useState<SettingsPlace>("app");
  /** Loaded once opened, so its closing keeps its words in place. */
  const [settingsLoaded, setSettingsLoaded] = useState(settings);
  /** The chat focused when the settings opened: provider sign-in runs in it. */
  const [settingsChat, setSettingsChat] = useState<ChatController | null>(null);
  /** A phone's dashboard, which fills the screen; a computer's is a pane of the workspace. */
  const [dashboard, setDashboard] = useState(openAgain === "dashboard");
  /** Loaded once opened, as the settings are. */
  const [dashboardLoaded, setDashboardLoaded] = useState(dashboard);
  // A tour's step whose element is on the phone's other screen brings that screen in front: the chat, or the list, out
  // from under the settings and What's new (#2823).
  useEffect(() => {
    setTourReveal((element) => {
      if (!isPhone()) return;
      if (element.closest('[data-tour="workspace"]') !== null) setShowChat(true);
      else if (element.closest('nav[aria-label="Chats"]') !== null) setShowChat(false);
      else return;
      setSettings(false);
      setWhatsNew(false);
    });
    return () => setTourReveal(null);
  }, []);
  const openSettings = useCallback((place: SettingsPlace) => {
    setSettingsChat(workspace.current?.focused()?.controller ?? null);
    setSettingsPlace(place);
    setSettingsLoaded(true);
    setSettings(true);
  }, []);
  const showSettings = useCallback(() => openSettings("app"), [openSettings]);
  const showServers = useCallback(() => openSettings("server"), [openSettings]);
  // The desktop window's bridge (null in a browser); the page's globals do not change while it runs.
  const [desktopBridgeNow] = useState(desktopBridge);
  // The Add a server dialog, opened from the side bar's server menu or the palette.
  const [addingServer, setAddingServer] = useState(false);
  const addServer = useCallback(() => setAddingServer(true), []);
  const openChat = useCallback((target: ChatTarget, how: OpenHow): void => {
    workspace.current?.open(target, how);
    setShowChat(true);
  }, []);
  /**
   * The setup's AI round: a new chat whose first message asks omp to interview the person and propose omp settings
   * (`setup/proposal.ts`), sent as soon as the new chat's box is there.
   */
  const fineTune = useCallback(() => {
    void loadSettingsData().then(({ settings }) => {
      const text = interviewPrompt(settings);
      openChat({ kind: "new", folder }, "front");
      const until = Date.now() + 10_000;
      const send = (): void => {
        const shown = workspace.current?.focused();
        if (shown?.controller.isNew === true && shown.composer !== undefined)
          shown.composer.suggest(text);
        else if (Date.now() < until) window.setTimeout(send, 100);
      };
      send();
    });
  }, [openChat, folder]);
  // A tap on one of the app's own notifications while the app is open opens its chat here.
  useNotificationOpens(
    client,
    useCallback(
      (id: ThreadId) => {
        const saved = list.sessions.find((session) => session.id === id);
        openChat(
          { kind: "existing", threadId: id, sessionFile: saved?.sessionFile ?? null },
          "front",
        );
      },
      [list.sessions, openChat],
    ),
  );
  /** The agent whose page fills a phone's screen; a computer's is a pane of the workspace. */
  const [agent, setAgent] = useState<AgentId | null>(null);
  const showAgent = useCallback((id: AgentId) => {
    if (isPhone()) {
      setAgent(id);
      return;
    }
    workspace.current?.agent(id);
    setShowChat(true);
  }, []);
  // A Workbench thread shown in its chat: from a link to it or a thread id in a text.
  const threads = useShowThread(
    client,
    useCallback((target: ChatTarget) => openChat(target, "front"), [openChat]),
    useCallback(
      (id: ThreadId) => list.sessions.find((session) => session.id === id)?.sessionFile ?? null,
      [list.sessions],
    ),
    showAgent,
  );
  /** Stops a running chat (D1); its windows here go blank, as a deleted chat's do, and it stays in its folder's list. */
  const stopRunning = useCallback(
    async (id: ThreadId): Promise<void> => {
      await client.port(RunningChatsPort).stop({ threadId: id });
      workspace.current?.forget(id);
    },
    [client],
  );
  /** On a phone: the workspace brought a chat forward by itself (a new tab, a tour's sandbox), so it shows. */
  const showChatView = useCallback(() => setShowChat(true), []);
  // The chat you are in is seen: what it settled with leaves the inbox when the focus moves to it, and when the page
  // comes to the front with it focused.
  useEffect(() => {
    const look = (): void => {
      if (document.visibilityState === "visible" && document.hasFocus()) inbox.seen(view.focused);
    };
    look();
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [view.focused]);
  /** Opens the inbox; on a phone the list of chats shows first, where the bell is. */
  const showInbox = useCallback(() => {
    setShowChat(false);
    setInboxOpen(true);
  }, []);
  const showShortcuts = useCallback(() => setShortcuts(true), []);
  const showWhatsNew = useCallback(() => setWhatsNew(true), []);
  /** Every chat's open questions and the to-dos due, counted on the dashboard's buttons (D7). */
  const dashboardWaiting = useDashboardWaiting(client);
  /** Workbench's threads, for the rail: its button counts the focused chat's that wait on you. */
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
      workspace.current?.dashboard();
      setShowChat(true);
      return;
    }
    setDashboardLoaded(true);
    setDashboard(true);
  }, []);
  const anywhere = { enableOnFormTags: true, preventDefault: true } as const;
  useHotkeys(KEYS.palette.hotkey, () => setPalette((open) => !open), anywhere);
  useHotkeys(KEYS.shortcuts.hotkey, () => setShortcuts((open) => !open), anywhere);
  useHotkeys(
    KEYS.dashboard.hotkey,
    () => {
      if (dashboard) setDashboard(false);
      else showDashboard();
    },
    anywhere,
    [dashboard, showDashboard],
  );
  // The desktop window opens another window; a browser keeps its own use of the key. A refusal passes as a toast, as
  // the failure of any action just taken does.
  const newWindow = useCallback(() => {
    const bridge = desktopBridge();
    if (bridge === null) return;
    openDesktopWindow(bridge).catch((failure: unknown) =>
      workspace.current?.focused()?.controller.store.toast(refusalText(failure), "error"),
    );
  }, []);
  useHotkeys(KEYS.newWindow.hotkey, newWindow, { ...anywhere, enabled: desktopBridge() !== null });
  // The desktop window's zoom, kept for the next start (#2776); a browser zooms its own pages.
  const zoomTo = useCallback((next: (current: number) => number) => {
    const bridge = desktopBridge();
    if (bridge === null) return;
    setDesktopZoom(bridge, next(keptZoom())).catch((failure: unknown) =>
      workspace.current?.focused()?.controller.store.toast(refusalText(failure), "error"),
    );
  }, []);
  useEffect(() => {
    const bridge = desktopBridge();
    const kept = keptZoom();
    if (bridge !== null && kept !== 1) void setDesktopZoom(bridge, kept).catch(() => undefined);
  }, []);
  const desktopKeys = { ...anywhere, enabled: desktopBridge() !== null };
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
  /** The focused pane's chat, for the side panel; read again whenever the workspace's view changes. */
  const [focusedChat, setFocusedChat] = useState<ChatController | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the view says when the focused pane changed
  useEffect(() => {
    setFocusedChat(workspace.current?.focused()?.controller ?? null);
  }, [view]);
  /** What of the focused chat waits on you: on the rail's Workbench button, on a phone on its Details button. */
  const focusedWaiting = useWorkbenchWaiting(focusedChat, workThreads, toAnswer);
  const focusedNew = newIn(focusedChat?.threadId ?? null, workThreads);
  // Once the focused chat is live, its open threads are read and kept current: any of them opens at once.
  usePreloadThreads(client, focusedChat);
  // On a desktop the side panel is a pane of the shown tab. What the rail, the palette, the message box and the key ask
  // of the panel state goes to the workspace; a pane closed with its ×, or a tab with or without one, comes back to it.
  // Each acts only when the two differ, so neither undoes the other; neither acts before the workspace has said what its
  // tabs hold (`NOTHING_OPEN` until then), so the layout a reload brings back decides.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the workspace's side pane is compared, not followed
  useEffect(() => {
    if (phone || view === NOTHING_OPEN) return;
    const wanted = sidePanel.open ? sidePanel.panel : null;
    if (wanted !== view.side) workspace.current?.side(wanted);
  }, [phone, sidePanel.open, sidePanel.panel]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the panel state is compared, not followed
  useEffect(() => {
    if (phone || view === NOTHING_OPEN) return;
    const wanted = sidePanel.open ? sidePanel.panel : null;
    if (view.side === wanted) return;
    if (view.side === null) hidePanel();
    else showPanel(view.side);
  }, [phone, view]);
  const sidePane = useMemo(
    () => ({
      client,
      folder,
      chat: focusedChat,
      openGoal: setGoalFor,
      openChat: (target: ChatTarget) => openChat(target, "front"),
    }),
    [client, folder, focusedChat, openChat],
  );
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
        // The last column is the side panel's rail, at the window's right edge; the panel opens as a pane. It is 40 wide,
        // or its buttons' width where they are larger (44 on a tablet, a finger's size: #2810). The first is the chat
        // list (#2805): hidden, at the width it was given, or the layout's own.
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
      <LinkEngine client={client}>
        <ThreadLinkContext value={threads.show}>
          <ThreadIdsContext value={threads.known}>
            <GoToVoiceContext value={threads.goToVoice}>
              <ConnectionBanner client={client} onChangeServer={showServers} />
              <UpdatePopup client={client} />
              <DownloadsTray />
              <RequestPrompt client={client} />
              <SecretNotice client={client} />
              <Sidebar
                client={client}
                folderMenu={<FolderMenu client={client} choice={choice} />}
                folder={folder}
                home={choice.home}
                list={list}
                running={running}
                view={view}
                hidden={(phone && showChat) || listHidden}
                onOpen={openChat}
                // A chat this page still holds open shows without its file: reading it ahead would be a read for nothing.
                onPrefetch={(session) => {
                  if (!chatCache.holds(client, session.id))
                    prefetchWindow(client, session.id, session.sessionFile);
                }}
                onDeleted={(id) => workspace.current?.forget(id)}
                onSettings={showSettings}
                onAgent={showAgent}
                onDashboard={showDashboard}
                dashboardWaiting={dashboardWaiting}
                onAddTodo={addChatTodo}
                onStopRunning={stopRunning}
                onWhatsNew={showWhatsNew}
                onShortcuts={showShortcuts}
                workspace={workspace}
                phone={phone}
                connection={
                  // In the desktop window the line also says which server it shows, and switches to another.
                  desktopBridgeNow !== null && !phone ? (
                    <ServerMenu client={client} bridge={desktopBridgeNow} onAddServer={addServer} />
                  ) : (
                    <ConnectionDot client={client} line={!phone} />
                  )
                }
                edge={
                  phone ? undefined : <ListEdge width={chatList.width} onResize={chatList.resize} />
                }
                onHide={phone ? undefined : toggleList}
                workspaces={short ? undefined : workspaces}
              />
              <main
                data-tour="workspace"
                className={cn(
                  "my-1.5 mr-1.5 flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-l2 bg-panel max-sm:m-0 max-sm:rounded-none max-sm:border-0",
                  phone && !showChat && !details && "hidden",
                  listHidden && "ml-1.5",
                )}
              >
                {phone && !details && (
                  // The phone's top bar: back to the list (marked while a chat waits on you), the chat's name, its details, a
                  // new chat.
                  <div
                    data-tour="phone-top-bar"
                    className="flex h-11 shrink-0 items-center gap-1 px-1"
                  >
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-11 shrink-0 text-t2"
                      aria-label={view.waiting.size > 0 ? "Chats, one waiting on you" : "Chats"}
                      onClick={() => setShowChat(false)}
                    >
                      <ChevronLeft />
                      Chats
                      {view.waiting.size > 0 && (
                        <span className="size-1.5 rounded-full bg-live" aria-hidden="true" />
                      )}
                    </Button>
                    <TitleMenu
                      list={list}
                      focused={view.focused}
                      onDeleted={(id) => workspace.current?.forget(id)}
                    />
                    <PhoneDetailsButton
                      chat={focusedChat}
                      waiting={focusedWaiting}
                      fresh={focusedNew}
                      onOpen={(panel) => showPanel(panel ?? sidePanel.panel)}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="size-11 shrink-0 text-t2"
                      aria-label="New chat"
                      onClick={() => openChat({ kind: "new", folder }, "front")}
                    >
                      <SquarePen />
                    </Button>
                  </div>
                )}
                {details && (
                  <ChatDetails
                    client={client}
                    folder={folder}
                    chat={focusedChat}
                    openGoal={setGoalFor}
                    openChat={(target) => {
                      hidePanel();
                      setShowChat(true);
                      openChat(target, "front");
                    }}
                    onBack={() => {
                      hidePanel();
                      setShowChat(true);
                    }}
                  />
                )}
                {/* Kept while the details show, hidden, so the chat is as it was when they close. */}
                <div className={cn("flex min-h-0 flex-1 flex-col", details && "hidden")}>
                  <SidePaneContext value={sidePane}>
                    <Workspace
                      ref={workspace}
                      client={client}
                      folder={folder}
                      phone={phone}
                      onView={setView}
                      onShown={showChatView}
                      linkedChat={linkedChat}
                      running={running}
                      workspaces={workspaces}
                      strip={listHidden || short}
                      stripLeading={
                        listHidden ? (
                          <Button
                            data-tour="chat-list-show"
                            variant="ghost"
                            size="icon-sm"
                            className="shrink-0 self-center text-t3 hover:text-t1"
                            aria-label="Show the chat list"
                            title={`Show the chat list  ${keycap(KEYS.chatList)}`}
                            onClick={toggleList}
                          >
                            <PanelLeftOpen />
                          </Button>
                        ) : undefined
                      }
                    />
                  </SidePaneContext>
                </div>
              </main>
              {!phone && (
                <PanelRail
                  chat={focusedChat}
                  onDashboard={showDashboard}
                  dashboardWaiting={dashboardWaiting}
                  workbenchWaiting={focusedWaiting}
                  workThreads={workThreads}
                />
              )}
              <Palette
                open={palette}
                onOpenChange={setPalette}
                client={client}
                list={list}
                workspace={workspace}
                folder={folder}
                onOpenChat={openChat}
                onShortcuts={showShortcuts}
                onSetGoal={setGoalFor}
                onSettings={showSettings}
                onDashboard={showDashboard}
                onAddServer={addServer}
                onNewWindow={newWindow}
                onInbox={showInbox}
                onWhatsNew={showWhatsNew}
              />
              {desktopBridgeNow !== null && (
                <AddServer
                  bridge={desktopBridgeNow}
                  open={addingServer}
                  onOpenChange={setAddingServer}
                />
              )}
              <Shortcuts open={shortcuts} onOpenChange={setShortcuts} />
              <WhatsNewList open={whatsNew} onOpenChange={setWhatsNew} workspace={workspace} />
              <SetupHost
                client={client}
                onSignIn={showSettings}
                onOpening={() => setSettings(false)}
                onFineTune={fineTune}
              />
              <GoalDialog controller={goalFor} onClose={() => setGoalFor(null)} />
              {settingsLoaded && (
                <Boundary page="settings" onClose={() => setSettings(false)}>
                  <Suspense fallback={null}>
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
                      onOpenChat={(target) => openChat(target, "front")}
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
            </GoToVoiceContext>
          </ThreadIdsContext>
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
