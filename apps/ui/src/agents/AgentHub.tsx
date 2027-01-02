import type {
  AgentSnapshot,
  SubagentLifecyclePayload,
  SubagentProgressPayload,
} from "@oh-my-pi/pi-wire";
import type { SubagentSnapshot } from "@omp-app/contracts/chat-host";
import { X } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { ChatController } from "../chat/controller";
import { transcriptOnly } from "../chat/store";
import { TranscriptList } from "../chat/TranscriptList";
import { AgentsPanel, type ListedAgent } from "../vendor/collab-web/components/agents/AgentsPanel";
import { fmtCost, fmtDuration, fmtTokens } from "../vendor/collab-web/lib/format";
import { WholeEntryContext, WholeStepContext } from "../vendor/collab-web/lib/whole";
import { useAgentLog } from "./agentLog";
import { agentRuns } from "./agentOrder";
import type { KnownAgent } from "./endedAgent";
import { Box, READ_ONLY, Stop } from "./HelperView";
import { modelOf, useModelName, useRunTime } from "./helperFacts";
import { helperName, STATE_WORDS } from "./helpers";
import { useLogAtRest, useLogsAhead } from "./keptLogs";
import { useAgentOpenTrace } from "./openTrace";

const NO_LIFECYCLE: ReadonlyMap<string, SubagentLifecyclePayload> = new Map();
/** So many of the list's first are read ahead: those that run, or the ones that ended last. */
const READ_AHEAD = 3;

/** omp's roster statuses as collab-web's agents panel draws them. */
const PANEL_STATUS = {
  pending: "running",
  running: "running",
  completed: "idle",
  failed: "aborted",
  aborted: "aborted",
} as const satisfies Record<SubagentSnapshot["status"], AgentSnapshot["status"]>;

const rows = new WeakMap<KnownAgent, ListedAgent>();

/** The agent's row; the same one for as long as nothing of it changed, so that a report of one draws no other. */
function rowOf(agent: KnownAgent, known: readonly KnownAgent[]): ListedAgent {
  const displayName = helperName(agent.id, known);
  const kept = rows.get(agent);
  if (kept?.displayName === displayName) return kept;
  const row: ListedAgent = {
    id: agent.id,
    displayName,
    kind: "sub",
    status: PANEL_STATUS[agent.status],
    said: STATE_WORDS[agent.status],
    hasSessionFile: agent.sessionFile !== undefined,
    createdAt: agent.lastUpdate,
    lastActivity: agent.lastUpdate,
  };
  rows.set(agent, row);
  return row;
}

/** The progress the panel reads, in pi-wire's shape (omp's own adds the agent's source, which the panel does not show). */
function progressOf(agent: KnownAgent): SubagentProgressPayload | null {
  if (agent.progress === undefined) return null;
  return {
    index: agent.index,
    agent: agent.agent,
    task: agent.task ?? "",
    progress: agent.progress,
    ...(agent.sessionFile === undefined ? {} : { sessionFile: agent.sessionFile }),
    ...(agent.parentToolCallId === undefined ? {} : { parentToolCallId: agent.parentToolCallId }),
  };
}

/**
 * All of a chat's subagents in a column on the right of its pane (collab-web's agents panel), those that run on top, and
 * under them the one chosen with its live transcript, its numbers, Stop and a box to write to it, after collab-web's agent
 * drawer. The button above the message box opens it, as do Alt+A, a task's card and the Subagents and Jobs panels; one
 * pressed in the chat list opens in the chat's place instead (`HelperView.tsx`).
 */
export function AgentHub({
  controller,
  agents,
  unread,
  selected,
  onSelect,
  onClose,
}: {
  readonly controller: ChatController;
  readonly agents: readonly KnownAgent[];
  /** How many more there are, which come once the list is open; null until read. */
  readonly unread: number | null;
  readonly selected: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly onClose: () => void;
}): ReactNode {
  const { client } = controller;
  // The chat came with its newest only; again after a read that failed.
  useEffect(() => {
    if (unread !== null && unread > 0) controller.readAllAgents();
  }, [controller, unread]);
  const listed = useMemo(() => agents.map((agent) => rowOf(agent, agents)), [agents]);
  const progress = useMemo(
    () =>
      new Map(
        agents.flatMap((agent) => {
          const payload = progressOf(agent);
          return payload === null ? [] : [[agent.id, payload] as const];
        }),
      ),
    [agents],
  );
  const files = useRef<ReadonlyMap<string, string | undefined>>(new Map());
  files.current = useMemo(
    () => new Map(agents.map(({ id, sessionFile }) => [id, sessionFile])),
    [agents],
  );
  const rest = useLogAtRest(client);
  const onPoint = useMemo(
    () => (id: string | null) => rest(id === null ? null : (files.current.get(id) ?? null)),
    [rest],
  );
  useLogsAhead(client, agents.slice(0, READ_AHEAD));
  const chosen = agents.find((agent) => agent.id === selected) ?? null;
  // It takes the focus as it opens, so Esc closes it rather than stopping omp from the message box.
  const aside = useRef<HTMLElement | null>(null);
  const hub = controller.agentHub;
  useEffect(() => {
    const focus = (): void => aside.current?.focus();
    hub.focus = focus;
    focus();
    return () => {
      hub.focus = undefined;
    };
  }, [hub]);
  return (
    <aside
      ref={aside}
      tabIndex={-1}
      className="ag-drawer font-sans text-sm text-t1 outline-none"
      aria-label="Agent Hub"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.stopPropagation();
        onClose();
      }}
    >
      <header className="ag-drawer-head">
        <div className="ag-drawer-title">
          <span className="ag-drawer-name">Agent Hub</span>
        </div>
        <div className="ag-drawer-actions">
          <button
            type="button"
            className="ag-iconbtn"
            aria-label="Close the Agent Hub"
            onClick={onClose}
          >
            <X size={15} aria-hidden />
          </button>
        </div>
      </header>
      <div
        className={
          chosen === null
            ? "min-h-0 flex-1 overflow-y-auto"
            : "max-h-[40%] shrink-0 overflow-y-auto"
        }
      >
        <AgentsPanel
          agents={listed}
          total={agents.length + (unread ?? 0)}
          progress={progress}
          lifecycle={NO_LIFECYCLE}
          selectedId={selected}
          onSelect={onSelect}
          onPoint={onPoint}
        />
      </div>
      {chosen !== null && (
        <Chosen
          key={chosen.id}
          controller={controller}
          agent={chosen}
          name={helperName(chosen.id, agents)}
        />
      )}
    </aside>
  );
}

