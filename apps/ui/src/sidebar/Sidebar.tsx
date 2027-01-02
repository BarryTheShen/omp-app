import type { AppClient } from "@omp-app/client";
import {
  type AgentId,
  asSentence,
  type FolderPath,
  type HarnessInfo,
  type RunningChat,
  type RunningChatState,
  type RunningSession,
  type SessionFile,
  type SessionFilePath,
  type ThreadId,
  type TodoChat,
} from "@omp-app/contracts";
import { brand } from "@omp-app/contracts/brand";
import { cn } from "cn";
import {
  AlarmClock,
  Bot,
  ChevronRight,
  CircleStop,
  Clock,
  Ellipsis,
  Keyboard,
  LayoutDashboard,
  Lightbulb,
  ListPlus,
  type LucideIcon,
  Megaphone,
  MessageSquare,
  PanelLeftClose,
  Pause,
  PencilLine,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings,
  Sparkles,
  SquarePen,
  Trash2,
} from "lucide-react";
import {
  Fragment,
  memo,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { helpersSaid } from "../agents/helpers";
import type { ChatTarget } from "../chat/controller";
import { firstPromptOf } from "../chat/firstPrompts";
import { dashboardLabel } from "../dashboard/waiting";
import { folderName } from "../folders/folder";
import { GoOnItems } from "../goOn/GoOnDialog";
import { goOn } from "../goOn/goOn";
import { InboxButton } from "../inbox/InboxButton";
import { isImeEnter } from "../keys/ime";
import { KEYS, keycap } from "../keys/table";
import { shortLength } from "../lengths";
import { useLongPress } from "../longPress";
import { useDrawn } from "../perf/drawn";
import type { PlaceStore } from "../place/placeStore";
import { useUpdateAvailable } from "../settings/appUpdates";
import { AgentRows } from "../standing/AgentRows";
import {
  allowToAll,
  hasPersistentChats,
  type LastingChat,
  PERSISTENT,
  setPersistent,
  takeRequests,
  usePersistentChats,
  withOwnRows,
} from "../standing/persistentChats";
import { TO_ALL } from "../standing/toAll";
import { useAgents } from "../standing/useAgents";
import { hasToAll } from "../standing/useToAll";
import { agentHolds } from "../standing/words";
import { useSwipe } from "../swipe";
import { ThemeSwitch } from "../theme/ThemeSwitch";
import { WhatsNew } from "../tour/WhatsNew";
import { FAILED_FOR_MS, usePassing } from "../usePassing";
import { hasWakeUps } from "../wakeUps/useWakeUps";
import { WakeUpsDialog } from "../wakeUps/WakeUps";
import { WAKE_UPS } from "../wakeUps/words";
import { useFolded, useUnfoldedHelpers } from "./folding";
import { type HelperOfChat, HelperRows, HelpersArrow, type HelpersHost } from "./HelperRows";
import { useHeldOrder, useOpenHold } from "./heldOrder";
import { ListHold } from "./listHold";
import { snippet, useMeaningSearch } from "./meaning";
import { SEARCH_FAILED, useOtherFolders } from "./otherFolders";
import { titleOf } from "./title";
import { type ChatList, searchableChats } from "./useChatList";
import { useHelperCounts } from "./useHelpers";

/** How long the pointer rests on a chat before it is read ahead. */
const PREFETCH_REST_MS = 120;

/**
 * What a row's mark says: omp waits for an answer, the chat is paused (omp's `/pause`), a turn runs, or the app continues
 * the chat once its usage limit resets (#2781).
 */
type ChatState = "waiting" | "paused" | "running" | "continuing" | null;

/** A running chat's state as its row's mark (D1): idle has none. */
const RUNNING_MARK: Readonly<Record<RunningChatState, ChatState>> = {
  working: "running",
  waiting: "waiting",
  paused: "paused",
  idle: null,
};

/** A chat whose first reply still runs has no file to title it yet: the first message this page sent in it names it. */
const startingTitleOf = (id: ThreadId): string => firstPromptOf(id) ?? "New chat";

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** What is in the middle of the window, for the list's marks. */
export interface InTheMiddle {
  /** The chat shown. */
  readonly chat: ThreadId | null;
  /** That chat, or the one its helper, the dashboard or an agent's page lies over. */
  readonly under: ThreadId | null;
  readonly agent: AgentId | null;
  /** A chat's helper, by its id there. */
  readonly helper: Pick<HelperOfChat, "chat" | "id"> | null;
}

/** Row buttons that show on hover or focus (always on a touch screen). */
const REVEAL =
  "opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100";

/**
 * The persistent agents, of every folder and always in one order, then the chosen folder's other chats: the pinned ones,
 * and the rest. In those two, the ones waiting for you come first, then the running ones, then the others, newest first.
 * Each row has its state (running, waiting for you), and the one shown is marked; search narrows every list. A click opens
 * a chat. Each row's menu renames or deletes its chat, or makes it a persistent agent. A chat whose first reply still runs
 * has its row before omp has written its file, at the top, with no pin or menu until that file comes. The chats at work in
 * other folders (D1) stand after this folder's running ones, each with its folder's name. A chat that had helpers at work
 * in the last day says how many, and its arrow shows them under it.
 */
export function Sidebar({
  client,
  folderMenu,
  folder,
  home,
  list,
  running,
  middle,
  hidden,
  onOpen,
  onNewChat,
  onPrefetch,
  onDelete,
  onStopRunning,
  onSettings,
  onSearchSettings,
  onAgent,
  onHelper,
  onAllHelpers,
  onToAll,
  onDashboard,
  dashboardWaiting,
  onAddTodo,
  onWhatsNew,
  onShortcuts,
  places,
  phone,
  connection,
  edge,
  onHide,
}: {
  /** The server, for the search by meaning. */
  readonly client: AppClient;
  /** The folder at the top, with its menu to switch it. */
  readonly folderMenu: ReactNode;
  readonly folder: FolderPath;
  /** The home folder on the server's computer, named `~` in a running chat's row; null while it is not known. */
  readonly home: FolderPath | null;
  readonly list: ChatList;
  /** The chats that run on the server now, from every folder (D1). */
  readonly running: readonly RunningChat[];
  readonly middle: InTheMiddle;
  /** On a phone while a chat is shown; on a desktop while the list is hidden (#2805). */
  readonly hidden: boolean;
  readonly onOpen: (target: ChatTarget) => void;
  /** New chat, in the list's folder. */
  readonly onNewChat: () => void;
  /** The pointer rests on a chat: read it ahead, so opening it shows it at once. */
  readonly onPrefetch: (session: SessionFile) => void;
  /** A chat is being deleted: a page that shows it moves on at the press, and no step leads back to it; returns the undo. */
  readonly onDelete: (id: ThreadId) => () => void;
  /** Ends a running chat's process (D1); refused with the reason when another tab has it open. */
  readonly onStopRunning: (id: ThreadId) => Promise<void>;
  readonly onSettings: () => void;
  /** Opens the settings at the search by meaning. */
  readonly onSearchSettings: () => void;
  /** Opens an agent's page. */
  readonly onAgent: (id: AgentId) => void;
  /** Opens one of a chat's helpers. */
  readonly onHelper: (target: ChatTarget, helper: HelperOfChat) => void;
  /** Opens a chat with its list of all its helpers beside it. */
  readonly onAllHelpers: (target: ChatTarget) => void;
  /** Opens the message to all agents and chats. */
  readonly onToAll: () => void;
  /** Opens the dashboard: every chat's questions, the to-do list, usage and statistics (#2836, D7). */
  readonly onDashboard: () => void;
  /** Every chat's open questions and the to-dos due, for the dashboard button's count. */
  readonly dashboardWaiting: number;
  /** Adds an item named after a chat to the dashboard's to-do list, linked to that chat. */
  readonly onAddTodo: (chat: TodoChat) => Promise<void>;
  /** Opens the What's new list: every update and its tours. */
  readonly onWhatsNew: () => void;
  /** Opens the list of every key (also Ctrl+/ and the palette's "Show the keys"). */
  readonly onShortcuts: () => void;
  /** For the What's new card, whose tours go to a new chat of their own. */
  readonly places: PlaceStore;
  /** On a phone, where the side panel has no rail at the window's edge, its button sits here. */
  readonly phone: boolean;
  /** The link to the app's server, in the foot beside Settings (#2789). */
  readonly connection: ReactNode;
  /** On a desktop, the list's right edge, which resizes it (#2805). */
  readonly edge?: ReactNode;
  /** On a desktop, hides the list (#2805); Ctrl+B does too. */
  readonly onHide?: () => void;
}): ReactNode {
  useDrawn("chat list");
  const [query, setQuery] = useState("");
  /** A newer omp-app is out: a dot on the Settings button, whose App tab updates it. */
  const updateAvailable = useUpdateAvailable(client);
  const updateDot = updateAvailable && (
    <span aria-hidden="true" className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" />
  );
  const [problem, setProblem] = usePassing(FAILED_FOR_MS);
  /** What the last action did, for a moment: "Added “X” to the to-do list." */
  const [notice, setNotice] = usePassing(4_000);
  /** The chat the delete dialog asks about; kept while the dialog closes, so its words stay put. */
  const [deleting, setDeleting] = useState<SessionFile | null>(null);
  const [confirming, setConfirming] = useState(false);
  /** The running chat the stop dialog asks about, while its turn runs; kept while the dialog closes. */
  const [stopping, setStopping] = useState<{
    readonly id: ThreadId;
    readonly title: string;
  } | null>(null);
  const [confirmingStop, setConfirmingStop] = useState(false);
  /** The chat whose wake-ups are open; kept while their dialog closes. */
  const [waking, setWaking] = useState<{ readonly id: ThreadId; readonly title: string } | null>(
    null,
  );
  const [wakeUpsOpen, setWakeUpsOpen] = useState(false);
  /** On a phone: the row swiped open, showing Pin and Delete; one at a time. */
  const [swiped, setSwiped] = useState<ThreadId | null>(null);
  const needle = query.trim().toLowerCase();
  // A search looks through the chats past the list's first page too: read once as it starts.
  const searching = needle !== "";
  const readOlder = list.readOlder;
  useEffect(() => {
    if (searching) readOlder();
  }, [searching, readOlder]);
  const { agents } = useAgents(client);
  const persistent = usePersistentChats(client);
  const canMove = hasPersistentChats(client);
  const canWake = hasWakeUps(client);
  const going = goOn(client);
  /** Agents, Pinned and Chats fold; while a search is typed, what it finds shows in each. */
  const [folded, fold] = useFolded();
  const shut = (label: string): boolean => needle === "" && folded.has(label);
  const section = (label: string) => ({ folded: shut(label), onFold: () => fold(label) });
  const counts = useHelperCounts(client);
  const [unfolded, foldHelpers] = useUnfoldedHelpers();
  const [hold] = useState(() => new ListHold());
  const opened = useOpenHold(phone && !hidden);
  const heldOrder = useHeldOrder(phone ? opened : hold, `${folder}\0${needle}`);
  const waiting = new Set(
    running.filter((chat) => chat.state === "waiting").map((chat) => chat.threadId),
  );
  // The server lists chats by their file's latest write. A running chat writes nothing while a reply streams or a tool
  // runs, so a chat that is not running (renamed, or given a notice meanwhile) could pass it: those that wait for you
  // come first, then the running ones, each part in the list's order.
  const matching = (needle === "" ? list.sessions : searchableChats(list)).filter(
    (session) =>
      !persistent.ids.has(session.id) &&
      (needle === "" || titleOf(session).toLowerCase().includes(needle)),
  );
  const goesOn = (session: SessionFile): boolean =>
    waiting.has(session.id) || list.running.has(session.id);
  const shown = [
    ...matching.filter((session) => waiting.has(session.id)),
    ...matching.filter((session) => goesOn(session) && !waiting.has(session.id)),
    ...matching.filter((session) => !goesOn(session)),
  ];
  // In the order they were pinned: one that begins to work does not move them.
  const pinned = [...list.pinned].flatMap((id) => shown.find((session) => session.id === id) ?? []);
  const rest = shown.filter((session) => !list.pinned.has(session.id));
  const listed = new Set(list.sessions.map((session) => session.id));
  const starting = list.starting.filter(
    (chat) =>
      !listed.has(chat.id) &&
      !persistent.ids.has(chat.id) &&
      (needle === "" || startingTitleOf(chat.id).toLowerCase().includes(needle)),
  );
  const runningTitleOf = (chat: RunningChat): string =>
    chat.title ?? startingTitleOf(chat.threadId);
  // A chat at work in another folder, or the one shown, stands among this one's with its folder's name; an agent's stands
  // under it.
  const ofAgents = new Set<string>(agents.map((agent) => agent.folder));
  const elsewhere = running.filter(
    (chat) =>
      chat.folder !== folder &&
      (chat.state !== "idle" || middle.under === chat.threadId) &&
      !ofAgents.has(chat.folder) &&
      !persistent.ids.has(chat.threadId) &&
      (needle === "" || runningTitleOf(chat).toLowerCase().includes(needle)),
  );
  const agentsShown = agents.filter((agent) => agentHolds(agent, needle));
  const others = useOtherFolders(client, query, folder);
  const runningOf = new Map(running.map((chat) => [chat.threadId, chat]));
  /** A chat's name when no list has its row: from the server's running chats, else its first message. */
  const unsavedTitleOf = (id: ThreadId): string => {
    const chat = runningOf.get(id);
    return chat === undefined ? startingTitleOf(id) : runningTitleOf(chat);
  };
  const lasting = withOwnRows(persistent.chats, searchableChats(list))
    .filter(({ chat }) => !list.gone.has(chat))
    .flatMap((each): readonly LastingChat[] =>
      each.session === null
        ? [each]
        : list.asPressed([each.session]).map((session) => ({ ...each, session })),
    )
    .filter(
      ({ chat, session }) =>
        needle === "" ||
        (session === null ? unsavedTitleOf(chat) : titleOf(session)).toLowerCase().includes(needle),
    );
  const stateOf = (id: ThreadId): ChatState =>
    waiting.has(id)
      ? "waiting"
      : list.paused.has(id)
        ? "paused"
        : list.running.has(id)
          ? "running"
          : list.continuing.has(id)
            ? "continuing"
            : null;
  const rename = (session: SessionFile, typed: string): void => {
    const name = typed.trim();
    if (name === "" || name === titleOf(session)) return;
    setProblem(null);
    list
      .rename(session.id, name)
      .catch((failure: unknown) =>
        setProblem(`Could not rename the chat. ${asSentence(errorText(failure))}`),
      );
  };
  const remove = (session: SessionFile): void => {
    setConfirming(false);
    setProblem(null);
    const undo = onDelete(session.id);
    list.remove(session).catch((failure: unknown) => {
      undo();
      setProblem(`Could not delete the chat. ${asSentence(errorText(failure))}`);
    });
  };
  const stopNow = (id: ThreadId): void => {
    setConfirmingStop(false);
    setProblem(null);
    onStopRunning(id).catch((failure: unknown) =>
      setProblem(`Could not stop the chat. ${asSentence(errorText(failure))}`),
    );
  };
  /** A chat whose turn runs (or waits, or is paused) asks first: the stop ends that turn. An idle one stops at once. */
  const stop = (id: ThreadId, title: string): void => {
    if ((runningOf.get(id)?.state ?? "idle") === "idle") {
      stopNow(id);
      return;
    }
    setStopping({ id, title });
    setConfirmingStop(true);
  };
  const sessionOf = (id: ThreadId): SessionFile | undefined =>
    shown.find((session) => session.id === id) ??
    lasting.find(({ chat }) => chat === id)?.session ??
    undefined;
  const shownTitleOf = (id: ThreadId): string => {
    const session = sessionOf(id);
    return session === undefined ? unsavedTitleOf(id) : titleOf(session);
  };
  // What the rows do, as the list is now. The rows get one object for good (`does`), so that a row draws again only when
  // something it shows changed: news of any chat drew all fifty, a menu each, up to 160 ms at a time.
  const doesNow = useRef<RowDeeds | null>(null);
  doesNow.current = {
    open: onOpen,
    // The chat shown has its transcript: nothing to read ahead.
    prefetch: (id) => {
      const session = sessionOf(id);
      if (session !== undefined && middle.under !== id) onPrefetch(session);
    },
    pin: (id) => {
      setProblem(null);
      list
        .setPinned(id, !list.pinned.has(id))
        .catch((failure: unknown) =>
          setProblem(`Could not change the pin. ${asSentence(errorText(failure))}`),
        );
    },
    move: (id, toAgents) => {
      setProblem(null);
      setPersistent(client, id, toAgents).catch((failure: unknown) =>
        setProblem(`Could not move the chat. ${asSentence(errorText(failure))}`),
      );
    },
    allowToAll: (id, may) => {
      setProblem(null);
      allowToAll(client, id, may).catch((failure: unknown) =>
        setProblem(`Could not change the setting. ${asSentence(errorText(failure))}`),
      );
    },
    takeRequests: (id, takes) => {
      setProblem(null);
      takeRequests(client, id, takes).catch((failure: unknown) =>
        setProblem(`Could not change the setting. ${asSentence(errorText(failure))}`),
      );
    },
    wakeUps: (id) => {
      setWaking({ id, title: shownTitleOf(id) });
      setWakeUpsOpen(true);
    },
    goOn: (id, to) => going.ask(id, shownTitleOf(id), to),
    rename: (id, typed) => {
      const session = sessionOf(id);
      if (session !== undefined) rename(session, typed);
    },
    addTodo: (id) => {
      setProblem(null);
      const title = shownTitleOf(id);
      onAddTodo({ threadId: id, folder: sessionOf(id)?.cwd ?? folder, title }).then(
        () => setNotice(`Added “${title}” to the to-do list.`),
        (failure: unknown) =>
          setProblem(`Could not add the chat to the to-do list. ${asSentence(errorText(failure))}`),
      );
    },
    remove: (id) => {
      const session = sessionOf(id);
      if (session === undefined) return;
      setDeleting(session);
      setConfirming(true);
    },
    foldHelpers,
    stop: (id) => stop(id, shownTitleOf(id)),
    swipe: (id, open) => setSwiped(open ? id : null),
  };
  const [does] = useState(() => deedsOf(doesNow));
  /** The chat of a helper row, with its folder where that is not the list's: an agent's, or one at work elsewhere. */
  const chatOf = (id: ThreadId): ChatTarget => {
    const chat = runningOf.get(id);
    const agent = agents.find(({ jobs }) => jobs.some((job) => job.chat === id));
    const agentChat = persistent.chats.find((each) => each.chat === id);
    const at = chat?.folder ?? agent?.folder ?? agentChat?.session?.cwd;
    return {
      kind: "existing",
      threadId: id,
      sessionFile: counts.get(id)?.sessionFile ?? null,
      ...(at === undefined ? {} : { folder: at }),
    };
  };
  const helpers: HelpersHost = {
    client,
    counts,
    unfolded,
    onFold: foldHelpers,
    hold,
    shown: middle.helper,
    onOpen: (helper) => onHelper(chatOf(helper.chat), helper),
    onAll: (id) => onAllHelpers(chatOf(id)),
  };
  /** What a chat's row says of its helpers. Folded, the row stands for the one that is in the middle. */
  const helpersOf = (id: ThreadId) => {
    const count = counts.get(id);
    const open = unfolded.has(id);
    return {
      current: middle.chat === id || (middle.helper?.chat === id && !(count !== undefined && open)),
      ...(count === undefined
        ? {}
        : { helpers: helpersSaid(count.working, count.recent), unfolded: open }),
    };
  };
  /** A chat's row, and under it its helpers while they are unfolded. */
  const withHelpers = (id: ThreadId, title: string, chat: ReactNode): ReactNode => {
    const count = counts.get(id);
    return (
      <Fragment key={id}>
        {chat}
        {count !== undefined && unfolded.has(id) && (
          <HelperRows host={helpers} chat={count} title={title} />
        )}
      </Fragment>
    );
  };
  const row = (session: SessionFile): ReactNode =>
    withHelpers(
      session.id,
      titleOf(session),
      <ChatRow
        {...helpersOf(session.id)}
        id={session.id}
        sessionFile={session.sessionFile}
        title={titleOf(session)}
        saving={list.naming.has(session.id)}
        state={stateOf(session.id)}
        phone={phone}
        swiped={swiped === session.id}
        saved
        pinned={list.pinned.has(session.id)}
        canMove={canMove}
        canWake={canWake}
        canStop={runningOf.has(session.id)}
        goesOnIn={going.programs(session.id)}
        does={does}
      />,
    );
  /** A persistent agent's row: its folder's name under it when that is another than the list's. */
  const lastingRow = ({ chat, session, toAll, requests }: LastingChat): ReactNode => {
    const at = session?.cwd ?? runningOf.get(chat)?.folder ?? folder;
    const title = session === null ? unsavedTitleOf(chat) : titleOf(session);
    return withHelpers(
      chat,
      title,
      <ChatRow
        {...helpersOf(chat)}
        id={chat}
        sessionFile={session?.sessionFile ?? null}
        title={title}
        {...(at === folder ? {} : { folder: at, place: folderName(at, home) })}
        saving={list.naming.has(chat)}
        state={at === folder ? stateOf(chat) : RUNNING_MARK[runningOf.get(chat)?.state ?? "idle"]}
        phone={phone}
        swiped={swiped === chat}
        saved={session !== null}
        persistent
        {...(hasToAll(client) ? { mayToAll: toAll } : {})}
        {...(requests === undefined ? {} : { takesRequests: requests })}
        canMove={canMove}
        canWake={canWake && session !== null}
        canStop={session !== null && runningOf.has(chat)}
        {...(session === null ? {} : { goesOnIn: going.programs(chat) })}
        does={does}
      />,
    );
  };
  const startingRow = (chat: RunningSession): ReactNode =>
    withHelpers(
      chat.id,
      startingTitleOf(chat.id),
      <ChatRow
        {...helpersOf(chat.id)}
        id={chat.id}
        sessionFile={null}
        title={startingTitleOf(chat.id)}
        state={stateOf(chat.id)}
        phone={phone}
        does={does}
      />,
    );
  const runningRow = (chat: RunningChat): ReactNode =>
    withHelpers(
      chat.threadId,
      runningTitleOf(chat),
      <ChatRow
        {...helpersOf(chat.threadId)}
        id={chat.threadId}
        sessionFile={chat.sessionFile}
        folder={chat.folder}
        title={runningTitleOf(chat)}
        place={folderName(chat.folder, home)}
        state={RUNNING_MARK[chat.state]}
        phone={phone}
        canMove={canMove && chat.sessionFile !== null}
        // A chat stopped before omp has written its file would leave no chat behind: Stop waits for the file.
        canStop={chat.sessionFile !== null}
        {...(chat.sessionFile === null ? {} : { goesOnIn: going.programs(chat.threadId) })}
        does={does}
      />,
    );
  const among = new Map<string, ReactNode>([
    ...starting.map((chat) => [chat.id, startingRow(chat)] as const),
    ...rest.filter(goesOn).map((session) => [session.id, row(session)] as const),
    ...(needle === "" ? elsewhere.map((chat) => [chat.threadId, runningRow(chat)] as const) : []),
    ...rest
      .filter((session) => !goesOn(session))
      .map((session) => [session.id, row(session)] as const),
  ]);
  const chatRows = heldOrder([...among.keys()]).map((id) => among.get(id));
  const named = new Set<ThreadId>([
    ...elsewhere.map((chat) => chat.threadId),
    ...lasting.map(({ chat }) => chat),
  ]);
  const foundElsewhere = others.chats.filter((chat) => !named.has(chat.id));
  return (
    <nav
      aria-label="Chats"
      // On a short screen (a phone held sideways) the list keeps a few chats in view and the column scrolls to its foot.
      // On a phone it starts below the band iOS blurs under the status bar (`--blur-band`), so its top stays sharp.
      className={cn(
        "relative flex min-h-0 flex-col p-2 short:overflow-y-auto",
        phone && "pt-[calc(0.5rem+var(--blur-band))]",
        hidden && "hidden",
      )}
      onPointerMove={(event) => {
        if (event.pointerType === "mouse") hold.moved();
      }}
      onPointerLeave={() => hold.set(false)}
      // A finger landing anywhere but on the open row shuts it, as a phone's lists do.
      onPointerDownCapture={(event) => {
        if (phone) opened.set(true);
        if (swiped === null) return;
        if (event.target instanceof Element && event.target.closest("[data-swiped='true']")) return;
        setSwiped(null);
      }}
    >
      {onHide === undefined ? (
        folderMenu
      ) : (
        <div className="flex items-center gap-0.5">
          <div className="min-w-0 flex-1">{folderMenu}</div>
          <Button
            data-tour="chat-list-hide"
            variant="ghost"
            size="icon-sm"
            className="shrink-0 text-t3 hover:text-t1 tablet:size-11"
            aria-label="Hide the chat list"
            title={`Hide the chat list  ${keycap(KEYS.chatList)}`}
            onClick={onHide}
          >
            <PanelLeftClose />
          </Button>
        </div>
      )}
      <label
        data-tour="search-chats"
        className="mt-1 flex h-8 items-center gap-2 rounded-md px-2 text-t3 focus-within:bg-l1 max-sm:h-11 tablet:h-11"
      >
        <Search className="size-3.5 shrink-0" />
        <input
          type="search"
          aria-label="Search chats"
          placeholder="Search"
          className="min-w-0 flex-1 self-stretch bg-transparent text-[0.8125rem] text-t1 outline-none placeholder:text-t3"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <div
        data-tour="chat-list"
        className="chat-list-scroll min-h-0 flex-1 overflow-y-auto short:min-h-44"
      >
        {((canMove && needle === "") || lasting.length + agentsShown.length > 0) && (
          <Section
            label="Agents"
            {...section("Agents")}
            bare
            action={
              hasToAll(client) && (
                <Add icon={Megaphone} label={TO_ALL.title} tour="to-all" onClick={onToAll} />
              )
            }
          >
            {lasting.length > 0 && <ul>{lasting.map(lastingRow)}</ul>}
            {agentsShown.length > 0 && (
              <AgentRows
                agents={agentsShown}
                agentShown={middle.agent}
                chatShown={middle.chat}
                onAgent={onAgent}
                onChat={onOpen}
                helpers={helpers}
              />
            )}
            {persistent.read && lasting.length + agentsShown.length === 0 && (
              // (Not on a phone held sideways: the chats need that room.)
              <p className="px-2 pb-1 text-xs text-t3 short:hidden">{PERSISTENT.none}</p>
            )}
          </Section>
        )}
        {pinned.length > 0 && (
          <Section label="Pinned" {...section("Pinned")}>
            {pinned.map(row)}
          </Section>
        )}
        {/* One array, keyed by chat: a chat whose file comes keeps its row's element as it moves to its saved row. */}
        <Section
          label={needle === "" ? "Chats" : "This folder"}
          {...section("Chats")}
          // A phone has New chat at the foot of the list, in the thumb's reach.
          action={phone ? undefined : <Add label="New chat" tour="new-chat" onClick={onNewChat} />}
        >
          {chatRows}
        </Section>
        {needle !== "" && (elsewhere.length > 0 || foundElsewhere.length > 0) && (
          <Section label="Other folders">
            {[
              ...elsewhere.map(runningRow),
              ...foundElsewhere.map((chat) => (
                <FoundRow
                  key={chat.id}
                  title={marked(chat.name, query)}
                  folder={folderName(chat.at.folder, home)}
                  time={shortLength(Math.max(0, Date.now() - Date.parse(chat.at.updatedAt)))}
                  current={middle.chat === chat.id}
                  onOpen={() =>
                    onOpen({
                      kind: "existing",
                      threadId: chat.id,
                      sessionFile: chat.at.sessionFile,
                      folder: chat.at.folder,
                    })
                  }
                />
              )),
            ]}
          </Section>
        )}
        {needle !== "" &&
          (others.failed ||
            [shown, starting, elsewhere, foundElsewhere, lasting, agentsShown].every(
              (each) => each.length === 0,
            )) && (
            <p className="px-2 py-1 text-xs text-t3">
              {others.failed
                ? SEARCH_FAILED
                : list.readingOlder || others.asking
                  ? "Searching all folders…"
                  : `No chat title contains "${query.trim()}".`}
            </p>
          )}
        <ByMeaning
          client={client}
          query={query}
          shownByTitle={
            new Set([
              ...shown.map((session) => session.id),
              ...elsewhere.map((chat) => chat.threadId),
              ...foundElsewhere.map((chat) => chat.id),
              ...lasting.map(({ chat }) => chat),
            ])
          }
          home={home}
          current={middle.chat}
          onOpen={onOpen}
          onSettings={onSearchSettings}
        />
      </div>
      {problem !== null && (
        <p role="alert" className="px-2 py-1 text-xs text-bad-ink">
          {problem}
        </p>
      )}
      {notice !== null && (
        <p role="status" className="px-2 py-1 text-xs text-t2">
          {notice}
        </p>
      )}
      <WhatsNew places={places} onAllUpdates={onWhatsNew} />
      {phone ? (
        // A phone's foot: New chat in the thumb's reach, the inbox and Settings (What's new and the theme are there).
        <div className="flex items-center gap-1 px-1 pt-2 [&_button]:min-h-11 [&_button]:min-w-11">
          <Button
            data-tour="new-chat"
            variant="secondary"
            className="flex-1 gap-2"
            onClick={onNewChat}
          >
            <SquarePen />
            New chat
          </Button>
          {connection}
          <InboxButton onOpenChat={onOpen} />
          <Button
            data-tour="dashboard-button"
            variant="ghost"
            size="icon"
            aria-label={dashboardLabel(dashboardWaiting)}
            className="relative text-t2"
            onClick={onDashboard}
          >
            <LayoutDashboard />
            {dashboardWaiting > 0 && (
              <span
                aria-hidden="true"
                className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-medium text-primary-foreground"
              >
                {dashboardWaiting}
              </span>
            )}
          </Button>
          <Button
            data-tour="settings"
            variant="ghost"
            size="icon"
            aria-label="Settings"
            aria-description={updateAvailable ? `An ${brand.name} update is available` : undefined}
            className="relative text-t2"
            onClick={onSettings}
          >
            <Settings />
            {updateDot}
          </Button>
        </div>
      ) : (
        <div className="px-1 pt-2">
          {connection}
          {/* The buttons go on a row of their own under the theme switch when the list is too narrow for one row (a
              tablet's full-size buttons, or a list narrower than theme switch and four buttons). */}
          <div className="flex flex-wrap items-center justify-between gap-y-1 pt-1">
            <ThemeSwitch />
            <div className="flex items-center gap-0.5">
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Keyboard shortcuts"
                      aria-keyshortcuts="Control+/"
                      className="text-t3 hover:text-t1 tablet:size-11"
                      onClick={onShortcuts}
                    />
                  }
                >
                  <Keyboard />
                </TooltipTrigger>
                <TooltipContent side="top">
                  Keyboard shortcuts · {keycap(KEYS.shortcuts)}
                </TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      data-tour="whats-new-button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="What's new"
                      className="text-t3 hover:text-t1 tablet:size-11"
                      onClick={onWhatsNew}
                    />
                  }
                >
                  <Sparkles />
                </TooltipTrigger>
                <TooltipContent side="top">What's new · All updates and tours</TooltipContent>
              </Tooltip>
              <InboxButton onOpenChat={onOpen} />
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      data-tour="settings"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Settings"
                      aria-description={
                        updateAvailable ? `An ${brand.name} update is available` : undefined
                      }
                      aria-keyshortcuts="Control+,"
                      className="relative text-t3 hover:text-t1 tablet:size-11"
                      onClick={onSettings}
                    />
                  }
                >
                  <Settings />
                  {updateDot}
                </TooltipTrigger>
                <TooltipContent side="top">
                  Settings · {keycap(KEYS.settings)}
                  {updateAvailable ? ` · An ${brand.name} update is available` : ""}
                </TooltipContent>
              </Tooltip>
            </div>
          </div>
        </div>
      )}
      {waking !== null && (
        <WakeUpsDialog
          client={client}
          chat={waking.id}
          title={waking.title}
          open={wakeUpsOpen}
          onOpenChange={setWakeUpsOpen}
        />
      )}
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this chat?</AlertDialogTitle>
            <AlertDialogDescription>
              “{deleting === null ? "" : titleOf(deleting)}” and its files are deleted permanently.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (deleting !== null) remove(deleting);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={confirmingStop} onOpenChange={setConfirmingStop}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Stop this chat?</AlertDialogTitle>
            <AlertDialogDescription>
              “{stopping?.title ?? ""}” is working on a turn. Stopping the chat ends the turn now.
              The chat stays in the list and starts again when you open it.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (stopping !== null) stopNow(stopping.id);
              }}
            >
              Stop chat
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {edge}
    </nav>
  );
}

