import type { SessionEntry } from "@oh-my-pi/pi-wire";
import type { AppClient } from "@omp-app/client";
import { asSentence, type SessionFilePath } from "@omp-app/contracts";
import { ChevronLeft, ChevronRight, CircleStop, SendHorizontal } from "lucide-react";
import {
  Fragment,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import type { ChatController } from "../chat/controller";
import { transcriptOnly } from "../chat/store";
import { type RowActions, TranscriptList } from "../chat/TranscriptList";
import { isImeEnter } from "../keys/ime";
import { KEYS, keycap } from "../keys/table";
import { useLate } from "../late";
import { ChatName } from "../place/ShownChat";
import { matchesHotkey } from "../tour/keys";
import { Markdown } from "../vendor/collab-web/components/transcript/Markdown";
import { WholeEntryContext, WholeStepContext } from "../vendor/collab-web/lib/whole";
import { unread } from "./agentBox";
import { useAgentLog } from "./agentLog";
import { agentRuns } from "./agentOrder";
import type { KnownAgent } from "./endedAgent";
import { modelOf, useBrief, useHelperNumbers, useModelName, withoutBrief } from "./helperFacts";
import { helperName, STATE_WORDS, wakeWords } from "./helpers";
import { useAgentOpenTrace } from "./openTrace";
import { agentBoxes, useAgentBox } from "./useAgentBox";

/** A helper's log only shows: nothing in it can be retried, edited or stopped from here. */
const READ_ONLY: RowActions = {
  continuesAt: null,
  onDontContinue: async () => undefined,
  onStopShell: async () => undefined,
  onDismissNotice: () => undefined,
  onShareOpened: () => undefined,
  onEdit: () => undefined,
  canEdit: false,
};

/** Between two facts: it stays with the one before it. */
const DOT = "\u00a0· ";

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
    () =>
      transcriptOnly(log.hasOlder ? entries : withoutBrief(entries), running, {
        hasOlder: log.hasOlder,
        olderLoad: log.olderLoad,
      }),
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
        ) : log.loaded && !running && !snapshot.entries.some(({ type }) => type === "message") ? (
          <Empty gone={false} started over />
        ) : (
          <WholeStepContext value={log.wholeStep}>
            <WholeEntryContext value={log.wholeEntry}>
              <TranscriptList
                snapshot={snapshot}
                onNearTop={log.loadOlder}
                actions={READ_ONLY}
                welcome={null}
                label={`${name}'s transcript`}
                edge
                beginning="Beginning of the transcript"
              />
            </WholeEntryContext>
          </WholeStepContext>
        )}
        {error !== null && (
          <p role="alert" className="px-4 py-2 text-xs text-bad-ink">
            Could not load the transcript. {asSentence(error)}
          </p>
        )}
      </div>
      {controller !== null && agent !== undefined && (
        <Box controller={controller} agent={agent} name={name} running={running} log={entries} />
      )}
    </section>
  );
}

function Empty({
  gone,
  started,
  over = false,
}: {
  readonly gone: boolean;
  readonly started: boolean;
  /** It works no more: nothing else will come. */
  readonly over?: boolean;
}): ReactNode {
  const late = useLate();
  return (
    <p className="grid flex-1 place-items-center px-6 text-center text-[0.8125rem] text-t3">
      {gone
        ? "This subagent is no longer available."
        : over
          ? "No output."
          : started
            ? "No output yet."
            : late
              ? "Loading the transcript…"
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
  const numbers = useHelperNumbers(agent);
  const model = modelOf(agent, entries);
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
            {controller === null ? "Chat" : <ChatName controller={controller} />}
          </span>
        </button>
        <span className="flex-1" />
        {onAll !== undefined && count > 1 && (
          <button
            type="button"
            aria-label={`All ${count} subagents of this chat`}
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
          {/* On a narrow screen the line breaks after a dot, never before one or within a number. */}
          <p className="text-xs text-t3 tabular-nums">
            {agent !== undefined && (
              <span
                className={
                  running ? "text-t1" : agent.status === "failed" ? "text-bad-ink" : undefined
                }
              >
                {STATE_WORDS[agent.status]}
              </span>
            )}
            {numbers.map((each, index) => (
              <Fragment key={each}>
                {(index > 0 || agent !== undefined) && DOT}
                <span className="whitespace-nowrap">{each}</span>
              </Fragment>
            ))}
            {model !== null && controller !== null && (
              <>
                {agent !== undefined && DOT}
                <span title={model}>
                  <ModelName controller={controller} resolved={model} />
                </span>
              </>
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
            agentBoxes.change(boxKey, {
              problem: `Could not stop the subagent. ${asSentence(errorText(failure))}`,
            }),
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
  const { open, toggle, words } = useBrief(client, file, start, line);
  return (
    <div className="shrink-0 border-b border-l2 text-xs">
      <button
        type="button"
        aria-expanded={open}
        className="flex h-8 w-full min-w-0 items-center gap-1.5 px-3 text-left text-t2 outline-none hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-sm:h-11 tablet:h-11"
        onClick={toggle}
      >
        <ChevronRight
          aria-hidden="true"
          className={open ? "size-3 shrink-0 rotate-90" : "size-3 shrink-0"}
        />
        <span className="shrink-0 font-medium">Instructions</span>
        {!open && <span className="min-w-0 truncate text-t3">{words}</span>}
      </button>
      {open && (
        <div className="max-h-[40vh] overflow-y-auto px-4 pb-3 text-t2 select-text">
          <Markdown text={words} />
        </div>
      )}
    </div>
  );
}

const boxOf = (controller: ChatController, id: string): string => `${controller.threadId}:${id}`;

/** Its message box: for one that works, and one that has finished where a message can wake it. */
function Box({
  controller,
  agent,
  name,
  running,
  log,
}: {
  readonly controller: ChatController;
  readonly agent: KnownAgent;
  readonly name: string;
  readonly running: boolean;
  readonly log: readonly SessionEntry[];
}): ReactNode {
  const boxKey = boxOf(controller, agent.id);
  const { draft, going, problem, taken } = useAgentBox(boxKey);
  const waits = running ? unread(taken, log) : [];
  const wakes = controller.wakesSubagents;
  const send = (): void => {
    void agentBoxes.send(
      boxKey,
      (message) =>
        running
          ? controller.steerSubagent(agent.id, message)
          : controller.wakeSubagent(agent.id, message),
      running ? log : undefined,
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
      {waits.length > 0 && (
        <p className="line-clamp-3 whitespace-pre-line pb-1 text-t3">
          Queued for the next step: {waits.join("\n")}
        </p>
      )}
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
            placeholder={running ? `Message ${name}…` : wakeWords(agent.status)}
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

function ModelName({
  controller,
  resolved,
}: {
  readonly controller: ChatController;
  readonly resolved: string;
}): ReactNode {
  return useModelName(controller, resolved);
}