/** One subagent: its numbers, its transcript as it grows, Stop while it runs, and a message to it. */
function Chosen({
  controller,
  agent,
  name,
}: {
  readonly controller: ChatController;
  readonly agent: KnownAgent;
  readonly name: string;
}): ReactNode {
  const running = agentRuns(agent);
  const log = useAgentLog(controller.client, agent.sessionFile, running);
  useAgentOpenTrace(controller.client, log.loaded ? log.entries.length : null, running);
  const { entries, error } = log;
  const runTime = useRunTime(agent.progress?.durationMs, running);
  const snapshot = useMemo(
    () => transcriptOnly(entries, running, { hasOlder: log.hasOlder, olderLoad: log.olderLoad }),
    [entries, running, log.hasOlder, log.olderLoad],
  );
  const section = useRef<HTMLElement | null>(null);
  // Stop goes away with the run; the focus it had stays in the Hub, so Esc and Alt+A still work.
  useLayoutEffect(() => {
    if (!running && document.activeElement === document.body)
      section.current?.closest<HTMLElement>("aside")?.focus();
  }, [running]);
  const model = modelOf(agent, entries);
  const p = agent.progress;
  const contextPercent =
    p?.contextTokens !== undefined && p.contextWindow
      ? Math.min(100, (p.contextTokens / p.contextWindow) * 100)
      : null;
  return (
    <section
      ref={section}
      className="flex min-h-0 flex-1 flex-col border-t border-[var(--border)]"
      aria-label={name}
    >
      <div className="ag-drawer-head">
        <div className="ag-drawer-title">
          <span className="ag-drawer-name">{name}</span>
          <span className={`ag-chip ag-chip--${PANEL_STATUS[agent.status]}`}>
            {STATE_WORDS[agent.status]}
          </span>
          {model !== null && <ModelChip controller={controller} resolved={model} />}
        </div>
        {running && (
          <div className="ag-drawer-actions">
            <Stop controller={controller} id={agent.id} />
          </div>
        )}
      </div>
      {p !== undefined && (
        <div className="ag-stats">
          <span className="ag-stat">
            <span className="ag-stat-label">tok</span>
            <span className="ag-stat-value">{fmtTokens(p.tokens)}</span>
          </span>
          {contextPercent !== null && (
            <span className="ag-stat" title={`context ${fmtTokens(p.contextTokens ?? 0)}`}>
              <span className="ag-stat-label">ctx</span>
              <span className="ag-gauge">
                <span
                  className={
                    contextPercent > 80 ? "ag-gauge-fill ag-gauge-fill--warn" : "ag-gauge-fill"
                  }
                  style={{ width: `${contextPercent}%` }}
                />
              </span>
            </span>
          )}
          <span className="ag-stat">
            <span className="ag-stat-label">cost</span>
            <span className="ag-stat-value">{fmtCost(p.cost)}</span>
          </span>
          <span className="ag-stat">
            <span className="ag-stat-label">tools</span>
            <span className="ag-stat-value">{p.toolCount}</span>
          </span>
          <span className="ag-stat">
            <span className="ag-stat-value">{fmtDuration(runTime ?? p.durationMs)}</span>
          </span>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        {agent.sessionFile === undefined ? (
          <div className="ag-empty">No transcript yet</div>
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
          <div className="ag-fetch-error" role="alert">
            Its transcript could not be read: {error}
          </div>
        )}
      </div>
      <Box controller={controller} agent={agent} name={name} running={running} log={entries} />
    </section>
  );
}

/** The model a subagent runs, by its readable name and thinking level; omp's whole `provider/id:level` is its tooltip. */
function ModelChip({
  controller,
  resolved,
}: {
  readonly controller: ChatController;
  readonly resolved: string;
}): ReactNode {
  return (
    <span className="ag-chip ag-chip--model" title={resolved}>
      {useModelName(controller, resolved)}
    </span>
  );
}