/**
 * Under the title matches, the chats whose talk is closest in meaning to the search's words (Settings → App → Search by
 * meaning), each with the passage that matched and its folder; a chat the titles already show is not listed again.
 */
function ByMeaning({
  client,
  query,
  shownByTitle,
  home,
  current,
  onOpen,
  onSettings,
}: {
  readonly client: AppClient;
  readonly query: string;
  readonly shownByTitle: ReadonlySet<ThreadId>;
  readonly home: FolderPath | null;
  /** The chat shown. */
  readonly current: ThreadId | null;
  readonly onOpen: (target: ChatTarget) => void;
  readonly onSettings: () => void;
}): ReactNode {
  const search = useMeaningSearch(client, query);
  if (search.kind === "idle") return null;
  if (search.kind === "searching") {
    return <p className="px-2 pt-4 text-xs text-t3">Searching by meaning…</p>;
  }
  if (search.kind === "off") {
    return (
      <p className="px-2 pt-4 text-xs text-t3">
        Search by meaning is off.{" "}
        <button type="button" className="text-t2 underline hover:text-t1" onClick={onSettings}>
          Settings
        </button>
      </p>
    );
  }
  if (search.kind === "failed") {
    return (
      <p className="px-2 pt-4 text-xs text-t3">
        Could not search by meaning. {asSentence(search.message)}
      </p>
    );
  }
  const matches = search.matches.filter((match) => !shownByTitle.has(match.threadId));
  if (matches.length === 0) return null;
  return (
    <Section label="By meaning">
      {matches.map((match) => (
        <FoundRow
          key={match.threadId}
          title={match.title === "" ? "Untitled chat" : match.title}
          folder={folderName(match.folder, home)}
          current={current === match.threadId}
          onOpen={() =>
            onOpen({
              kind: "existing",
              threadId: match.threadId,
              sessionFile: match.sessionFile,
              folder: match.folder,
            })
          }
        >
          <span className="line-clamp-2 text-xs text-t3">{marked(match.passage, query)}</span>
        </FoundRow>
      ))}
    </Section>
  );
}

