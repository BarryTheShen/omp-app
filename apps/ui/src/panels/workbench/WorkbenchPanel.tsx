import type { AppClient } from "@omp-app/client";
import {
  splitAttached,
  type ThreadId,
  WORK_THREAD_ANSWERED_IN_CHAT,
  WORK_THREAD_TITLE_MAX,
  type WorkThreadAnswer,
  type WorkThreadEntry,
  type WorkThreadEtas,
  type WorkThreadId,
  type WorkThreadImage,
  type WorkThreadKind,
  type WorkThreadLink,
  type WorkThreadProgress,
  type WorkThreadQuestionTypes,
  type WorkThreadQuote,
  type WorkThreadSortedKind,
  type WorkThreadState,
  type WorkThreadSummary,
  WorkThreadsPort,
} from "@omp-app/contracts";
import type { QuestionRecord } from "@omp-app/contracts/chat-host";
import { cn } from "cn";
import {
  ArrowLeft,
  Bug,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  CircleDot,
  Ellipsis,
  ListChecks,
  type LucideIcon,
  MessageCircleQuestionMark,
  MessagesSquare,
  Newspaper,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Sparkles,
} from "lucide-react";
import {
  Fragment,
  type KeyboardEvent,
  memo,
  type ReactNode,
  use,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import type { ChatController, ChatTarget } from "../../chat/controller";
import { FileChips } from "../../chat/FileChips";
import { OmpQuestionCard } from "../../chat/HostRequests";
import type { Outgoing } from "../../chat/useMessageBox";
import { useOnScreen } from "../../dashboard/useSeen";
import { isImeEnter } from "../../keys/ime";
import { LinkPlace } from "../../links/LinkEngine";
import { useDrawn } from "../../perf/drawn";
import { timedSend } from "../../perf/sends";
import { useWaitProbe } from "../../perf/waits";
import { usePhone } from "../../phone";
import { PlanCard } from "../../plan/PlanCard";
import { useOmpQuestions, usePlan } from "../../questions/waiting";
import {
  Markdown,
  ThreadLinkContext,
} from "../../vendor/collab-web/components/transcript/Markdown";
import { useThreadsNamed } from "../../vendor/collab-web/components/transcript/threadNames";
import { OpenImageContext, openImage } from "../../vendor/collab-web/tool-render/parts";
import { TabButton } from "../btw/BtwPanel";
import { decided, draftOf, QuestionFields } from "../btw/QuestionCard";
import { AnswerChat } from "./AnswerQuestions";
import { EntryQuotes } from "./EntryQuotes";
import { type Due, dueOf, useThreadEtas } from "./etas";
import { GoesAhead } from "./GoesAhead";
import { formBack, useKeptValue } from "./kept";
import {
  type Draft,
  EMPTY_FORM,
  type KeptDrafts,
  keptDrafts,
  keptForm,
  type NewThreadForm,
  NO_DRAFTS,
  withoutSent,
} from "./keptForms";
import {
  listAction,
  moveThroughThreads,
  onCtrlEnter,
  onEnter,
  pressOf,
  threadAction,
} from "./keys";
import { leftWith, withdrawnFor } from "./leftWords";
import { chatFolder, sentIn, threadChat, threadOpened } from "./messages";
import { isStandIn, OPENS_WITHIN_MS, SENDING } from "./outbox";
import { type PictureEntry, readPicture, uploadsOf } from "./pictures";
import { usePlanWords } from "./plans";
import { begunWith, useQuestionClocks, waitForMe, wentAhead } from "./questionClocks";
import {
  answerWords,
  setQuestionType,
  toDoWords,
  typeOf,
  useQuestionTypes,
  waitsFor,
} from "./questionTypes";
import {
  ALL_FOLDED,
  type AnswersRow,
  askedText,
  earlierText,
  foldOf,
  referencesOf,
  rowWith,
  type TimelineRow,
  threadRows,
} from "./rows";
import { emptyQuery, matchesQuery, parseQuery, useThreadSearch } from "./search";
import { chatName, hereOf, isOf, sharedWith, withWords } from "./shares";
import { ShownViews, type WorkbenchView } from "./shownViews";
import { ThreadChats } from "./ThreadChats";
import { ThreadTags } from "./ThreadTags";
import { ThreadTitle } from "./ThreadTitle";
import { TypeMark } from "./TypeMark";
import { threadEdits } from "./threadEdits";
import {
  FILTERS,
  type Filter,
  filtered,
  isNew,
  leftOf,
  litColor,
  litOf,
  nested,
  outboxOf,
  sinceText,
  subsOf,
  tabName,
  traceWorkbench,
  useEveryThread,
  useMinute,
  useRealThreadId,
  useWorkThread,
  useWorkThreadList,
  waitsOnYou,
} from "./threads";
import { useLeftWords } from "./useLeftWords";
import { useUndrawn } from "./useUndrawn";
import { showEntry, WaitingAway } from "./WaitingAway";
import { WorkbenchBox } from "./WorkbenchBox";
import { WorkbenchSearch } from "./WorkbenchSearch";
import {
  asksIn,
  authorName,
  KINDS,
  kindLabel,
  opensAt,
  opensWhereLeft,
  type ReadingPlace,
  recordOf,
  SORTED_KINDS,
  STATE_LABELS,
  titleOf,
  waitingIn,
} from "./words";

const failureText = (failure: unknown): string =>
  failure instanceof Error ? failure.message : String(failure);

const WHEN = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** Each kind's mark, as a repository's labels: seen at a glance in the list and the thread's head. */
const KIND_ICONS: Record<WorkThreadKind, LucideIcon> = {
  new: CircleDashed,
  bug: Bug,
  feature: Sparkles,
  task: ListChecks,
  question: MessageCircleQuestionMark,
  briefing: Newspaper,
};

function KindMark({
  kind,
  className = "",
}: {
  readonly kind: WorkThreadKind;
  readonly className?: string;
}): ReactNode {
  const Icon = KIND_ICONS[kind];
  return <Icon aria-hidden className={`size-3.5 shrink-0 ${className}`} />;
}

/** A thread's state as a repository shows an issue's: open green, closed muted, with its mark. */
function StateBadge({ state }: { readonly state: WorkThreadState }): ReactNode {
  const Icon = state === "open" ? CircleDot : CircleCheck;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${state === "open" ? "bg-ok/15 text-ok-ink" : "bg-l2 text-t2"}`}
    >
      <Icon aria-hidden className="size-3" />
      {STATE_LABELS[state]}
    </span>
  );
}

const SHOWN = new ShownViews(() => sessionStorage);
/** Its list as it was left: the tab, what was searched for, how far it was scrolled. */
interface ListPlace {
  readonly filter: Filter;
  readonly search: string;
  readonly top: number;
}
const LISTS = new Map<ThreadId, ListPlace>();
const listPlaceOf = (chat: ThreadId | null): ListPlace =>
  (chat === null ? undefined : LISTS.get(chat)) ?? { filter: "Open", search: "", top: 0 };
/** Where each thread was left, unless at its end. */
const PLACES = new Map<WorkThreadId, ReadingPlace>();
const NO_ENTRIES: readonly WorkThreadEntry[] = [];
/** The open panels, told when a thread is shown from outside (`showThreadIn`). */
const SHOWN_LISTENERS = new Set<(chat: ThreadId, view: WorkbenchView) => void>();

/**
 * Shows `thread` in `chat`'s Workbench, from outside it (a tap on the iPhone widget): kept for when that chat's
 * Workbench next shows, and at once in a panel that shows it now.
 */
export function showThreadIn(chat: ThreadId, thread: WorkThreadId): void {
  const view: WorkbenchView = { kind: "thread", id: thread };
  SHOWN.set(chat, view);
  for (const listener of SHOWN_LISTENERS) listener(chat, view);
}

/** Shows the list of `chat`'s Workbench, with the box at its foot, as `showThreadIn` shows a thread. */
export function showListIn(chat: ThreadId): void {
  SHOWN.set(chat, { kind: "list" });
  for (const listener of SHOWN_LISTENERS) listener(chat, { kind: "list" });
}

/** Esc from a Workbench view goes back, unless it leaves a text box with words in it (or a menu takes it first). */
const onEscBack =
  (back: () => void) =>
  (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    const target = event.target;
    if (
      (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) &&
      target.value !== ""
    )
      return;
    event.preventDefault();
    back();
  };

/**
 * A chat's Workbench (threads, one per piece of work, like a repository's issues): the threads of the chat you are in,
 * in two tabs as a repository's issues have (Open, what waits on you first; Closed), each with its kind, its label (In
 * progress, Waiting on you, Done), bar and what waits on you; a thread's timeline, with its questions to answer and a
 * box to write in; and New thread, which opens one for this
 * chat. Another chat focused shows its own list.
 */
export function WorkbenchPanel({
  client,
  chat,
  openChat,
}: {
  readonly client: AppClient;
  readonly chat: ChatController | null;
  readonly openChat?: (target: ChatTarget) => void;
}): ReactNode {
  const { list, missing, shares } = useWorkThreadList(client);
  const etas = useThreadEtas(client);
  const types = useQuestionTypes(client);
  /** The chat you are in, once omp gave it its id: the Workbench is its. */
  const here = chat?.threadId ?? null;
  const [view, setShownView] = useState<WorkbenchView>(() => SHOWN.of(here));
  /** The thread you just opened, whose reply box takes the keys once (not one you come back to later). */
  const [justOpened, setJustOpened] = useState<WorkThreadId | null>(null);
  // Where you were in each chat's Workbench (a thread, the list, the form) comes back when you return to that chat or
  // open the panel again, for as long as the page is open; a thread also once it is loaded again.
  const setView = (next: WorkbenchView): void => {
    if (here !== null) SHOWN.set(here, next);
    setShownView(next);
    setJustOpened(null);
  };
  const opened = (id: WorkThreadId): void => {
    setView({ kind: "thread", id });
    setJustOpened(id);
  };
  // Back from a thread (Esc, ← Threads), the keys go to its row, so the list's keys work on from there.
  const backFrom = useRef<WorkThreadId | null>(null);
  useEffect(() => {
    const id = backFrom.current;
    if (view.kind !== "list" || id === null) return;
    backFrom.current = null;
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-wb-open="${CSS.escape(id)}"]`)?.focus(),
    );
  }, [view]);
  const [{ filter, search: searchText }, setListPlace] = useState(() => listPlaceOf(here));
  const keepList = (change: Partial<ListPlace>): void => {
    const next = { ...listPlaceOf(here), ...change };
    if (here !== null) LISTS.set(here, next);
    // Its scroll is the element's own: nothing to draw.
    if (change.top === undefined) setListPlace(next);
  };
  const scroller = useRef<HTMLDivElement>(null);
  const listShown = view.kind === "list" && list !== null;
  useLayoutEffect(() => {
    if (listShown && scroller.current !== null) scroller.current.scrollTop = listPlaceOf(here).top;
  }, [here, listShown]);
  // Workbench's search (#146): words found on the server in every entry, and typed filters, as a repository's issues.
  const query = parseQuery(searchText);
  const found = useThreadSearch(client, query.words);
  // The page starts with open threads and recent closed ones: the Closed tab, a search, or a thread closed long ago
  // (named only by id) reads every thread.
  useEveryThread(
    client,
    filter === "Closed" ||
      !emptyQuery(query) ||
      (view.kind === "thread" &&
        list !== null &&
        !list.threads.some((thread) => thread.id === view.id)),
  );
  useDrawn("Workbench");
  useWaitProbe(client, "workbench: list", list === null && !missing && here !== null, "workbench");
  // What stops this chat until you answer (omp's questions, a plan to approve): at the top of its Workbench.
  const plan = usePlan(chat);
  const omp = useOmpQuestions(chat);
  const stops = omp.length + (plan === null ? 0 : 1);
  // A row's pin, rename, kind or close that the server refused: said above the list until the next one.
  const [rowProblem, setRowProblem] = useState<string | null>(null);
  const [edits] = useState(() => rowEdits(client, setRowProblem));
  // Another chat focused: its own Workbench, from its list (React's way of resetting state for a new prop).
  const [shownFor, setShownFor] = useState(here);
  if (shownFor !== here) {
    setShownFor(here);
    setShownView(SHOWN.of(here));
    setListPlace(listPlaceOf(here));
    setRowProblem(null);
  }
  /** What the panel shows now, for a send that comes back. */
  const now = useRef<{ readonly here: ThreadId | null; readonly view: WorkbenchView } | null>(null);
  useEffect(() => {
    now.current = { here, view };
    return () => {
      now.current = null;
    };
  }, [here, view]);
  /**
   * As the message box sends: the thread is in the list from the press on and goes on also after a reload (`outbox.ts`),
   * and what the server refuses comes back into the form. The form waited for the answer, and left meanwhile it kept
   * what had been sent, and its thread opened in the Workbench of the chat shown by then.
   */
  const openFromForm = (chat: ThreadId, form: NewThreadForm): void => {
    const list: WorkbenchView = { kind: "list" };
    setView(list);
    setRowProblem(null);
    const trace = traceWorkbench(client, "workbench-open");
    const pressed = Date.now();
    const { title, kind, text } = form;
    const box = `new:${chat}` as const;
    outboxOf(client)
      .send({ kind: "thread", chat, title, formKind: kind, text, images: [], box })
      .then(
        (thread) => {
          trace.done({ images: 0 });
          if (now.current?.view === list && Date.now() - pressed < OPENS_WITHIN_MS)
            opened(thread.id);
        },
        (failure: unknown) => {
          trace.cancel();
          void formBack(client, box, form);
          if (now.current?.here === chat)
            setRowProblem(
              `The thread was not opened: ${failureText(failure)} What you wrote is in New thread.`,
            );
        },
      );
  };
  useEffect(() => {
    const shown = (chat: ThreadId, next: WorkbenchView): void => {
      if (chat === here) setShownView(next);
    };
    SHOWN_LISTENERS.add(shown);
    return () => void SHOWN_LISTENERS.delete(shown);
  }, [here]);
  // A list once read stays on screen when a later read fails; only a server that never answered has no Workbench.
  if (missing && list === null)
    return <p className="px-3 py-2 text-sm text-t3">This server has no Workbench yet.</p>;
  if (here === null)
    return (
      <p className="px-3 py-2 text-sm text-t3">
        Open a chat to see its Workbench: its threads, one per plan, feature or bug.
      </p>
    );
  if (list === null) return <p className="px-3 py-2 text-sm text-t3">Reading the threads…</p>;
  if (view.kind === "thread")
    return (
      <ThreadView
        // Another thread opened from this one is a view of its own: in this one's it kept its scroll, not its own place,
        // and the entries of this one asked for their pictures under its id.
        key={`${view.id} ${view.at?.pressed ?? ""}`}
        client={client}
        id={view.id}
        at={view.at?.entry}
        chat={chat}
        openChat={openChat}
        onBack={() => {
          backFrom.current = view.id;
          setView({ kind: "list" });
        }}
        onOpenThread={(next, entry) =>
          setView({
            kind: "thread",
            id: next,
            ...(entry === undefined ? {} : { at: { entry, pressed: Date.now() } }),
          })
        }
        focusReply={justOpened === view.id}
      />
    );
  if (view.kind === "new")
    return (
      <NewThread
        client={client}
        here={here}
        onSend={(form) => openFromForm(here, form)}
        onCancel={() => setView({ kind: "list" })}
      />
    );
  const own = list.threads.filter((thread) => isOf(thread, here, shares));
  const searching = !emptyQuery(query);
  const threads = own.filter((thread) => matchesQuery(thread, query, found));
  const shown = filtered(threads, filter);
  const stopsShown = filter === "Open" && chat !== null && !searching;
  return (
    <section
      aria-label="Workbench threads"
      data-tour="workbench-panel"
      data-wb-list=""
      className="flex h-full min-h-0 flex-col"
      // Workbench's keys (`keys.ts`): / searches, Alt+N opens a new thread, Up and Down (J and K) move through the list.
      onKeyDown={(event) => {
        const action = listAction(pressOf(event));
        if (action === null) return;
        event.preventDefault();
        const root = event.currentTarget;
        if (action === "search") root.querySelector<HTMLInputElement>("[data-wb-search]")?.focus();
        else if (action === "new") setView({ kind: "new" });
        else moveThroughThreads(root, action === "next" ? 1 : -1);
      }}
    >
      {/* Open and Closed, and New thread at the row's end: one row, as a repository's issues head their list. In a narrow
        panel (a 1024 px window gives it 210 px) the button is its + alone, so the tabs keep their names whole. */}
      <div className="@container flex shrink-0 items-center gap-1 px-2 py-1.5">
        <div role="tablist" aria-label="Threads" className="row-scroll flex min-w-0 flex-1 gap-1">
          {FILTERS.map((name) => (
            <TabButton
              key={name}
              selected={filter === name}
              onClick={() => keepList({ filter: name })}
            >
              {tabName(name, threads, searching ? 0 : leftOf(list, here))}
            </TabButton>
          ))}
        </div>
        <Button
          size="sm"
          variant="outline"
          className="shrink-0"
          aria-label="New thread"
          title="New thread"
          onClick={() => setView({ kind: "new" })}
        >
          <Plus />
          <span className="hidden @[18rem]:inline">New thread</span>
        </Button>
      </div>
      <WorkbenchSearch
        text={searchText}
        onText={(search) => keepList({ search })}
        threads={own}
        className="px-2 pb-1.5"
      />
      <div
        ref={scroller}
        onScroll={(event) => keepList({ top: event.currentTarget.scrollTop })}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        {stopsShown && <ChatStops controller={chat} />}
        {stopsShown && <AnswerChat key={here} client={client} chat={here} onOpenChat={openChat} />}
        {rowProblem !== null && (
          <p role="alert" className="px-3 py-1 text-xs text-bad-ink">
            {rowProblem}
          </p>
        )}
        {shown.length === 0 && (!stopsShown || stops === 0) ? (
          <p className="px-3 py-2 text-sm text-t3">
            {searching
              ? `No ${filter === "Open" ? "open" : "closed"} thread matches.`
              : filter === "Open"
                ? "No open threads."
                : "No closed threads."}
          </p>
        ) : (
          <ul aria-label="Thread list" className="flex flex-col gap-1 px-2 pb-2">
            {nested(shown).map(({ thread, under }) => (
              <li key={thread.id}>
                <ThreadRow
                  thread={thread}
                  under={under}
                  subs={subsOf(list.threads, thread.id)}
                  partOf={titleOf(list.threads, thread.parent)}
                  sharedWith={sharedWith(thread, shares, here).map((one) => chatName(list, one))}
                  etas={etas}
                  types={types}
                  onOpen={() => setView({ kind: "thread", id: thread.id })}
                  edits={isStandIn(thread.id) ? undefined : edits}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      {/* Another chat's box is another box: a send under way opens and tells of itself in its own chat's Workbench only. */}
      <WorkbenchMessage key={here} client={client} here={here} chat={chat} onOpened={opened} />
    </section>
  );
}

/**
 * The message box at the foot of a chat's Workbench: what you type opens a thread of its own (a question, titled from
 * its first line) and the chat answers there, with no form to fill. Its text is kept until sent. Once sent the box is
 * yours again, for the next message too, while the one before is still on its way.
 */
function WorkbenchMessage({
  client,
  here,
  chat,
  onOpened,
}: {
  readonly client: AppClient;
  readonly here: ThreadId;
  /** The chat whose Workbench it is: `@` offers its files and its extensions' rows. */
  readonly chat: ChatController | null;
  readonly onOpened: (id: WorkThreadId) => void;
}): ReactNode {
  /** Whether this list is still what the panel shows. */
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const send = async (out: Outgoing, isFree: () => boolean): Promise<void> => {
    const trace = traceWorkbench(client, "workbench-open");
    const pressed = Date.now();
    try {
      const thread = await outboxOf(client).send({
        kind: "thread",
        chat: here,
        ...threadOpened(out.message, out.pictures.length),
        images: uploadsOf(out.pictures),
        box: `compose:${here}`,
      });
      trace.done({ images: out.pictures.length });
      // It is in the list since the press. It opens by itself only while that is still what was just done: seconds
      // after the send, on a slow link, it took the box away from under the next message being typed (Dec 22).
      if (shown.current && isFree() && Date.now() - pressed < OPENS_WITHIN_MS) onOpened(thread.id);
    } catch (failure) {
      trace.cancel();
      throw failure;
    }
  };
  return (
    <footer className="shrink-0 px-2 pt-1 pb-2">
      <WorkbenchBox
        client={client}
        kept={`compose:${here}`}
        to={here}
        place={{ kind: "workbench", chat: here }}
        label="Message the Workbench"
        placeholder="Tell this chat what you want…"
        sendLabel="Open a thread for it"
        hint={(opening) =>
          opening === 0
            ? "Opens a thread"
            : opening === 1
              ? "Opening a thread…"
              : `Opening ${opening} threads…`
        }
        menuOf={chat}
        sent={null}
        onSend={send}
      />
    </footer>
  );
}

/**
 * What stops the chat until you answer, as above its message box and answered in either place: the plan omp proposed in
 * plan mode, and omp's own questions. Nothing when nothing stops it.
 */
function ChatStops({ controller }: { readonly controller: ChatController }): ReactNode {
  const plan = usePlan(controller);
  const omp = useOmpQuestions(controller);
  if (plan === null && omp.length === 0) return null;
  return (
    <section
      aria-label="The chat waits for you"
      className="flex shrink-0 flex-col gap-1.5 px-2 pb-2"
    >
      <h3 className="px-1 text-xs font-medium text-warn-ink">The chat waits for you</h3>
      {plan !== null && <PlanCard controller={controller} proposal={plan} inPanel />}
      {omp.map((request) => (
        <OmpQuestionCard
          key={request.id}
          request={request}
          client={controller.client}
          chat={controller.threadId}
          answerWith={(answer) => controller.answer(request.id, answer)}
        />
      ))}
    </section>
  );
}

/** A thread's bar: how many of its steps are done. */
function ProgressBar({ thread }: { readonly thread: WorkThreadSummary }): ReactNode {
  const progress = thread.progress;
  if (progress === null) return null;
  return (
    <span
      role="progressbar"
      aria-label={`${progress.done} of ${progress.total} steps`}
      aria-valuemin={0}
      aria-valuemax={progress.total}
      aria-valuenow={progress.done}
      className="block h-1 w-full overflow-hidden rounded-full bg-l2"
    >
      <span
        className="block h-full rounded-full bg-primary"
        style={{ width: `${(100 * progress.done) / progress.total}%` }}
      />
    </span>
  );
}

/** What a row of the list changes without opening its thread: the person's pin, name, kind and open or closed. */
export interface RowEdits {
  readonly pin: (id: WorkThreadId, pinned: boolean) => void;
  readonly rename: (id: WorkThreadId, title: string) => void;
  readonly setKind: (id: WorkThreadId, kind: WorkThreadSortedKind) => void;
  readonly setState: (id: WorkThreadId, state: WorkThreadState) => void;
}

/** A list's edits, each shown at the press (`threadEdits`); one the server refused is said through `onProblem`. */
export function rowEdits(client: AppClient, onProblem: (words: string) => void): RowEdits {
  const edits = threadEdits(client);
  const told = (change: Promise<unknown>): void => {
    change.catch((failure: unknown) => onProblem(failureText(failure)));
  };
  return {
    pin: (id, pinned) => told(edits.pin(id, pinned)),
    rename: (id, title) => told(edits.rename(id, title)),
    setKind: (id, kind) => told(edits.setKind(id, kind)),
    setState: (id, state) => told(edits.setState(id, state)),
  };
}

/** When a thread's work is there, or was due: beside its progress, in a row and in its head. */
function DueMark({ due }: { readonly due: Due }): ReactNode {
  return (
    <span className={`shrink-0 tabular-nums ${due.late ? "text-warn-ink" : "text-t3"}`}>
      {due.text}
    </span>
  );
}

/** A row's small action button: its mark in t3, a fill on hover (the chat list's row buttons). */
const ROW_ACTION =
  "grid size-6 shrink-0 place-items-center rounded-sm text-t3 outline-none hover:bg-l2 hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring";

/**
 * A thread in the list: its kind's mark, lit amber while it waits on you and in the accent while its chat added something
 * since you read it (`litOf`), its title and how long ago it moved (a pin before it when pinned); under them what waits
 * on you (its questions to answer, and quieter what you have to do yourself) or how far it is, how many of its
 * sub-threads are closed, which other chats work in it, and its latest words. A
 * sub-thread sits indented under its parent (`under`); one listed apart from it names it ("Part of …"). With `edits`,
 * hovering or focusing the row shows its actions in place of the time: pin, rename (the title becomes a field), its
 * kind and close or reopen, without opening the thread.
 */
export function ThreadRow({
  thread,
  onOpen,
  under = false,
  subs,
  partOf = null,
  sharedWith: names = [],
  etas,
  types,
  edits,
}: {
  readonly thread: WorkThreadSummary;
  readonly onOpen: () => void;
  /** Shown right under its parent, indented. */
  readonly under?: boolean;
  /** Its sub-threads: how many, how many closed. */
  readonly subs?: { readonly total: number; readonly closed: number };
  /** Its parent's title, when it is a sub-thread. */
  readonly partOf?: string | null;
  /** The names of the other chats that work in it. */
  readonly sharedWith?: readonly string[];
  /** When the open threads' work is there (`useThreadEtas`). */
  readonly etas: WorkThreadEtas;
  /** What the questions that wait need of the person (`useQuestionTypes`). */
  readonly types: WorkThreadQuestionTypes | null;
  /** The row's own actions; none: the row only opens its thread. */
  readonly edits?: RowEdits;
}): ReactNode {
  const now = useMinute();
  const [renaming, setRenaming] = useState(false);
  // Its buttons and their menu are made once the pointer or the keys come to the row: unseen on every other one, they were
  // half of all a list drew (the dashboard's has some seventy rows).
  const [near, setNear] = useState(false);
  const waiting = waitsOnYou(thread);
  const fresh = isNew(thread);
  const lit = litOf(waiting, fresh);
  const pinned = thread.pinnedAt !== undefined;
  const { answer, toDo } = waitsFor(thread, types);
  const questions = answerWords(answer);
  const doing = toDoWords(toDo);
  const waits = waiting
    ? `, waiting on you: ${[questions, doing].filter((words) => words !== null).join(", ")}`
    : "";
  const due = dueOf(thread, etas, now);
  const parentSaid = partOf === null ? "" : `, sub-thread of ${partOf}`;
  const sharedSaid = names.length === 0 ? "" : `, shared ${withWords(names)}`;
  const editable = edits !== undefined && thread.kind !== "briefing";
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only makes the row's own buttons, which take the pointer and the keys themselves
    <div
      className={`group/row relative rounded-md ${waiting ? "bg-warn/5 shadow-[inset_2px_0_0_var(--color-warn)]" : ""} ${under ? "ml-4 w-[calc(100%-1rem)] border-l border-l2" : ""}`}
      onPointerEnter={() => setNear(true)}
      onFocus={() => setNear(true)}
    >
      {renaming && editable ? (
        <RowRename
          title={thread.title}
          onDone={(title) => {
            setRenaming(false);
            if (title !== null) edits.rename(thread.id, title);
          }}
        />
      ) : (
        <button
          type="button"
          aria-label={`${thread.title}, ${STATE_LABELS[thread.state]}${pinned ? ", pinned" : ""}${waits}${due === null ? "" : `, ${due.text}`}${fresh ? ", new since you read it" : ""}${parentSaid}${sharedSaid}`}
          title={thread.title}
          data-wb-open={thread.id}
          onClick={onOpen}
          className="flex w-full flex-col gap-1 rounded-md px-2 py-2 text-left outline-none hover:bg-l1 focus-visible:ring-2 focus-visible:ring-ring max-sm:py-2.5"
        >
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              data-lit={lit}
              className={`flex shrink-0 ${litColor(lit, "text-t3")}`}
              title={`${kindLabel(thread.kind)}${lit === "waits" ? ", waiting on you" : lit === "news" ? ", new since you read it" : ""}`}
            >
              <KindMark kind={thread.kind} />
            </span>
            <span
              className={`min-w-0 flex-1 truncate text-[0.8125rem] text-t1 ${fresh ? "font-semibold" : "font-medium"}`}
            >
              {thread.title}
            </span>
            {pinned && <Pin aria-hidden className="size-3 shrink-0 fill-current text-t3" />}
            <time
              dateTime={new Date(thread.updatedAt).toISOString()}
              title={WHEN.format(thread.updatedAt)}
              className={`shrink-0 text-xs text-t3 tabular-nums ${edits !== undefined ? "group-focus-within/row:invisible group-hover/row:invisible" : ""}`}
            >
              {isStandIn(thread.id) ? SENDING : sinceText(thread.updatedAt, now)}
            </time>
          </span>
          {(waiting || thread.progress !== null || due !== null) && (
            <span className="flex min-w-0 items-center gap-2 pl-5 text-xs">
              {waiting && questions !== null && (
                <span className="shrink-0 rounded-full bg-warn/15 px-1.5 font-medium text-warn-ink">
                  {questions} for you
                </span>
              )}
              {waiting && doing !== null && (
                <span className="shrink-0 rounded-full bg-l2 px-1.5 font-medium text-t2">
                  {doing}
                </span>
              )}
              {thread.progress !== null && (
                <span className="flex min-w-0 flex-1 items-center gap-1.5 text-t3">
                  <span className="shrink-0 tabular-nums">
                    {thread.progress.done}/{thread.progress.total}
                  </span>
                  <ProgressBar thread={thread} />
                </span>
              )}
              {due !== null && <DueMark due={due} />}
            </span>
          )}
          {subs !== undefined && subs.total > 0 && (
            <span className="pl-5 text-xs text-t3">
              {subs.closed}/{subs.total} sub-thread{subs.total === 1 ? "" : "s"} closed
            </span>
          )}
          {partOf !== null && !under && (
            <span className="line-clamp-1 pl-5 text-xs text-t3">Part of {partOf}</span>
          )}
          {names.length > 0 && (
            <span className="flex min-w-0 items-center gap-1 pl-5 text-xs text-t2">
              <MessagesSquare aria-hidden className="size-3 shrink-0" />
              <span className="truncate">{withWords(names)}</span>
            </span>
          )}
          {thread.last !== null && (
            <span className="line-clamp-1 pl-5 text-xs text-t3">{thread.last.text}</span>
          )}
        </button>
      )}
      {near && edits !== undefined && !renaming && (
        // Hidden (not only see-through) until the row is hovered or focused: a click where the time shows opens the
        // thread, and Tab from the row reaches the actions.
        <span className="invisible absolute top-1.5 right-1 flex items-center gap-0.5 rounded-md bg-panel group-focus-within/row:visible group-hover/row:visible">
          <button
            type="button"
            className={ROW_ACTION}
            aria-label={pinned ? `Unpin ${thread.title}` : `Pin ${thread.title}`}
            title={pinned ? "Unpin" : "Pin to the top"}
            onClick={() => edits.pin(thread.id, !pinned)}
          >
            {pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
          </button>
          {editable && (
            <button
              type="button"
              className={ROW_ACTION}
              aria-label={`Rename ${thread.title}`}
              title="Rename"
              onClick={() => setRenaming(true)}
            >
              <Pencil className="size-3.5" />
            </button>
          )}
          {editable && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    className={ROW_ACTION}
                    aria-label={`Kind of ${thread.title}: ${kindLabel(thread.kind)}`}
                    title="Kind"
                  />
                }
              >
                <KindMark kind={thread.kind} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-auto min-w-36">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Kind</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={thread.kind}
                    onValueChange={(next: unknown) => {
                      const picked = SORTED_KINDS.find((one) => one === next);
                      if (picked !== undefined && picked !== thread.kind)
                        edits.setKind(thread.id, picked);
                    }}
                  >
                    {SORTED_KINDS.map((kind) => (
                      <DropdownMenuRadioItem key={kind} value={kind}>
                        <KindMark kind={kind} />
                        {kindLabel(kind)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <button
            type="button"
            className={ROW_ACTION}
            aria-label={
              thread.state === "open" ? `Close ${thread.title}` : `Reopen ${thread.title}`
            }
            title={thread.state === "open" ? "Close" : "Reopen"}
            onClick={() => edits.setState(thread.id, thread.state === "open" ? "closed" : "open")}
          >
            {thread.state === "open" ? (
              <CircleCheck className="size-3.5" />
            ) : (
              <CircleDot className="size-3.5" />
            )}
          </button>
        </span>
      )}
    </div>
  );
}

/**
 * A row's title as a field, renaming the thread in place: Enter or leaving it keeps the name (null when empty or
 * unchanged), Escape keeps the old one.
 */
function RowRename({
  title,
  onDone,
}: {
  readonly title: string;
  readonly onDone: (title: string | null) => void;
}): ReactNode {
  const done = useRef(false);
  const finish = (value: string | null) => {
    if (done.current) return;
    done.current = true;
    const next = value?.trim() ?? "";
    onDone(next === "" || next === title ? null : next);
  };
  return (
    <div className="flex items-center gap-1.5 px-2 py-1.5">
      <Input
        autoFocus
        defaultValue={title}
        maxLength={WORK_THREAD_TITLE_MAX}
        aria-label="Thread name"
        className="h-7 text-[0.8125rem]"
        onFocus={(event) => event.currentTarget.select()}
        onKeyDown={(event) => {
          if (isImeEnter(event)) return;
          if (event.key === "Enter") finish(event.currentTarget.value);
          else if (event.key === "Escape") finish(null);
        }}
        onBlur={(event) => finish(event.currentTarget.value)}
      />
    </div>
  );
}

/**
 * A thread's steps folded to one line, "Step 3 of 5: Proxy" with its bar; open, the whole plan as a checklist (done
 * ticked, the next one marked). Without names, the bar and the count.
 */
function Steps({
  progress,
  whose,
}: {
  readonly progress: WorkThreadProgress;
  /** Whose a step is, by name, in a thread chats share. */
  readonly whose: (step: string) => string | null;
}): ReactNode {
  const named = useThreadsNamed();
  const { done, total, steps } = progress;
  const next = steps?.[done];
  const line = (
    <span className="flex min-w-0 items-center gap-2 text-xs">
      <span className="shrink-0 text-t2 tabular-nums">
        {done === total ? `All ${total} steps done` : `Step ${done + 1} of ${total}`}
      </span>
      {next !== undefined && <span className="min-w-0 flex-1 truncate text-t1">{named(next)}</span>}
    </span>
  );
  const bar = (
    <span
      role="progressbar"
      aria-label={`${done} of ${total} steps`}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      className="block h-1 w-full overflow-hidden rounded-full bg-l2"
    >
      <span
        className="block h-full rounded-full bg-primary"
        style={{ width: `${(100 * done) / total}%` }}
      />
    </span>
  );
  if (steps === undefined)
    return (
      <div className="flex flex-col gap-1.5 px-1">
        {line}
        {bar}
      </div>
    );
  return (
    <details className="group flex flex-col gap-1.5 px-1">
      <summary className="flex cursor-pointer list-none items-center gap-1 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRight
          aria-hidden
          className="size-3.5 shrink-0 text-t3 transition-transform group-open:rotate-90"
        />
        {line}
      </summary>
      <div className="flex flex-col gap-1.5 pt-1.5">
        {bar}
        <ol aria-label="Steps" className="flex flex-col gap-1 text-xs">
          {steps.map((step, at) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: the steps of one plan, in order; names may repeat
              key={`${at}-${step}`}
              className={`flex items-start gap-1.5 ${at < done ? "text-t3" : at === done ? "font-medium text-t1" : "text-t2"}`}
            >
              {at < done ? (
                <Check aria-label="done" className="mt-px size-3.5 shrink-0 text-ok-ink" />
              ) : (
                <span
                  aria-hidden
                  className={`mt-[3px] size-2.5 shrink-0 rounded-full border ${at === done ? "border-accent-ink bg-accent-ink/30" : "border-l4"}`}
                />
              )}
              <span className="min-w-0 break-words">
                {named(step)}
                {whose(step) !== null && (
                  <span className="font-normal text-t3"> · {whose(step)}</span>
                )}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}

/** A link as a line: a page opens in a new tab; a chat and another thread open here; a commit and a release are named. */
function LinkLine({
  link,
  openChat,
}: {
  readonly link: WorkThreadLink;
  readonly openChat?: (target: ChatTarget) => void;
}): ReactNode {
  const openThread = use(ThreadLinkContext);
  switch (link.kind) {
    case "issue":
    case "url":
      // Only a page opens from here; one kept from before may name another program's address.
      return /^https?:/i.test(link.url) ? (
        <a href={link.url} target="_blank" rel="noreferrer" className="text-accent-ink underline">
          {link.title ?? link.url}
        </a>
      ) : (
        <span>{link.url}</span>
      );
    case "commit":
      return <span className="font-mono">{link.sha.slice(0, 9)}</span>;
    case "release":
      return <span>Release {link.version}</span>;
    case "chat":
      return openChat === undefined ? (
        <span>{link.title ?? "A chat"}</span>
      ) : (
        <button
          type="button"
          className="text-accent-ink underline"
          onClick={() => openChat({ kind: "existing", threadId: link.threadId, sessionFile: null })}
        >
          {link.title ?? "Open the chat"}
        </button>
      );
    case "thread":
      return openThread === null ? (
        <span>{link.title ?? link.id}</span>
      ) : (
        <button
          type="button"
          className="text-accent-ink underline"
          onClick={() => openThread(link.id)}
        >
          {link.title ?? "Open the thread"}
        </button>
      );
  }
}

const isAtEnd = (list: HTMLElement): boolean =>
  list.scrollHeight - list.scrollTop - list.clientHeight < 48;

/** The first entry in view of a thread's `timeline`, and where it stands. */
function placeIn(timeline: HTMLElement): ReadingPlace | null {
  const { top } = timeline.getBoundingClientRect();
  for (const entry of timeline.querySelectorAll<HTMLElement>("[data-entry]")) {
    const place = entry.getBoundingClientRect();
    if (place.bottom > top) return { entry: entry.dataset.entry ?? "", under: place.top - top };
  }
  return null;
}

export function ThreadView({
  client,
  id: opened,
  chat,
  openChat,
  onBack,
  onOpenThread,
  listBeside = false,
  glance = false,
  focusReply = false,
  at: asked,
  backTo = "Threads",
}: {
  readonly client: AppClient;
  readonly id: WorkThreadId;
  /** The chat you are in: what stops it shows atop its threads too. */
  readonly chat: ChatController | null;
  readonly openChat?: (target: ChatTarget) => void;
  readonly onBack: () => void;
  /** Opens a thread in its place: a sub-thread from its parent, the parent from a sub-thread; a quote's, at its entry. */
  readonly onOpenThread?: (id: WorkThreadId, entry?: string) => void;
  /** The list stands beside the thread on a wide page (the dashboard): Back shows only when it does not. */
  readonly listBeside?: boolean;
  /** Nobody opened it: the page shows it by itself, so being on screen does not make it read. */
  readonly glance?: boolean;
  /** You just opened it (the message box, New thread): its reply box takes the keys, so you can write on at once. */
  readonly focusReply?: boolean;
  /** The entry it was opened for (a question picked elsewhere, a quote pressed): it opens there. */
  readonly at?: string | undefined;
  /** What Back goes to. */
  readonly backTo?: string;
}): ReactNode {
  // Opened while on its way to the server, it goes on under the id it got there.
  const id = useRealThreadId(client, opened);
  const arriving = isStandIn(id);
  const read = useWorkThread(client, id);
  useWaitProbe(client, "workbench: a thread", read === null, "workbench");
  // Its parent and its sub-threads, from the list every part of the page shares.
  const { list, shares } = useWorkThreadList(client);
  const all = list?.threads ?? [];
  const etas = useThreadEtas(client);
  const types = useQuestionTypes(client);
  const now = useMinute();
  const plan = usePlanWords(client, id, now);
  // Until it is read, its head shows as the list has it.
  const listed = read === null ? all.find((thread) => thread.id === id) : undefined;
  const thread = read ?? (listed === undefined ? null : { summary: listed });
  const entries = read?.entries ?? NO_ENTRIES;
  const state = thread?.summary.state;
  /** What was read as it was opened: what newer updates replaced of that is folded, and nothing folds while you look. */
  const [readTo, setReadTo] = useState<number | null>(null);
  if (readTo === null && read !== null) setReadTo(read.summary.seenAt ?? 0);
  const [unfolded, setUnfolded] = useState(ALL_FOLDED);
  const quotes = read?.quotes;
  const {
    asks,
    shown: inOrder,
    waiting,
    references,
  } = useMemo(() => {
    const asks = asksIn(entries);
    const shown = threadRows(entries, readTo ?? 0, unfolded);
    const rowOf = (entry: string) => rowWith(shown, entries, entry);
    const references = new Map(
      shown.rows.map((row, at) => [
        row.id,
        referencesOf(quotes?.[row.id], id, shown.rows, at, rowOf),
      ]),
    );
    return { asks, shown, waiting: waitingIn(shown.rows, asks, state), references };
  }, [entries, state, readTo, unfolded, quotes, id]);
  const timed = inOrder.rows;
  // Opened for an entry that is folded away, it unfolds there.
  const [ledTo, setLedTo] = useState<string | undefined>(undefined);
  if (read !== null && asked !== undefined && ledTo !== asked) {
    setLedTo(asked);
    const fold = foldOf(timed, rowWith(inOrder, entries, asked));
    if (fold !== undefined) setUnfolded((now) => new Set([...now, fold]));
  }
  const replyBox = `reply:${id}` as const;
  const [working, setBusy] = useState(false);
  const busy = working || arriving;
  const [problem, setProblem] = useState<string | null>(null);
  const edits = useMemo(() => threadEdits(client), [client]);
  const run = (work: () => Promise<unknown>): void => {
    setBusy(true);
    setProblem(null);
    work()
      .catch((failure: unknown) => setProblem(failureText(failure)))
      .finally(() => setBusy(false));
  };
  // Opened from the list with the keys (Enter on a row), the keys would fall to the page as the row goes: the thread
  // takes them, so R and Esc work at once. Keys held elsewhere (the chat's box, a reply box opened for you) stay there.
  const section = useRef<HTMLElement>(null);
  const shown = thread !== null;
  useEffect(() => {
    const active = document.activeElement;
    if (shown && !focusReply && (active === null || active === document.body))
      section.current?.focus({ preventScroll: true });
  }, [shown, focusReply]);
  // Opened, a thread that waits on you shows the first words you have not read, else what it asks (`opensAt`); any other
  // its newest entry, as a chat opens at its end. A new entry while you read at the end keeps the end in view, and one
  // while you read above moves nothing.
  const timeline = useRef<HTMLDivElement>(null);
  const placed = useRef(false);
  const atEnd = useRef(true);
  const count = entries.length;
  const seenAt = read?.summary.seenAt ?? 0;
  /** The entry it opens at, and how far under the view's top; null: at its end. Kept until it stands there. */
  const opens = useRef<{ readonly entry: string; readonly under?: number } | null | undefined>(
    undefined,
  );
  const opening = () => {
    if (opens.current === undefined) {
      const left = PLACES.get(id);
      const at = opensAt(timed, asks, seenAt, state);
      const wanted = asked === undefined ? undefined : rowWith(inOrder, entries, asked);
      if (wanted !== undefined && timed.some((entry) => entry.id === wanted))
        opens.current = { entry: wanted };
      else if (opensWhereLeft(timed, seenAt, left)) opens.current = left;
      else opens.current = at === null ? null : { entry: at.id };
    }
    return opens.current;
  };
  // The entries get one for good: a new one with every drawing of the page around them drew each of them again.
  const chatOpens = useRef(openChat);
  chatOpens.current = openChat;
  const openChatNow = useCallback((target: ChatTarget) => chatOpens.current?.(target), []);
  const threadOpens = useRef(onOpenThread);
  threadOpens.current = onOpenThread;
  const openThreadNow = useCallback(
    (thread: WorkThreadId, entry?: string) => threadOpens.current?.(thread, entry),
    [],
  );
  const goToRow = useCallback((row: string) => {
    if (timeline.current !== null) showEntry(timeline.current, row);
  }, []);
  const foldNow = useCallback((row: string) => {
    setUnfolded((now) => {
      const next = new Set(now);
      if (!next.delete(row)) next.add(row);
      return next;
    });
  }, []);
  const { above, below } = useUndrawn(timeline, timed.length, () => {
    const at = opening();
    return at === null ? timed.length : timed.findIndex((entry) => entry.id === at.entry);
  });
  const drawn = above === 0 && below === 0 ? timed : timed.slice(above, timed.length - below);
  // biome-ignore lint/correctness/useExhaustiveDependencies: placed as entries come, not as one of them changes
  useLayoutEffect(() => {
    const list = timeline.current;
    if (list === null || count === 0) return;
    if (!placed.current) {
      const at = opening();
      if (at === null) list.scrollTop = list.scrollHeight;
      else showEntry(list, at.entry, at.under);
      // With too few entries drawn below it, it cannot stand there yet: placed again as the next ones come.
      placed.current = below === 0 || list.scrollHeight - list.scrollTop - list.clientHeight > 1;
    } else if (atEnd.current) list.scrollTop = list.scrollHeight;
    atEnd.current = below === 0 && isAtEnd(list);
  }, [count, below]);
  // Where it is left, for when it is shown again: a glance at another chat took a long thread to its end.
  const idNow = useRef(id);
  idNow.current = id;
  useLayoutEffect(
    () => () => {
      const list = timeline.current;
      opens.current = undefined;
      if (list === null || !placed.current) return;
      placed.current = false;
      const place = atEnd.current ? null : placeIn(list);
      if (place === null) PLACES.delete(idNow.current);
      else PLACES.set(idNow.current, place);
      setReadTo(null);
    },
    [],
  );
  // Opened and on screen, the thread is read: what was new in it is not any more, on every device (the dot in the list
  // and on Workbench's button). A page in the background marks it once it is looked at.
  const lookedAt = useOnScreen(timeline, shown) && !glance;
  const heardAt = read?.summary.heardAt ?? null;
  useEffect(() => {
    if (!lookedAt || heardAt === null || heardAt <= seenAt) return;
    const mark = (): void => {
      if (document.visibilityState === "visible")
        void client
          .port(WorkThreadsPort)
          .seen({ id, at: heardAt })
          .catch(() => undefined);
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [client, id, lookedAt, heardAt, seenAt]);
  // On a phone the thread's head folds to one line once you scroll into the thread, and unfolds at its top (#147).
  const phone = usePhone();
  const [folded, setFolded] = useState(false);
  // Unfolded with Details while scrolled into the thread: it stays open as you scroll, until Less or the thread's top.
  const [held, setHeld] = useState(false);
  const back = (
    <Button
      size="sm"
      variant="ghost"
      aria-label={backTo}
      className={`-ml-1 max-sm:min-h-11 max-sm:min-w-11 ${listBeside ? "@4xl:hidden" : ""}`}
      onClick={onBack}
    >
      <ArrowLeft />
      <span className="max-sm:hidden">{backTo}</span>
    </Button>
  );
  if (thread === null)
    return (
      // The button at its own width, at the left, as the thread's head places it: a column stretched it across.
      <div className="flex flex-col items-start gap-2 px-2 py-1.5">
        {back}
        <p className="px-1 text-sm text-t3">Reading the thread…</p>
      </div>
    );
  const { summary } = thread;
  const due = dueOf(summary, etas, now);
  const chatId = threadChat(summary.owner, list?.mainChat);
  const others = shares[id]?.with ?? [];
  const here = hereOf(summary.owner, others, chat?.threadId ?? null);
  const stepOf = (step: string): string | null => {
    const of = shares[id]?.steps?.[step];
    return of === undefined ? null : of === here ? "This chat" : chatName(list, of);
  };
  const send = (out: Outgoing): Promise<unknown> => {
    // What you wrote shows: the end comes into view, wherever you were reading.
    atEnd.current = true;
    return outboxOf(client).send({
      kind: "message",
      thread: id,
      text: out.message,
      images: uploadsOf(out.pictures),
      box: replyBox,
    });
  };
  return (
    <section
      ref={section}
      tabIndex={-1}
      data-tour="workbench-panel"
      data-wb-thread=""
      aria-label={`Thread: ${summary.title}`}
      className="flex h-full min-h-0 flex-col outline-none"
      // R goes to the reply box, Alt+C closes or reopens the thread (`keys.ts`); Esc goes back to the list.
      onKeyDown={(event) => {
        const action = threadAction(pressOf(event));
        if (action === "reply") {
          event.preventDefault();
          event.currentTarget
            .querySelector<HTMLTextAreaElement>('textarea[aria-label="Write in the thread"]')
            ?.focus();
        } else if (action === "toggle") {
          event.preventDefault();
          if (!busy) run(() => edits.setState(id, summary.state === "open" ? "closed" : "open"));
        } else onEscBack(onBack)(event);
      }}
    >
      <header
        className={`flex shrink-0 flex-col gap-2 border-b border-l2 px-2 pt-1.5 pb-2.5 max-sm:gap-1.5 max-sm:pt-0.5 ${folded ? "max-sm:pb-0.5" : "max-sm:pb-2"}`}
      >
        {/* Back on the left, the thread's actions on the right: one row, as a repository heads an issue. On a phone the
          title joins the row and the actions sit in ⋯. */}
        <div className="flex min-w-0 items-center gap-1">
          {back}
          <h2 className="min-w-0 flex-1 text-[0.9375rem] leading-snug font-semibold break-words text-t1 sm:hidden">
            <ThreadTitle
              title={summary.title}
              disabled={busy || summary.kind === "briefing"}
              className={folded ? "truncate" : "line-clamp-2"}
              onRename={(title) => run(() => edits.rename(id, title))}
            />
          </h2>
          <span className="flex-1 max-sm:hidden" />
          {/* Its chat opens from elsewhere (the dashboard, another chat's link), not from inside that chat; in a chat the
              thread is shared with, by its name below. */}
          {summary.owner !== null &&
            openChat !== undefined &&
            !isOf(summary, chat?.threadId ?? null, shares) && (
              <Button
                size="sm"
                variant="ghost"
                className="text-t2 max-sm:hidden"
                onClick={() =>
                  openChat({
                    kind: "existing",
                    threadId: summary.owner as ThreadId,
                    sessionFile: null,
                  })
                }
              >
                Open its chat
              </Button>
            )}
          <Button
            size="sm"
            variant="outline"
            className="max-sm:hidden"
            disabled={busy}
            onClick={() =>
              run(() => edits.setState(id, summary.state === "open" ? "closed" : "open"))
            }
          >
            {summary.state === "open" ? <Check /> : <CircleDot />}
            {summary.state === "open" ? "Close thread" : "Reopen"}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label="Thread actions"
              className={cn(
                buttonVariants({ variant: "ghost", size: "icon" }),
                "shrink-0 text-t2 sm:hidden",
              )}
            >
              <Ellipsis />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-auto min-w-44">
              <DropdownMenuItem
                disabled={busy}
                onClick={() =>
                  run(() => edits.setState(id, summary.state === "open" ? "closed" : "open"))
                }
              >
                {summary.state === "open" ? <Check /> : <CircleDot />}
                {summary.state === "open" ? "Close thread" : "Reopen"}
              </DropdownMenuItem>
              {summary.owner !== null &&
                openChat !== undefined &&
                summary.owner !== chat?.threadId && (
                  <DropdownMenuItem
                    onClick={() =>
                      openChat({
                        kind: "existing",
                        threadId: summary.owner as ThreadId,
                        sessionFile: null,
                      })
                    }
                  >
                    Open its chat
                  </DropdownMenuItem>
                )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <h2 className="px-1 text-[0.9375rem] leading-snug font-semibold break-words text-t1 max-sm:hidden">
          <ThreadTitle
            title={summary.title}
            disabled={busy || summary.kind === "briefing"}
            onRename={(title) => run(() => edits.rename(id, title))}
          />
        </h2>
        {plan !== null && (
          <p className={cn("px-1 text-xs text-t2", folded && "max-sm:hidden")}>{plan}</p>
        )}
        {/* Folded on a phone it stays one line, kind, steps and tags packed beside the state, and Details unfolds the
          whole head where you are, without scrolling to the top. */}
        <div
          className={`flex items-center gap-x-2 gap-y-1 px-1 text-xs text-t3 ${folded ? "flex-nowrap overflow-hidden whitespace-nowrap" : "flex-wrap"}`}
        >
          <StateBadge state={summary.state} />
          {waitsOnYou(summary) && (
            <span className="rounded-full bg-warn/15 px-2 py-0.5 font-medium text-warn-ink">
              Waiting on you
            </span>
          )}
          {summary.kind === "briefing" ? (
            <span className="inline-flex items-center gap-1 text-t2">
              <KindMark kind={summary.kind} />
              {kindLabel(summary.kind)}
            </span>
          ) : (
            // The kind is the person's to give too: a click picks it, and the thread's chat is told to keep it.
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <button
                    type="button"
                    aria-label={`Kind: ${kindLabel(summary.kind)}`}
                    disabled={busy}
                    className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-t2 hover:bg-l2 hover:text-t1"
                  />
                }
              >
                <KindMark kind={summary.kind} />
                {kindLabel(summary.kind)}
                <ChevronDown className="size-3" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-auto min-w-36">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Kind</DropdownMenuLabel>
                  <DropdownMenuRadioGroup
                    value={summary.kind}
                    onValueChange={(next: unknown) => {
                      const picked = SORTED_KINDS.find((one) => one === next);
                      if (picked !== undefined && picked !== summary.kind)
                        run(() => edits.setKind(id, picked));
                    }}
                  >
                    {SORTED_KINDS.map((kind) => (
                      <DropdownMenuRadioItem key={kind} value={kind}>
                        <KindMark kind={kind} />
                        {kindLabel(kind)}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <span className="max-sm:hidden">
            opened {WHEN.format(summary.createdAt)} by {authorName(summary.createdBy, here)}
          </span>
          {/* Tags sit in the same line: on a phone a row of their own was one more line above the thread. */}
          {summary.kind !== "briefing" && (
            <ThreadTags
              client={client}
              id={id}
              tags={summary.tags ?? []}
              all={all}
              busy={busy}
              run={run}
            />
          )}
          {/* Folded on a phone there is one line of room: Details brings these. */}
          {!folded &&
            summary.kind !== "briefing" &&
            client.hasCapability("host.threads-shared") && (
              <ThreadChats
                client={client}
                id={id}
                owner={summary.owner}
                here={chat?.threadId ?? null}
                shared={others}
                list={list}
                busy={busy}
                run={run}
                {...(openChat === undefined
                  ? {}
                  : {
                      onOpen: (threadId) =>
                        openChat({ kind: "existing", threadId, sessionFile: null }),
                    })}
              />
            )}
          {folded && summary.progress !== null && (
            <span className="shrink-0 tabular-nums sm:hidden">
              {summary.progress.done}/{summary.progress.total}
              <span className="sr-only"> steps done</span>
            </span>
          )}
          {due !== null && <DueMark due={due} />}
          {phone && (folded || held) && (
            <button
              type="button"
              aria-expanded={!folded}
              className="ml-auto shrink-0 rounded-md px-1.5 py-0.5 text-t2 hover:bg-l2 hover:text-t1"
              onClick={() => {
                setHeld(folded);
                setFolded(!folded);
              }}
            >
              {folded ? "Details" : "Less"}
            </button>
          )}
        </div>
        {summary.progress !== null && (
          <div className={folded ? "max-sm:hidden" : ""}>
            <Steps progress={summary.progress} whose={stepOf} />
          </div>
        )}
        {/* The links are entries of the timeline too: on a phone the head leaves them out. */}
        {summary.links.length > 0 && (
          <ul
            aria-label="Links"
            className="flex flex-wrap gap-x-3 gap-y-1 px-1 text-xs max-sm:hidden"
          >
            {summary.links.map((link) => (
              <li key={JSON.stringify(link)}>
                <LinkLine link={link} openChat={openChat} />
              </li>
            ))}
          </ul>
        )}
        {(summary.parent ?? null) !== null && onOpenThread !== undefined && (
          <button
            type="button"
            className={`self-start px-1 text-left text-xs text-t2 underline-offset-2 hover:text-t1 hover:underline ${folded ? "max-sm:hidden" : ""}`}
            onClick={() => onOpenThread(summary.parent as WorkThreadId)}
          >
            Part of {titleOf(all, summary.parent) ?? "another thread"}
          </button>
        )}
      </header>
      {/* What stops the chat scrolls with the timeline, so a big plan or question never pushes the reply box away. */}
      <div
        ref={timeline}
        onScroll={(event) => {
          const list = event.currentTarget;
          atEnd.current = below === 0 && isAtEnd(list);
          // Folded once well into the thread, unfolded at its top; only a thread with room to spare folds, so the head
          // giving its height back cannot pull the timeline to its top and unfold it again.
          // Details holds it open while you read on, until Less or the thread's top.
          if (!phone) return;
          if (
            !folded &&
            !held &&
            list.scrollTop > 48 &&
            list.scrollHeight - list.clientHeight > 200
          )
            setFolded(true);
          else if (list.scrollTop < 8) {
            setFolded(false);
            setHeld(false);
          }
        }}
        className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        {chat !== null && isOf(summary, chat.threadId, shares) && (
          <div className="shrink-0 pt-2">
            <ChatStops controller={chat} />
          </div>
        )}
        {onOpenThread !== undefined && all.some((one) => one.parent === id) && (
          <section aria-label="Sub-threads" className="flex shrink-0 flex-col gap-1 px-2 pt-2">
            <h3 className="px-1 text-xs font-medium text-t2">
              Sub-threads · {subsOf(all, id).closed}/{subsOf(all, id).total} closed
            </h3>
            <ul className="flex flex-col gap-0.5">
              {all
                .filter((one) => one.parent === id)
                .map((one) => (
                  <li key={one.id}>
                    <ThreadRow
                      thread={one}
                      etas={etas}
                      types={types}
                      onOpen={() => onOpenThread(one.id)}
                    />
                  </li>
                ))}
            </ul>
          </section>
        )}
        <OwnerLinks client={client} owner={summary.owner}>
          <ol aria-label="Timeline" className="flex flex-col gap-3 px-3 py-3">
            {read === null && <li className="text-sm text-t3">Reading the thread…</li>}
            {drawn.map((row) => (
              <TimelineEntry
                key={row.id}
                client={client}
                thread={id}
                row={row}
                ask={row.type === "question" ? asks.get(row.id) : undefined}
                answeredBelow={inOrder.answeredBelow.get(row.id)}
                closed={state === "closed"}
                quotes={references.get(row.id)}
                onRow={goToRow}
                onFold={foldNow}
                openThread={onOpenThread === undefined ? undefined : openThreadNow}
                openChat={openChat === undefined ? undefined : openChatNow}
                here={here}
                filesIn={chatId}
                now={now}
              />
            ))}
          </ol>
        </OwnerLinks>
      </div>
      <footer className="flex shrink-0 flex-col gap-1.5 px-2 pt-1 pb-2">
        <WaitingAway
          timeline={timeline}
          asks={waiting.asks.filter((ask) => drawn.some((entry) => entry.id === ask))}
          questions={waiting.questions}
        />
        <WorkbenchBox
          client={client}
          kept={replyBox}
          to={chatId}
          place={{ kind: "thread", id }}
          label="Write in the thread"
          placeholder="Reply in the thread…"
          hint={(sending) => (sending === 0 ? null : "Sending…")}
          autoFocus={focusReply}
          // A thread of the chat you are in: `@` offers that chat's files and extensions' rows.
          menuOf={summary.owner !== null && summary.owner === chat?.threadId ? chat : null}
          sent={sentIn(entries)}
          onSend={send}
        />
        {problem !== null && (
          <span role="alert" className="text-xs text-bad-ink">
            {problem}
          </span>
        )}
      </footer>
    </section>
  );
}

/**
 * A thread's file links start in the folder of the chat that owns it (the list names each chat's folder), wherever the
 * thread is shown: the side panel, the dashboard. Where the folder is not known, the place around it holds.
 */
export function OwnerLinks({
  client,
  owner,
  children,
}: {
  readonly client: AppClient;
  readonly owner: ThreadId | null;
  readonly children: ReactNode;
}): ReactNode {
  const { list } = useWorkThreadList(client);
  const folder = list?.chats?.find((chat) => chat.threadId === owner)?.folder ?? null;
  return folder === null ? children : <LinkPlace folder={folder}>{children}</LinkPlace>;
}

type AskState = { answers: Map<string, WorkThreadAnswer>; sent: Set<string> };

/** What an event entry says, after who did it: one muted line, as a repository's issue shows a close or a label. */
function eventText(
  entry: TimelineRow,
  openChat: ((target: ChatTarget) => void) | undefined,
): { icon: LucideIcon; text: ReactNode } | null {
  switch (entry.type) {
    case "created":
      // Opened with its title only: one line. Images sent with it are its body, so it is an entry of its own then.
      return entry.text === "" && (entry.images?.length ?? 0) === 0
        ? { icon: CircleDot, text: "opened it" }
        : null;
    case "state":
      return entry.state === "open"
        ? { icon: CircleDot, text: "reopened it" }
        : { icon: CircleCheck, text: "closed it" };
    case "progress":
      return {
        icon: ListChecks,
        text: `moved it to step ${Math.min(entry.progress.done + 1, entry.progress.total)} of ${entry.progress.total}`,
      };
    case "links":
      return {
        icon: ChevronRight,
        text: (
          <>
            linked{" "}
            {entry.links.map((link, index) => (
              <Fragment key={JSON.stringify(link)}>
                {index > 0 && ", "}
                <LinkLine link={link} openChat={openChat} />
              </Fragment>
            ))}
          </>
        ),
      };
    case "owner":
      return {
        icon: ChevronRight,
        text: entry.owner === null ? "left it to no chat" : "handed it to a chat",
      };
    default:
      return null;
  }
}

/**
 * One entry of a thread's timeline. Words (the opening, messages, updates, asks) under their author's name and time,
 * yours on a card of their own; events (closed, reopened, a link, a step) as one muted line.
 */
const TimelineEntry = memo(function TimelineEntry({
  client,
  thread,
  row,
  ask,
  answeredBelow,
  closed,
  quotes,
  onRow,
  onFold,
  openThread,
  openChat,
  here,
  filesIn,
  now,
}: {
  readonly client: AppClient;
  readonly thread: WorkThreadId;
  readonly row: TimelineRow;
  readonly ask: AskState | undefined;
  /** For an ask with all its answers further down: the row that has them. */
  readonly answeredBelow: string | undefined;
  readonly closed: boolean;
  /** What you said, that a chat referred to. */
  readonly quotes: readonly WorkThreadQuote[] | undefined;
  /** Scrolls to a row. */
  readonly onRow: (row: string) => void;
  /** Folds or unfolds earlier updates. */
  readonly onFold: (row: string) => void;
  readonly openThread: ((id: WorkThreadId, entry?: string) => void) | undefined;
  readonly openChat: ((target: ChatTarget) => void) | undefined;
  /** The chat whose entries say "This chat"; the others go by their names. */
  readonly here: ThreadId | null;
  /** The chat whose folder holds the files its messages name. */
  readonly filesIn: ThreadId | null;
  /** The minute it is, for how long ago. */
  readonly now: number;
}): ReactNode {
  const who = authorName(row.by, here);
  const since = isStandIn(row.id) ? SENDING : sinceText(row.at, now);
  const line = (Icon: LucideIcon, text: ReactNode): ReactNode => (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-t3">
      <Icon aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 break-words">
        <span className="font-medium text-t2">{who}</span> {text}
      </span>
      <time className="ml-auto shrink-0 tabular-nums" title={WHEN.format(row.at)}>
        {since}
      </time>
    </span>
  );
  if (row.type === "earlier")
    return (
      <li data-entry={row.id} className="flex">
        <button
          type="button"
          aria-expanded={row.open}
          className="flex min-h-7 items-center gap-1.5 rounded-md text-xs text-t3 outline-none hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-11 tablet:min-h-11"
          onClick={() => onFold(row.id)}
        >
          <ChevronRight
            aria-hidden
            className={`size-3.5 shrink-0 transition-transform ${row.open ? "rotate-90" : ""}`}
          />
          {earlierText(row)}
        </button>
      </li>
    );
  const event = eventText(row, openChat);
  if (event !== null) return <li data-entry={row.id}>{line(event.icon, event.text)}</li>;
  const mine = row.by.kind === "person";
  return (
    <li data-entry={row.id} className="flex flex-col gap-1">
      {answeredBelow === undefined && (
        <span className="flex items-baseline gap-1.5 text-xs">
          <span className="font-medium text-t2">{who}</span>
          <time className="text-t3" title={WHEN.format(row.at)}>
            {since}
          </time>
        </span>
      )}
      <div
        className={mine && row.type !== "answers" ? "rounded-lg bg-l1 px-2.5 py-1.5" : undefined}
      >
        {row.type === "answers" ? (
          <Answered
            records={row.ask.questions
              .filter(({ id }) => row.answers.has(id))
              .map((question) => recordOf(row.ask.id, question, row.ask.at))}
            answers={row.answers}
          />
        ) : (
          <EntryBody
            client={client}
            thread={thread}
            entry={row}
            ask={ask}
            below={
              answeredBelow === undefined || row.type !== "question"
                ? undefined
                : line(
                    MessageCircleQuestionMark,
                    <>
                      {askedText(row)}{" "}
                      <button
                        type="button"
                        className="text-accent-ink outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => onRow(answeredBelow)}
                      >
                        Answered below
                      </button>
                    </>,
                  )
            }
            closed={closed}
            filesIn={filesIn}
          />
        )}
      </div>
      {quotes !== undefined && quotes.length > 0 && (
        <EntryQuotes
          quotes={quotes}
          here={{ thread, chat: here }}
          now={now}
          openThread={openThread}
          openChat={openChat}
        />
      )}
    </li>
  );
});

function EntryBody({
  client,
  thread,
  entry,
  ask,
  below,
  closed,
  filesIn,
}: {
  readonly client: AppClient;
  readonly thread: WorkThreadId;
  readonly entry: Exclude<TimelineRow, AnswersRow>;
  readonly ask: AskState | undefined;
  /** What stands for an ask that is answered further down. */
  readonly below: ReactNode | undefined;
  readonly closed: boolean;
  readonly filesIn: ThreadId | null;
}): ReactNode {
  switch (entry.type) {
    case "created":
    case "message": {
      const { text, files } =
        entry.by.kind === "person" ? splitAttached(entry.text) : { text: entry.text, files: [] };
      return (
        <div className="flex flex-col gap-1.5 text-sm break-words text-t1">
          {text !== "" && <Markdown text={text} />}
          {(entry.images?.length ?? 0) > 0 && (
            <EntryImages client={client} thread={thread} entry={entry} />
          )}
          {files.length > 0 && <FileChips files={files} folder={chatFolder(client, filesIn)} />}
        </div>
      );
    }
    case "update":
      return (
        <div className="flex flex-col gap-0.5 text-sm break-words text-t1">
          {entry.progress !== undefined && (
            <span className="text-xs text-t3">
              {entry.progress.done} of {entry.progress.total} steps done
            </span>
          )}
          <Markdown text={entry.text} />
        </div>
      );
    case "question":
      return (
        <AskCard
          client={client}
          thread={thread}
          entry={entry}
          ask={ask}
          below={below}
          closed={closed}
        />
      );
    default:
      return null;
  }
}

const NO_IMAGES: readonly WorkThreadImage[] = [];

/**
 * A message's images, small in the timeline (drawn here from their bytes, not through Markdown, which keeps pictures as
 * links); a click opens one full size, as a tool's image does.
 */
function EntryImages({
  client,
  thread,
  entry,
}: {
  readonly client: AppClient;
  readonly thread: WorkThreadId;
  readonly entry: PictureEntry;
}): ReactNode {
  const images = entry.images ?? NO_IMAGES;
  const open = use(OpenImageContext) ?? openImage;
  const [shown, setShown] = useState<Readonly<Record<string, string>>>({});
  const [missing, setMissing] = useState<readonly string[]>([]);
  useWaitProbe(
    client,
    "workbench: a picture",
    images.some((image) => shown[image.name] === undefined && !missing.includes(image.name)),
    "workbench",
  );
  useEffect(() => {
    let live = true;
    for (const [index, image] of (entry.images ?? NO_IMAGES).entries()) {
      readPicture(client, thread, entry, index)
        .then((read) => {
          if (live) setShown((now) => ({ ...now, [image.name]: read.data }));
        })
        .catch(() => {
          if (live) setMissing((now) => [...now, image.name]);
        });
    }
    return () => {
      live = false;
    };
  }, [client, thread, entry]);
  return (
    <ul aria-label="Images" className="flex flex-wrap gap-1.5">
      {images.map((image, index) => {
        const data = shown[image.name];
        const label = `Image ${index + 1} of ${images.length}`;
        return (
          <li key={image.name}>
            {data === undefined ? (
              <span className="flex h-24 w-32 items-center justify-center rounded-md border border-l2 bg-l1 text-xs text-t3">
                {missing.includes(image.name) ? "Not found" : "Loading…"}
              </span>
            ) : (
              <button
                type="button"
                aria-label={`Open ${label.toLowerCase()} full size`}
                className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => open({ type: "image", data, mimeType: image.mimeType })}
              >
                <img
                  src={`data:${image.mimeType};base64,${data}`}
                  alt={label}
                  className="max-h-40 max-w-full rounded-md border border-l2 object-contain"
                />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Questions that have their answer: each in its own words with what went to the chat, on a quiet card (only its mark
 * green), so a finished ask never outshouts one that still waits.
 */
function Answered({
  records,
  answers,
  children,
}: {
  readonly records: readonly QuestionRecord[];
  readonly answers: ReadonlyMap<string, WorkThreadAnswer> | undefined;
  readonly children?: ReactNode;
}): ReactNode {
  const named = useThreadsNamed();
  const given = records.map((record) => ({ record, answer: answers?.get(record.questionId) }));
  const how = given.every(({ answer }) => withdrawnFor(answer) !== null)
    ? "Withdrawn"
    : given.every(({ answer }) => wentAhead(answer))
      ? "Went ahead"
      : given.some(({ answer }) => answer?.note === WORK_THREAD_ANSWERED_IN_CHAT)
        ? "Answered (in the chat)"
        : "Answered";
  return (
    <section
      aria-label="Answered questions"
      className="flex flex-col gap-2 rounded-lg border border-l2 bg-l1 px-3 py-2.5"
    >
      <span className="flex items-center gap-1.5 text-xs font-medium text-t2">
        <CircleCheck className="size-3.5 text-ok-ink" />
        {how}
      </span>
      {given.map(({ record, answer }) => {
        const reason = withdrawnFor(answer);
        const said =
          reason !== null
            ? "Withdrawn"
            : answer === undefined || answer.skipped
              ? "Skipped"
              : [...answer.picked, ...(answer.typed === undefined ? [] : [answer.typed])].join(
                  "; ",
                );
        // The note that went with the answer, as the chat got it (a withdrawn one's reason); not the mark of an answer
        // given in the chat.
        const note =
          reason !== null
            ? reason
            : answer === undefined || answer.skipped || answer.note === WORK_THREAD_ANSWERED_IN_CHAT
              ? undefined
              : answer.note;
        return (
          <div key={record.id} className="flex flex-col gap-0.5">
            <span className="text-xs text-t3">{named(record.question)}</span>
            {/* The question's label and the answer, as the chat got them: "Order: After". */}
            <p className="text-sm break-words text-t1">
              {record.header !== undefined && (
                <span className="sr-only">{`${record.header}: `}</span>
              )}
              {named(said)}
            </p>
            {note !== undefined && (
              <p className="text-sm break-words whitespace-pre-wrap text-t2">
                {!wentAhead(answer) && <span className="text-t3">Note: </span>}
                {named(note)}
              </p>
            )}
          </div>
        );
      })}
      {children}
    </section>
  );
}

/** A thread's ask: its questions to answer, with Send; once every one went to the chat, the answers folded. */
export function AskCard({
  client,
  thread,
  entry,
  ask,
  below,
  alone = false,
  closed = false,
}: {
  readonly client: AppClient;
  readonly thread: WorkThreadId;
  readonly entry: WorkThreadEntry & { type: "question" };
  readonly ask: { answers: Map<string, WorkThreadAnswer>; sent: Set<string> } | undefined;
  /** What stands here once all of it is answered, where the answers stand further down; else the answers. */
  readonly below?: ReactNode;
  /** It stands without its thread, which would show what the chat went on with. */
  readonly alone?: boolean;
  /** In a closed thread, which waits for nothing: the questions can still be answered. */
  readonly closed?: boolean;
}): ReactNode {
  const records = entry.questions.map((question) => recordOf(entry.id, question, entry.at));
  const sent = ask?.sent ?? new Set<string>();
  // What you changed in this card, kept until sent (leaving the thread or reloading finds it), over where each answer
  // starts: its answer waiting on the server, else the recommended choice.
  const [kept, keep, , changeKeptDrafts] = useKeptValue<KeptDrafts>(
    client,
    `answers:${thread}:${entry.id}`,
    NO_DRAFTS,
    keptDrafts,
  );
  /** The questions whose answer went from this card. */
  const own = useRef(new Set<string>());
  const left = leftWith(
    entry.questions,
    ask?.answers,
    kept,
    (question) => own.current.has(question) && sent.has(question),
  );
  useLeftWords(client, thread, left, changeKeptDrafts);
  const drafts = new Map(
    records.map((record) => {
      const held = ask?.answers.get(record.questionId);
      return [
        record.questionId,
        kept[record.questionId] ??
          draftOf(record, held === undefined ? null : { ...held, answeredAt: entry.at }),
      ];
    }),
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const formId = useId();
  const types = useQuestionTypes(client);
  const markOf = (question: string): ReactNode => {
    const place = { thread, ask: entry.id, question };
    const type = typeOf(types, place);
    if (type === null) return null;
    return (
      <TypeMark
        type={type}
        onPick={(next) => {
          setProblem(null);
          setQuestionType(client, place, next).catch((failure: unknown) =>
            setProblem(`Not changed: ${failureText(failure)}`),
          );
        }}
      />
    );
  };
  const clockOf = useQuestionClocks(client);
  const aheadOf = (question: string): ReactNode => {
    const place = { thread, ask: entry.id, question };
    const clock = clockOf(place);
    if (clock === null) return null;
    return (
      <GoesAhead
        clock={clock}
        onWait={() => {
          setProblem(null);
          waitForMe(client, place).catch((failure: unknown) =>
            setProblem(`Not changed: ${failureText(failure)}`),
          );
        }}
      />
    );
  };
  const open = records.filter((record) => !sent.has(record.questionId));
  if (open.length === 0 && below !== undefined && problem === null) return below;
  if (open.length === 0)
    return (
      <Answered records={records} answers={ask?.answers}>
        {/* A delivery that failed after the answers were kept: said here, as the card folded. */}
        {problem !== null && (
          <span role="alert" className="text-xs text-bad-ink">
            {problem}
          </span>
        )}
      </Answered>
    );
  /** What the chat went on with while the others wait. */
  const gone = records.filter(
    (record) =>
      alone && sent.has(record.questionId) && wentAhead(ask?.answers.get(record.questionId)),
  );
  const ready = open.filter((record) => decided(drafts.get(record.questionId) as Draft));
  const all = ready.length === open.length;
  const send = (): void => {
    // (The keys come here also while it is on its way.)
    if (busy || ready.length === 0) return;
    setBusy(true);
    setProblem(null);
    void (async () => {
      const port = client.port(WorkThreadsPort);
      const going = Object.fromEntries(
        Object.entries(kept).filter(([id]) => ready.some(({ questionId }) => questionId === id)),
      );
      for (const record of ready) {
        const draft = drafts.get(record.questionId) as Draft;
        await timedSend(
          client,
          "workbench answer",
          port.answer({
            id: thread,
            ask: entry.id,
            questionId: record.questionId,
            answer: draft.skipped
              ? { picked: [], skipped: true }
              : {
                  picked: [...draft.picked],
                  ...(draft.typed === undefined || draft.typed.trim() === ""
                    ? {}
                    : { typed: draft.typed.trim() }),
                  ...(draft.note === undefined || draft.note.trim() === ""
                    ? {}
                    : { note: draft.note.trim() }),
                  skipped: false,
                },
          }),
        );
      }
      // Every question answered: the server sent them together. Some left: the ready ones go now.
      if (!all) await port.sendAnswers({ id: thread, ask: entry.id });
      changeKeptDrafts((now) => withoutSent(now, going));
    })()
      .catch((failure: unknown) => setProblem(failureText(failure)))
      .finally(() => {
        for (const { questionId } of ready) own.current.add(questionId);
        setBusy(false);
      });
  };
  return (
    <div className="flex flex-col gap-2">
      {gone.length > 0 && <Answered records={gone} answers={ask?.answers} />}
      <section
        id={formId}
        aria-label={`Questions: ${open.map((record) => record.header ?? record.question).join(", ")}`}
        className="flex flex-col gap-3 rounded-lg border border-warn/40 bg-card px-3 py-2.5"
        onKeyDown={onCtrlEnter(send)}
      >
        {/* What waits on you, said where you answer it, as the list row and the chat's own stops say it. */}
        <span className="flex items-center gap-1.5 text-xs font-medium text-warn-ink">
          <MessageCircleQuestionMark aria-hidden className="size-3.5" />
          {closed ? "Not answered" : "Waiting on you"} · {open.length} question
          {open.length === 1 ? "" : "s"}
        </span>
        {open.map((record) => (
          <QuestionFields
            key={record.id}
            record={record}
            draft={drafts.get(record.questionId) as Draft}
            mark={markOf(record.questionId)}
            ahead={aheadOf(record.questionId)}
            onChange={(draft) => {
              const place = { thread, ask: entry.id, question: record.questionId };
              begunWith(client, place, clockOf(place));
              keep({ ...kept, [record.questionId]: draft });
            }}
            onEnter={() => undefined}
          />
        ))}
        <div className="flex flex-wrap items-center gap-2">
          {/* Two buttons, each its own element (the keys): one element with its classes swapped morphs from the filled
            look to the outline (the button's transition-all), and the fill was left half drawn over the label. */}
          {all || open.length === 1 ? (
            <Button key="send-all" size="sm" disabled={busy || !all} onClick={send}>
              {open.length === 1 ? "Send answer" : "Send answers"}
            </Button>
          ) : (
            // Some answered, some not: those go now and the rest wait here.
            <Button
              key="send-ready"
              size="sm"
              variant="outline"
              disabled={busy || ready.length === 0}
              onClick={send}
            >
              Send {ready.length} answer{ready.length === 1 ? "" : "s"} now
            </Button>
          )}
          {open.length > 1 && (
            <span className="text-xs text-t3 tabular-nums">
              {ready.length} of {open.length} answered
            </span>
          )}
          {problem !== null && (
            <span role="alert" className="text-xs text-bad-ink">
              {problem}
            </span>
          )}
        </div>
      </section>
    </div>
  );
}

/** New thread in this chat's Workbench: its title, kind and what you want; the chat takes it up and answers in it. */
function NewThread({
  client,
  here,
  onSend,
  onCancel,
}: {
  readonly client: AppClient;
  /** The chat whose Workbench it is. */
  readonly here: ThreadId;
  /** Takes the form's words, which are kept there no longer. */
  readonly onSend: (form: NewThreadForm) => void;
  readonly onCancel: () => void;
}): ReactNode {
  // The form is kept until it is sent, as every Workbench box is.
  const [form, keepForm, forgetForm] = useKeptValue<NewThreadForm>(
    client,
    `new:${here}`,
    EMPTY_FORM,
    keptForm,
  );
  const { title, kind, text } = form;
  const ok = title.trim() !== "";
  const open = (): void => {
    if (!ok) return;
    forgetForm();
    onSend({ title: title.trim(), kind, text: text.trim() });
  };
  return (
    <section
      data-tour="workbench-panel"
      aria-label="New thread"
      className="flex flex-col gap-3 px-3 py-2"
      onKeyDown={(event) => {
        onCtrlEnter(open)(event);
        onEscBack(onCancel)(event);
      }}
    >
      <div className="flex items-center gap-1">
        <Button size="sm" variant="ghost" className="-ml-1 max-sm:min-h-11" onClick={onCancel}>
          <ArrowLeft />
          Threads
        </Button>
      </div>
      <h2 className="text-[0.9375rem] font-semibold text-t1">New thread</h2>
      <Input
        aria-label="Title"
        placeholder="Title"
        value={title}
        onChange={(event) => keepForm({ ...form, title: event.target.value })}
        onKeyDown={onEnter(open)}
      />
      {/* The kinds as chips with their marks, as the list shows them: a tap picks one. */}
      <RadioGroup
        aria-label="Kind"
        value={kind}
        onValueChange={(value) => keepForm({ ...form, kind: value as NewThreadForm["kind"] })}
        className="flex flex-wrap gap-1.5"
      >
        {KINDS.map((one) => (
          // biome-ignore lint/a11y/noLabelWithoutControl: the round mark inside is the control
          <label
            key={one.kind}
            className={`relative flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs focus-within:ring-2 focus-within:ring-ring max-sm:min-h-11 max-sm:px-3.5 ${kind === one.kind ? "border-accent-ink bg-primary/15 text-t1" : "border-l2 text-t2 hover:bg-l1"}`}
          >
            {/* The radio covers the chip, unseen: a click or tap anywhere on it picks the kind. */}
            <RadioGroupItem
              value={one.kind}
              aria-label={one.label}
              className="absolute inset-0 size-full rounded-full border-0 opacity-0"
            />
            <KindMark kind={one.kind} />
            {one.label}
          </label>
        ))}
      </RadioGroup>
      <Textarea
        aria-label="Details (optional)"
        rows={3}
        placeholder="Details (optional)"
        className="max-h-[min(calc(12lh_+_1rem),40dvh)] min-h-[3lh] resize-none [field-sizing:content]"
        value={text}
        onChange={(event) => keepForm({ ...form, text: event.target.value })}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!ok} onClick={open}>
          Open the thread
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <span className="text-xs text-t3">Enter in the title, or Ctrl+Enter, opens it</span>
      </div>
    </section>
  );
}
