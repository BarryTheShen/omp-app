import type { SessionEntry } from "@oh-my-pi/pi-wire";
import type { AppClient } from "@omp-app/client";
import type { SessionFilePath } from "@omp-app/contracts";
import { ChevronLeft, ChevronRight, CircleStop, SendHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import type { ChatController } from "../chat/controller";
import { userText } from "../chat/MessageActions";
import { transcriptOnly } from "../chat/store";
import { type RowActions, TranscriptList } from "../chat/TranscriptList";
import { isImeEnter } from "../keys/ime";
import { KEYS, keycap } from "../keys/table";
import { useLate } from "../late";
import { ChatName } from "../place/ShownChat";
import { matchesHotkey } from "../tour/keys";
import { fmtCost, fmtTokens } from "../vendor/collab-web/lib/format";
import { WholeEntryContext, WholeStepContext } from "../vendor/collab-web/lib/whole";
import { agentBoxes, useAgentBox } from "./agentBox";
import { readBrief, useAgentLog } from "./agentLog";
import { agentRuns } from "./agentOrder";
import type { KnownAgent } from "./endedAgent";
import { helperName, howLong, STATE_WORDS, workedFor } from "./helpers";
import { useAgentOpenTrace } from "./openTrace";
import { markRunTime, type RunTimeMark, runTimeAt } from "./runTime";

/** A helper's log only shows: nothing in it can be retried, edited or stopped from here. */
const READ_ONLY: RowActions = {
  onRetry: async () => undefined,
  continuesAt: null,
  onDontContinue: async () => undefined,
  onSwitchModel: () => undefined,
  onStopShell: async () => undefined,
  onDismissNotice: () => undefined,
  onShareOpened: () => undefined,
  onEdit: () => undefined,
  canEdit: false,
};

const NONE: readonly KnownAgent[] = [];
const NO_AGENTS = (): readonly KnownAgent[] => NONE;
const never = () => () => undefined;

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** The chat's helpers as this page knows them; none while the chat opens. */
function useAgentsOf(controller: ChatController | null): readonly KnownAgent[] {
  const store = controller?.store;
  return useSyncExternalStore(
    store?.subscribe ?? never,
    store === undefined ? NO_AGENTS : () => store.getSnapshot().agents,
  );
}

/** A helper's name, where the window says what is in its middle. */
export function HelperName({
  controller,
  id,
}: {
  readonly controller: ChatController | null;
  readonly id: string;
}): ReactNode {
  return helperName(id, useAgentsOf(controller));
}

/**
 * One of a chat's helpers (omp's subagents) in the chat's place: what it was told, what it does as it does it, its
 * numbers, Stop while it works, and a box to write to it. One that has finished goes on with a message. Esc and the key
 * that opened it lead back to its chat, which stays open under it.
 */
export function HelperView({
  client,
  controller,
  id,
  file,
  onChat,
  onAll,
}: {
  readonly client: AppClient;
  /** Its chat; null while that opens. */
  readonly controller: ChatController | null;
  readonly id: string;
  /** Its transcript, where what led here knew it: its log is read before the chat is open. */
  readonly file: SessionFilePath | null;
  readonly onChat: () => void;
  /** Shows the chat's list of them; none in the lite view, which has no panels. */
  readonly onAll?: (() => void) | undefined;
}): ReactNode {
  const agents = useAgentsOf(controller);
  const unread = useSyncExternalStore(
    controller?.store.subscribe ?? never,
    () => controller?.store.getSnapshot().agentsUnread ?? null,
  );
  const agent = agents.find((each) => each.id === id);
  // An old one is not among the newest, which come with the chat.
  const missing = agent === undefined && unread !== null;
  useEffect(() => {
    if (missing) controller?.readAllAgents();
  }, [missing, controller]);
  const running = agent !== undefined && agentRuns(agent);
  const from = agent?.sessionFile ?? file ?? undefined;
  const log = useAgentLog(client, from, running);
  useAgentOpenTrace(client, log.loaded ? log.entries.length : null, running);
  const { entries, error } = log;
  const snapshot = useMemo(
    () => transcriptOnly(entries, running, { hasOlder: log.hasOlder, olderLoad: log.olderLoad }),
    [entries, running, log.hasOlder, log.olderLoad],
  );
  const name = helperName(id, agents);
  const view = useRef<HTMLElement | null>(null);
  // The keys are the view's from the start, so that Esc leads back and stops nothing in the chat.
  useEffect(() => view.current?.focus({ preventScroll: true }), []);
  // Stop goes away as it ends; the focus it had stays in the view.
  useEffect(() => {
    if (!running && document.activeElement === document.body)
      view.current?.focus({ preventScroll: true });
  }, [running]);
  const gone = missing && unread === 0 && from === undefined;
  return (
    <section
      ref={view}
      tabIndex={-1}
      aria-label={name}
      data-tour="helper"
      className="absolute inset-0 flex min-h-0 flex-col bg-panel outline-none"
      onKeyDown={(event) => {
        const back =
          (event.key === "Escape" && !event.nativeEvent.isComposing) ||
          matchesHotkey(event.nativeEvent, KEYS.helper.hotkey);
        if (!back || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        onChat();
      }}
    >
      <Head
        controller={controller}
        agent={agent}
        name={name}
        entries={entries}
        count={agents.length + (unread ?? 0)}
        onChat={onChat}
        onAll={onAll}
      />
      {from !== undefined && (
        <Brief
          key={from}
          client={client}
          file={from}
          start={log.loaded && !log.hasOlder ? entries : null}
          line={agent?.assignment ?? agent?.task}
        />
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        {from === undefined ? (
          <Empty gone={gone} started={agent !== undefined} />
        ) : (
          <WholeStepContext value={log.wholeStep}>
            <WholeEntryContext value={log.wholeEntry}>
              <TranscriptList
                snapshot={snapshot}
                onNearTop={log.loadOlder}
                actions={READ_ONLY}
                welcome={null}
                label={`${name}'s log`}
                edge
                beginning="Beginning of its log"
              />
            </WholeEntryContext>
          </WholeStepContext>
        )}
        {error !== null && (
          <p role="alert" className="px-4 py-2 text-xs text-bad-ink">
            Its transcript could not be read: {error}
          </p>
        )}
      </div>
      {controller !== null && agent !== undefined && (
        <Box controller={controller} agent={agent} name={name} running={running} />
      )}
    </section>
  );
}

function Empty({
  gone,
  started,
}: {
  readonly gone: boolean;
  readonly started: boolean;
}): ReactNode {
  const late = useLate();
  return (
    <p className="grid flex-1 place-items-center px-6 text-center text-[0.8125rem] text-t3">
      {gone
        ? "This helper is not there any more."
        : started
          ? "It has written nothing yet."
          : late
            ? "Reading what it did…"
            : null}
    </p>
  );
}

/** The way back to its chat, its name and state, Stop while it works, and its numbers. */
function Head({
  controller,
  agent,
  name,
  entries,
  count,
  onChat,
  onAll,
}: {
  readonly controller: ChatController | null;
  readonly agent: KnownAgent | undefined;
  readonly name: string;
  readonly entries: readonly SessionEntry[];
  /** How many helpers the chat has. */
  readonly count: number;
  readonly onChat: () => void;
  readonly onAll?: (() => void) | undefined;
}): ReactNode {
  const running = agent !== undefined && agentRuns(agent);
  const counted = useRunTime(agent?.progress?.durationMs, running);
  const ran = counted ?? (agent === undefined ? null : workedFor(agent, Date.now()));
  const p = agent?.progress;
  const model = p?.resolvedModel ?? modelIn(entries);
  const numbers = [
    ran === null ? null : howLong(ran),
    p === undefined ? null : `${p.toolCount} ${p.toolCount === 1 ? "tool" : "tools"}`,
    p === undefined ? null : `${fmtTokens(p.tokens)} tokens`,
    p === undefined ? null : fmtCost(p.cost),
  ].filter((each) => each !== null);
  return (
    <header className="flex shrink-0 flex-col gap-0.5 border-b border-l2 px-2 py-1.5">
      <div className="flex min-w-0 items-center gap-1">
        <button
          type="button"
          title={`Back to its chat  ${keycap(KEYS.helper)}`}
          className="flex h-6 min-w-0 items-center gap-0.5 rounded-sm pr-2 text-xs text-t3 outline-none hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring max-sm:h-11 tablet:h-11"
          onClick={onChat}
        >
          <ChevronLeft aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="sr-only">Back to </span>
          <span className="truncate">
            {controller === null ? "Its chat" : <ChatName controller={controller} />}
          </span>
        </button>
        <span className="flex-1" />
        {onAll !== undefined && count > 1 && (
          <button
            type="button"
            aria-label={`All ${count} subagents of the chat`}
            className="h-6 shrink-0 rounded-sm px-2 text-xs text-t3 outline-none hover:bg-l1 hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring max-sm:h-11 tablet:h-11"
            onClick={onAll}
          >
            All {count}
          </button>
        )}
      </div>
      <div className="flex min-w-0 items-center gap-2 pl-1">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-medium text-t1" title={name}>
            {name}
          </h1>
          <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-xs text-t3 tabular-nums">
            {agent !== undefined && (
              <span
                className={
                  running ? "text-t1" : agent.status === "failed" ? "text-bad-ink" : undefined
                }
              >
                {STATE_WORDS[agent.status]}
              </span>
            )}
            {numbers.map((each) => (
              <span key={each}>· {each}</span>
            ))}
            {model !== null && controller !== null && (
              <span className="min-w-0 truncate" title={model}>
                · <ModelName controller={controller} resolved={model} />
              </span>
            )}
          </p>
        </div>
        {running && controller !== null && <Stop controller={controller} id={agent.id} />}
      </div>
    </header>
  );
}

function Stop({
  controller,
  id,
}: {
  readonly controller: ChatController;
  readonly id: string;
}): ReactNode {
  const [going, setGoing] = useState(false);
  const boxKey = boxOf(controller, id);
  return (
    <Button
      variant="outline"
      size="sm"
      className="shrink-0 max-sm:h-11 tablet:h-11"
      disabled={going}
      onClick={() => {
        setGoing(true);
        agentBoxes.change(boxKey, { problem: null });
        controller
          .cancelSubagent(id)
          .catch((failure: unknown) =>
            agentBoxes.change(boxKey, { problem: `Could not stop it: ${errorText(failure)}` }),
          )
          .finally(() => setGoing(false));
      }}
    >
      <CircleStop aria-hidden="true" />
      {going ? "Stopping…" : "Stop"}
    </Button>
  );
}

/** What it was told: its first line, and the whole of it once opened. */
function Brief({
  client,
  file,
  start,
  line,
}: {
  readonly client: AppClient;
  readonly file: string;
  /** Its log from its beginning, where that much of it is read; null else. */
  readonly start: readonly SessionEntry[] | null;
  /** What omp's report has of it: a part. */
  readonly line: string | undefined;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [read, setRead] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const inLog = useMemo(() => (start === null ? null : briefIn(start)), [start]);
  const whole = inLog ?? read;
  useEffect(() => {
    if (!open || whole !== null) return;
    let active = true;
    setProblem(null);
    readBrief(client, file).then(
      (entries) => {
        if (active) setRead(briefIn(entries) ?? "Its log does not say.");
      },
      (failure: unknown) => {
        if (active) setProblem(`It could not be read: ${errorText(failure)}`);
      },
    );
    return () => {
      active = false;
    };
  }, [open, whole, client, file]);
  const shown = (whole ?? line ?? "").trim();
  return (
    <div className="shrink-0 border-b border-l2 text-xs">
      <button
        type="button"
        aria-expanded={open}
        className="flex h-8 w-full min-w-0 items-center gap-1.5 px-3 text-left text-t2 outline-none hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-sm:h-11 tablet:h-11"
        onClick={() => setOpen(!open)}
      >
        <ChevronRight
          aria-hidden="true"
          className={open ? "size-3 shrink-0 rotate-90" : "size-3 shrink-0"}
        />
        <span className="shrink-0 font-medium">Its brief</span>
        {!open && <span className="min-w-0 truncate text-t3">{shown}</span>}
      </button>
      {open && (
        <p className="max-h-[40vh] overflow-y-auto px-4 pb-3 whitespace-pre-wrap text-t2 select-text">
          {problem ?? (whole === null && shown === "" ? "Reading it…" : shown)}
        </p>
      )}
    </div>
  );
}

/** The first message of a log: what the helper was told. */
function briefIn(entries: readonly SessionEntry[]): string | null {
  for (const entry of entries) {
    const text = userText(entry);
    if (text !== null && text !== "") return text;
  }
  return null;
}

/** The model of its last reply, for one whose numbers omp no longer has. */
function modelIn(entries: readonly SessionEntry[]): string | null {
  for (let at = entries.length - 1; at >= 0; at -= 1) {
    const entry = entries[at] as SessionEntry;
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    // pi-wire's type leaves the provider out.
    const { provider, model } = entry.message as typeof entry.message & { provider?: string };
    return provider === undefined ? model : `${provider}/${model}`;
  }
  return null;
}

const boxOf = (controller: ChatController, id: string): string => `${controller.threadId}:${id}`;

/** Its message box: for one that works, and one that has finished where a message can wake it. */
function Box({
  controller,
  agent,
  name,
  running,
}: {
  readonly controller: ChatController;
  readonly agent: KnownAgent;
  readonly name: string;
  readonly running: boolean;
}): ReactNode {
  const boxKey = boxOf(controller, agent.id);
  const { draft, going, problem } = useAgentBox(boxKey);
  const wakes = controller.wakesSubagents;
  const send = (): void => {
    void agentBoxes.send(boxKey, (message) =>
      running
        ? controller.steerSubagent(agent.id, message)
        : controller.wakeSubagent(agent.id, message),
    );
  };
  return (
    <div className="mx-auto w-full max-w-[720px] shrink-0 px-4 pb-3 text-xs max-sm:px-2">
      {problem !== null && (
        <p role="alert" className="pb-1 text-bad-ink">
          {problem}
        </p>
      )}
      {going.length > 0 && <Going key={going.length} />}
      {/* Words that did not go stay in reach when it has ended by then. */}
      {(running || wakes || draft !== "") && (
        <form
          className="flex items-end gap-1 rounded-lg border border-l2 bg-l0 p-1 focus-within:border-l3"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <textarea
            aria-label={`Message ${name}`}
            rows={1}
            value={draft}
            placeholder={running ? `Message ${name}…` : "It has finished. A message wakes it up."}
            className="field-sizing-content max-h-40 min-h-7 min-w-0 flex-1 resize-none bg-transparent px-2 py-1 text-[0.8125rem] text-t1 outline-none placeholder:text-t3 max-sm:min-h-11 max-sm:py-3 max-sm:text-base"
            onChange={(event) => agentBoxes.change(boxKey, { draft: event.target.value })}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.shiftKey || event.altKey) return;
              if (isImeEnter(event)) return;
              event.preventDefault();
              send();
            }}
          />
          <Button
            type="submit"
            size="icon-sm"
            className="shrink-0 max-sm:size-11 tablet:size-11"
            aria-label="Send"
            disabled={draft.trim() === "" || (!running && !wakes)}
          >
            <SendHorizontal />
          </Button>
        </form>
      )}
    </div>
  );
}

function Going(): ReactNode {
  return useLate() ? <p className="pb-1 text-t3">Sending…</p> : null;
}

/**
 * The run time to show: omp's last reported figure, counted on each second while the agent runs (`runTime.ts`). A
 * report that arrives is taken in as the component draws (React's way to adjust state when a prop changes).
 */
function useRunTime(reported: number | undefined, running: boolean): number | undefined {
  const [mark, setMark] = useState<RunTimeMark | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  if (reported === undefined) return undefined;
  if (mark === null || mark.reported !== reported) {
    const arrived = Date.now();
    const next = markRunTime(mark, reported, arrived, running);
    setMark(next);
    return runTimeAt(next, arrived, running);
  }
  return runTimeAt(mark, now, running);
}

/** omp's thinking levels, the suffix of a subagent's `provider/id:level`. */
const THINKING_SUFFIX = /:(off|minimal|low|medium|high|xhigh|max)$/;

/**
 * The model a subagent runs, by its readable name and thinking level ("GPT-6 Luna · high"). omp's `provider/id:level` cut
 * short could be misread ("gpt-6-l…" for "gpt-6.1").
 */
function ModelName({
  controller,
  resolved,
}: {
  readonly controller: ChatController;
  readonly resolved: string;
}): ReactNode {
  const level = THINKING_SUFFIX.exec(resolved)?.[1] ?? null;
  const path = level === null ? resolved : resolved.slice(0, -(level.length + 1));
  const slash = path.indexOf("/");
  const provider = slash > 0 ? path.slice(0, slash) : null;
  const id = slash > 0 ? path.slice(slash + 1) : path;
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    controller
      .models()
      .then((models) => {
        const found = models.find(
          (model) => model.id === id && (provider === null || model.provider === provider),
        );
        if (alive) setName(found?.name ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [controller, id, provider]);
  return `${name ?? id}${level === null ? "" : ` · ${level}`}`;
}