/** `text`, cut around the words of `query` and with them marked. */
const marked = (text: string, query: string): ReactNode =>
  snippet(text, query).map((part, index) =>
    part.marked ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text, in order
      <mark key={index} className="bg-transparent font-medium text-t1">
        {part.text}
      </mark>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text, in order
      <span key={index}>{part.text}</span>
    ),
  );

/** A chat a search found outside the list: its title, what `children` say of it, and its folder. */
function FoundRow({
  title,
  folder,
  time,
  current,
  onOpen,
  children,
}: {
  readonly title: ReactNode;
  readonly folder: string;
  readonly time?: string;
  /** It is the chat shown. */
  readonly current: boolean;
  readonly onOpen: () => void;
  readonly children?: ReactNode;
}): ReactNode {
  return (
    <li className="rounded-md hover:bg-l1 has-[[aria-current=true]]:bg-l2">
      <button
        type="button"
        className="flex w-full min-w-0 flex-col gap-0.5 rounded-md px-2 py-1 text-left text-t2 outline-none hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=true]:text-t1 max-sm:min-h-11 tablet:min-h-11"
        aria-current={current ? "true" : undefined}
        onClick={onOpen}
      >
        <span className="flex w-full min-w-0 items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-[0.8125rem]">{title}</span>
          {time !== undefined && <span className="shrink-0 text-[11px] text-t3">{time}</span>}
        </span>
        {children}
        <span className="max-w-full truncate text-[11px] text-t3">{folder}</span>
      </button>
    </li>
  );
}

