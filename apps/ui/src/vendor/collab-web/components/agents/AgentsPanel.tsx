import type {
	AgentProgress,
	AgentSnapshot,
	SubagentLifecyclePayload,
	SubagentProgressPayload,
} from "@oh-my-pi/pi-wire";
import type { ReactNode } from "react";
import { memo, useEffect, useMemo, useState } from "react";
import { fmtCost, fmtDuration, fmtTokens, relTime } from "../../lib/format";
import "./agents.css";

/** Re-render tick so running-tool durations and relative times stay live. */
function useNow(intervalMs: number): number {
	const [now, setNow] = useState(() => Date.now());
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), intervalMs);
		return () => clearInterval(timer);
	}, [intervalMs]);
	return now;
}

/**
 * Best-effort start timestamp for the in-flight tool. The host serializes the
 * full AgentProgress (which carries `currentToolStartMs`); the wire mirror
 * omits it, so read it tolerantly and fall back to the last tool's end time.
 */
function toolStartMs(p: AgentProgress): number | null {
	const start = (p as { currentToolStartMs?: unknown }).currentToolStartMs;
	if (typeof start === "number") return start;
	const lastEnd = p.recentTools[0]?.endMs;
	return typeof lastEnd === "number" ? lastEnd : null;
}

/** An agent of the list; `said`: the word for its state once it has ended, in place of collab-web's ("idle"). */
export type ListedAgent = AgentSnapshot & { readonly said?: string };

function activityLine(
	agent: ListedAgent,
	p: AgentProgress | undefined,
	lc: SubagentLifecyclePayload | undefined,
	now: number,
): string {
	if (p?.currentTool) {
		const start = toolStartMs(p);
		if (start !== null) return `${p.currentTool} · ${fmtDuration(Math.max(0, now - start))}`;
		return p.currentTool;
	}
	if (p?.lastIntent) return p.lastIntent;
	if (lc) return lc.status;
	return agent.said ?? agent.status;
}

const AgentRow = memo(function AgentRow(props: {
	agent: ListedAgent;
	payload: SubagentProgressPayload | undefined;
	lifecycle: SubagentLifecyclePayload | undefined;
	selected: boolean;
	now: number;
	onSelect(id: string | null): void;
	onPoint?(id: string | null): void;
}): ReactNode {
	const { agent, payload, lifecycle, selected, now, onSelect, onPoint } = props;
	const p = payload?.progress;
	return (
		<button
			type="button"
			className={selected ? "ag-row ag-row--selected" : "ag-row"}
			onClick={() => onSelect(selected ? null : agent.id)}
			onPointerEnter={() => onPoint?.(agent.id)}
			onPointerLeave={() => onPoint?.(null)}
		>
			<span className="ag-row-head">
				<span className={`ag-dot ag-dot--${agent.status}`} />
				<span className="ag-row-name">{agent.displayName}</span>
				{agent.kind === "main" && <span className="ag-chip">{agent.kind}</span>}
			</span>
			<span className="ag-row-activity">{activityLine(agent, p, lifecycle, now)}</span>
			<span className="ag-row-meta">
				{p ? <span>{fmtTokens(p.tokens)} tok</span> : null}
				{p ? <span>{fmtCost(p.cost)}</span> : null}
				<span className="ag-row-meta-when">{relTime(agent.lastActivity)}</span>
			</span>
		</button>
	);
});

/** Memoized: the client replaces `progress`/`lifecycle` only when they change. */
export const AgentsPanel = memo(function AgentsPanel(props: {
	agents: readonly ListedAgent[];
	/** How many there are, where only some have been read yet. */
	total?: number;
	progress: ReadonlyMap<string, SubagentProgressPayload>;
	lifecycle: ReadonlyMap<string, SubagentLifecyclePayload>;
	selectedId: string | null;
	onSelect(id: string | null): void;
	/** The pointer came onto an agent's row, or left it (null). */
	onPoint?(id: string | null): void;
}): ReactNode {
	const { agents, progress, lifecycle, selectedId, onSelect, onPoint } = props;
	const now = useNow(1000);
	// One that has ended says how long ago in minutes: hundreds of rows were drawn again each second for it.
	const minute = now - (now % 60_000);

	const sorted = useMemo(() => {
		const mains: ListedAgent[] = [];
		const subs: ListedAgent[] = [];
		for (const agent of agents) (agent.kind === "main" ? mains : subs).push(agent);
		subs.sort((a, b) => {
			const ar = a.status === "running" ? 0 : 1;
			const br = b.status === "running" ? 0 : 1;
			if (ar !== br) return ar - br;
			return b.lastActivity - a.lastActivity;
		});
		return { mains, subs };
	}, [agents]);
	const total = props.total ?? sorted.subs.length;

	return (
		<div className="ag-panel">
			{sorted.mains.length > 0 && <div className="ag-heading">Session</div>}
			{sorted.mains.map(agent => (
				<AgentRow
					key={agent.id}
					agent={agent}
					payload={progress.get(agent.id)}
					lifecycle={lifecycle.get(agent.id)}
					selected={selectedId === agent.id}
					now={now}
					onSelect={onSelect}
				/>
			))}
			<div className="ag-heading">
				Subagents
				{total > 0 && <span className="ag-heading-count">{total}</span>}
			</div>
			{sorted.subs.map(agent => (
				<AgentRow
					key={agent.id}
					agent={agent}
					payload={progress.get(agent.id)}
					lifecycle={lifecycle.get(agent.id)}
					selected={selectedId === agent.id}
					now={agent.status === "running" ? now : minute}
					onSelect={onSelect}
					onPoint={onPoint}
				/>
			))}
			{total === 0 ? <div className="ag-empty">No subagents yet</div> : null}
		</div>
	);
});