/** ＋ at a section's head, or another of its buttons. */
function Add({
  icon: Icon = Plus,
  label,
  tour,
  onClick,
}: {
  readonly icon?: LucideIcon;
  readonly label: string;
  readonly tour?: string;
  readonly onClick: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      data-tour={tour}
      aria-label={label}
      title={label}
      className="grid size-6 shrink-0 place-items-center rounded-sm text-t3 hover:bg-l1 hover:text-t1 max-sm:size-11 tablet:size-11"
      onClick={onClick}
    >
      <Icon className="size-3.5" />
    </button>
  );
}

/**
 * A section of the list under its name. With `onFold` the name is a button that folds it away and back (the chevron
 * points down while it is open); `action` sits at the head's end; `bare` children bring their own list.
 */
function Section({
  label,
  children,
  folded = false,
  onFold,
  action,
  bare = false,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly folded?: boolean;
  readonly onFold?: () => void;
  readonly action?: ReactNode;
  readonly bare?: boolean;
}): ReactNode {
  return (
    <section aria-label={label}>
      <div className="flex items-center gap-1 pt-3 short:pt-0">
        <h2 className="min-w-0 flex-1 text-xs font-medium text-t3">
          {onFold === undefined ? (
            <span className="block px-2 pt-1 pb-1">{label}</span>
          ) : (
            <button
              type="button"
              aria-expanded={!folded}
              className="flex w-full items-center gap-1 rounded-sm px-2 pt-1 pb-1 text-left outline-none hover:text-t2 focus-visible:ring-2 focus-visible:ring-ring max-sm:h-11 tablet:h-11"
              onClick={onFold}
            >
              {label}
              <ChevronRight
                className={cn("size-3 shrink-0 transition-transform", !folded && "rotate-90")}
                aria-hidden="true"
              />
            </button>
          )}
        </h2>
        {action}
      </div>
      {!folded && (bare ? children : <ul>{children}</ul>)}
    </section>
  );
}

/** Pin and Delete behind a phone's row swiped to the left, this wide each. */
const SWIPE_BUTTON = 72;

/** What a row can ask of the list, by the chat's id. */
interface RowDeeds {
  readonly open: (target: ChatTarget) => void;
  readonly prefetch: (id: ThreadId) => void;
  readonly pin: (id: ThreadId) => void;
  /** To Agents, as a persistent agent, or back to Chats. */
  readonly move: (id: ThreadId, toAgents: boolean) => void;
  readonly allowToAll: (id: ThreadId, may: boolean) => void;
  readonly takeRequests: (id: ThreadId, takes: boolean) => void;
  readonly wakeUps: (id: ThreadId) => void;
  readonly goOn: (id: ThreadId, to: HarnessInfo) => void;
  readonly rename: (id: ThreadId, typed: string) => void;
  readonly addTodo: (id: ThreadId) => void;
  readonly remove: (id: ThreadId) => void;
  readonly foldHelpers: (id: ThreadId) => void;
  readonly stop: (id: ThreadId) => void;
  readonly swipe: (id: ThreadId, open: boolean) => void;
}

const NOWHERE: readonly HarnessInfo[] = [];

/** One object for good that does each deed as the list last drawn does it. */
const deedsOf = (now: RefObject<RowDeeds | null>): RowDeeds => ({
  open: (target) => now.current?.open(target),
  prefetch: (id) => now.current?.prefetch(id),
  pin: (id) => now.current?.pin(id),
  move: (id, toAgents) => now.current?.move(id, toAgents),
  allowToAll: (id, may) => now.current?.allowToAll(id, may),
  takeRequests: (id, takes) => now.current?.takeRequests(id, takes),
  wakeUps: (id) => now.current?.wakeUps(id),
  goOn: (id, to) => now.current?.goOn(id, to),
  rename: (id, typed) => now.current?.rename(id, typed),
  addTodo: (id) => now.current?.addTodo(id),
  remove: (id) => now.current?.remove(id),
  foldHelpers: (id) => now.current?.foldHelpers(id),
  stop: (id) => now.current?.stop(id),
  swipe: (id, open) => now.current?.swipe(id, open),
});

/** A chat's row. Plain values only, and `does` the same object always: a row whose chat has no news is not drawn. */
const ChatRow = memo(function ChatRow({
  id,
  sessionFile,
  folder,
  title,
  place,
  state,
  saving = false,
  current,
  phone,
  swiped = false,
  saved = false,
  pinned = false,
  persistent = false,
  mayToAll,
  takesRequests,
  canMove = false,
  canWake = false,
  canStop = false,
  goesOnIn = NOWHERE,
  helpers,
  unfolded = false,
  does,
}: {
  readonly id: ThreadId;
  /** Its file; null while omp has written none. */
  readonly sessionFile: SessionFilePath | null;
  /** The folder it runs in, when that is not the list's (D1). */
  readonly folder?: FolderPath;
  readonly title: string;
  /** That folder's name, in small type after the title. */
  readonly place?: string;
  readonly state: ChatState;
  /** A new title is on its way to omp: shown already, muted until omp has saved it. */
  readonly saving?: boolean;
  /** It is the chat shown. */
  readonly current: boolean;
  /** On a phone the row has no buttons: a touch-and-hold opens its menu, Pin there too. */
  readonly phone: boolean;
  /** On a phone: the row is swiped open, showing Pin and Delete. One row at a time: the list keeps which. */
  readonly swiped?: boolean;
  /**
   * It can be read ahead, pinned, renamed, noted and deleted: not a chat whose first reply still runs, which has no file
   * yet, nor a normal chat of another folder.
   */
  readonly saved?: boolean;
  readonly pinned?: boolean;
  /** It is a persistent agent: under Agents, where nothing is pinned. */
  readonly persistent?: boolean;
  /** Whether it may message everyone, for its menu; without it that is not there. */
  readonly mayToAll?: boolean;
  /** Whether the feature requests come to it, for its menu; without it that is not there. */
  readonly takesRequests?: boolean;
  /** Move to Agents, or back to Chats, in its menu. */
  readonly canMove?: boolean;
  /** Its wake-ups, in its menu. */
  readonly canWake?: boolean;
  /** Stop running in its menu, for a chat that runs on the server now (D1). */
  readonly canStop?: boolean;
  /** The programs it can be gone on with in, in its menu: the same list for as long as they are the same. */
  readonly goesOnIn?: readonly HarnessInfo[];
  /** "3 subagents, 2 working", for a chat that had some in the last day; its arrow shows them (`unfolded`). */
  readonly helpers?: string;
  readonly unfolded?: boolean;
  readonly does: RowDeeds;
}): ReactNode {
  /** The chat the row opens. */
  const target: ChatTarget = {
    kind: "existing",
    threadId: id,
    sessionFile,
    ...(folder === undefined ? {} : { folder }),
  };
  // A pointer passing over the list reads nothing; one that rests on a row a moment reads that chat ahead.
  const resting = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [editing, setEditing] = useState(false);
  /** The rename ended with Enter or Esc: the caret goes back to the row. */
  const refocus = useRef(false);
  const titleButton = useRef<HTMLButtonElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  /** The row has a menu: a saved chat's Rename and Delete, a running chat's Stop running, or both. */
  const hasMenu = saved || canMove || canStop || goesOnIn.length > 0;
  const canPin = saved && !persistent;
  const now = {
    saved,
    canPin,
    canMove,
    canStop,
    canWake,
    persistent,
    mayToAll: mayToAll !== undefined,
    takesRequests: takesRequests !== undefined,
    goesOnIn,
  };
  /** What the open menu offers, as it was when it opened: an entry that came or went moved the others under the pointer. */
  const [offers, setOffers] = useState(now);
  const showMenu = (open: boolean): void => {
    if (open) setOffers(now);
    setMenuOpen(open);
  };
  const hold = useLongPress(() => {
    if (hasMenu) showMenu(true);
  });
  const swipe = useSwipe(
    canPin ? 2 * SWIPE_BUTTON : SWIPE_BUTTON,
    swiped,
    (next) => does.swipe(id, next),
    hold.onPointerCancel,
  );
  /** A phone's row with actions slides on a track, its Pin and Delete just past its right edge. */
  const track = phone && saved;
  useEffect(() => {
    if (editing || !refocus.current) return;
    refocus.current = false;
    titleButton.current?.focus();
  }, [editing]);
  const said = [
    title,
    place === undefined ? null : `in ${place}`,
    state === "waiting"
      ? "waiting for you"
      : state === "paused"
        ? "paused"
        : state === "running"
          ? "running"
          : state === "continuing"
            ? "continues when the usage limit resets"
            : null,
    helpers ?? null,
  ].filter((part) => part !== null);
  /** Under the title, in small type: its folder's name (D1), its helpers. */
  const below = [place, helpers].filter((part) => part !== undefined).join(" · ");
  return (
    <li
      className={cn(
        "group/row flex items-center rounded-md hover:bg-l1 has-[[aria-current=true]]:bg-l2",
        track && "relative overflow-hidden",
      )}
      // The list shuts an open row when a finger lands anywhere else.
      data-swiped={swiped ? "true" : undefined}
      onPointerEnter={() => {
        if (saved) resting.current = setTimeout(() => does.prefetch(id), PREFETCH_REST_MS);
      }}
      onPointerLeave={() => clearTimeout(resting.current)}
      // A press opens the chat, which reads its file itself: a read ahead after it would read it twice (#2768).
      onPointerDown={() => clearTimeout(resting.current)}
    >
      <div
        className={cn(
          "relative flex min-w-0 flex-1 items-center",
          track && !swipe.dragging && "transition-transform duration-200 ease-out",
        )}
        style={track ? { transform: `translateX(${-swipe.offset}px)` } : undefined}
      >
        {editing ? (
          <RenameField
            title={title}
            onDone={(typed, byKey) => {
              refocus.current = byKey;
              setEditing(false);
              if (typed !== null) does.rename(id, typed);
            }}
          />
        ) : (
          <button
            ref={titleButton}
            type="button"
            className={cn(
              "flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md px-2 text-left text-t2 outline-none group-hover/row:text-t1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-busy:text-t3 aria-[current=true]:text-t1 max-sm:h-11 tablet:h-11",
              // A second line for the folder's name: a little taller on a desktop; a touch row has the room.
              place !== undefined && "h-auto min-h-8 py-1",
              // Up and down stay the list's scroll; left and right are the row's swipe.
              phone && "touch-pan-y",
            )}
            aria-current={current ? "true" : undefined}
            aria-busy={saving ? "true" : undefined}
            // One phrase for a screen reader: the title and its state.
            aria-label={said.join(", ")}
            onClick={() => {
              // Both are asked, so neither keeps a skip for a later click.
              const held = hold.endsHold();
              const shut = swipe.endsSwipe();
              if (!held && !shut) does.open(target);
            }}
            {...(phone && {
              onPointerDown: (event: PointerEvent<HTMLButtonElement>) => {
                hold.onPointerDown(event);
                swipe.onPointerDown(event);
              },
              onPointerMove: swipe.onPointerMove,
              onPointerUp: (event: PointerEvent<HTMLButtonElement>) => {
                swipe.onPointerUp();
                hold.onPointerUp(event);
              },
              onPointerLeave: hold.onPointerLeave,
              onPointerCancel: () => {
                hold.onPointerCancel();
                swipe.onPointerCancel();
              },
              onContextMenu: hold.onContextMenu,
            })}
          >
            {state === "paused" ? (
              // A paused turn is still a turn, and the pause is what matters.
              <Pause aria-hidden="true" className="size-3 shrink-0 text-warn-ink" />
            ) : state === "continuing" ? (
              <Clock aria-hidden="true" className="size-3 shrink-0 text-t2" />
            ) : (
              <span
                aria-hidden
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  state === "waiting" && "bg-warn",
                  state === "running" && "bg-live",
                )}
              />
            )}
            {below === "" ? (
              <span className="min-w-0 flex-1 truncate">{title}</span>
            ) : (
              // The title keeps the row's width. Both lines fit the height of a row of one: helpers that come and go
              // move no row.
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="truncate">{title}</span>
                <span className="truncate text-[11px] text-t3">{below}</span>
              </span>
            )}
          </button>
        )}
        {hasMenu && (
          <>
            {!editing && !phone && canPin && (
              <button
                type="button"
                // In the row of its chat; the chat's title stays the name of the row's own button.
                aria-label={pinned ? "Unpin" : "Pin"}
                className={cn(
                  "grid size-6 shrink-0 place-items-center rounded-sm text-t3 hover:bg-l2 hover:text-t1 tablet:size-11",
                  REVEAL,
                )}
                onClick={() => does.pin(id)}
              >
                {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
              </button>
            )}
            <DropdownMenu open={menuOpen} onOpenChange={showMenu}>
              <DropdownMenuTrigger
                aria-label="More"
                // On a phone the trigger shows nothing and takes no taps: the menu opens on a touch-and-hold, at the
                // row's end. A screen reader still finds it.
                className={cn(
                  "grid shrink-0 place-items-center rounded-sm text-t3 outline-none hover:bg-l2 hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-l2 data-popup-open:text-t1 data-popup-open:opacity-100",
                  phone
                    ? "pointer-events-none size-px opacity-0"
                    : cn("mr-1 size-6 tablet:size-11", REVEAL),
                  // Out of the field's way, and still where the closing menu stands.
                  editing && "invisible absolute right-0",
                )}
              >
                <Ellipsis className="size-3.5" />
              </DropdownMenuTrigger>
              {/* Renaming, the closing menu leaves the caret in the title's field, so it stays there while the field is: one
                  taken away with its trigger gave the caret to whatever had it before (the folder's button, once a folder
                  had been opened), and the field closed at once. A function here took it from wherever the person had gone
                  meanwhile, the message box too: letters typed there right after went nowhere. */}
              <DropdownMenuContent className="w-auto" finalFocus={editing ? false : undefined}>
                {phone && offers.canPin && (
                  <DropdownMenuItem onClick={() => does.pin(id)}>
                    {pinned ? <PinOff /> : <Pin />}
                    {pinned ? "Unpin" : "Pin"}
                  </DropdownMenuItem>
                )}
                {offers.canMove && (
                  <DropdownMenuItem onClick={() => does.move(id, !offers.persistent)}>
                    {offers.persistent ? <MessageSquare /> : <Bot />}
                    {offers.persistent ? PERSISTENT.toChats : PERSISTENT.toAgents}
                  </DropdownMenuItem>
                )}
                {offers.mayToAll && (
                  <DropdownMenuCheckboxItem
                    checked={mayToAll === true}
                    onCheckedChange={(may) => does.allowToAll(id, may)}
                  >
                    <Megaphone />
                    {PERSISTENT.mayToAll}
                  </DropdownMenuCheckboxItem>
                )}
                {offers.takesRequests && (
                  <DropdownMenuCheckboxItem
                    checked={takesRequests === true}
                    onCheckedChange={(takes) => does.takeRequests(id, takes)}
                  >
                    <Lightbulb />
                    {PERSISTENT.takesRequests}
                  </DropdownMenuCheckboxItem>
                )}
                {offers.canWake && (
                  <DropdownMenuItem onClick={() => does.wakeUps(id)}>
                    <AlarmClock />
                    {WAKE_UPS.menu}
                  </DropdownMenuItem>
                )}
                <GoOnItems programs={offers.goesOnIn} onPick={(to) => does.goOn(id, to)} />
                {offers.saved && (
                  <DropdownMenuItem onClick={() => setEditing(true)}>
                    <PencilLine />
                    Rename
                  </DropdownMenuItem>
                )}
                {offers.canStop && (
                  <DropdownMenuItem onClick={() => does.stop(id)}>
                    <CircleStop />
                    Stop chat
                  </DropdownMenuItem>
                )}
                {offers.saved && (
                  <DropdownMenuItem onClick={() => does.addTodo(id)}>
                    <ListPlus />
                    Add to the to-do list
                  </DropdownMenuItem>
                )}
                {offers.saved && (
                  <DropdownMenuItem variant="destructive" onClick={() => does.remove(id)}>
                    <Trash2 />
                    Delete…
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
        {!editing && helpers !== undefined && (
          <HelpersArrow said={helpers} open={unfolded} onFold={() => does.foldHelpers(id)} />
        )}
        {track && !editing && (
          // Shut, the actions are hidden (no tap, tab stop or screen reader; the row's menu has them), once the row
          // has slid shut: the hiding waits out the slide.
          <div
            className={cn(
              "absolute inset-y-0 left-full flex",
              swiped || swipe.dragging
                ? "visible"
                : "invisible transition-[visibility] delay-200 duration-0",
            )}
          >
            {canPin && (
              <button
                type="button"
                className="w-18 bg-l3 font-medium text-t1 text-xs"
                onClick={() => {
                  does.swipe(id, false);
                  does.pin(id);
                }}
              >
                {pinned ? "Unpin" : "Pin"}
              </button>
            )}
            <button
              type="button"
              className="w-18 bg-(--bad-fill) font-medium text-white text-xs"
              onClick={() => {
                does.swipe(id, false);
                does.remove(id);
              }}
            >
              Delete
            </button>
          </div>
        )}
      </div>
    </li>
  );
});

/**
 * A chat's title, being renamed in its row. Enter or leaving the field saves it; Esc leaves it as it was. `byKey` says
 * the field ended from the keyboard, so the caret goes back to the row rather than staying wherever a click put it.
 */
function RenameField({
  title,
  onDone,
}: {
  readonly title: string;
  readonly onDone: (typed: string | null, byKey: boolean) => void;
}): ReactNode {
  const done = useRef(false);
  const finish = (typed: string | null, byKey: boolean): void => {
    if (done.current) return;
    done.current = true;
    onDone(typed, byKey);
  };
  return (
    <input
      aria-label="Chat title"
      defaultValue={title}
      // biome-ignore lint/a11y/noAutofocus: the field opens because Rename was chosen, so typing goes into it
      autoFocus
      onFocus={(event) => event.currentTarget.select()}
      onKeyDown={(event) => {
        if (isImeEnter(event)) return;
        if (event.key === "Enter") {
          event.preventDefault();
          finish(event.currentTarget.value, true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          finish(null, true);
        }
      }}
      onBlur={(event) => finish(event.currentTarget.value, false)}
      // The title stays where the row draws it (after the state dot), and the row keeps its height.
      className="h-8 min-w-0 flex-1 rounded-md bg-l1 pr-2 pl-[22px] text-[0.8125rem] text-t1 outline-none ring-1 ring-ring ring-inset max-sm:h-11 tablet:h-11"
    />
  );
}
