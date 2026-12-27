/** The agents a chat's agent has at work: what is told of each as it starts, works and ends. */
import type { Said } from "./said";

/** Where a kind of agent comes from. */
export type AgentSource = Said<"bundled" | "user" | "project">;

export interface AgentProgress {
  id: string;
  agentSource: AgentSource;
  status: Said<"pending" | "running" | "completed" | "failed" | "aborted">;
  description?: string;
  /** What its last call was for, and what the one that runs is. */
  lastIntent?: string;
  currentTool?: string;
  currentToolIntent?: string;
  /** The calls that ended, the newest first. */
  recentTools: { endMs: number }[];
  toolCount: number;
  /** All it has used, without what was read from the cache. */
  tokens: number;
  /** How much of its model's window it fills. */
  contextTokens?: number;
  contextWindow?: number;
  /** Dollars. */
  cost: number;
  durationMs: number;
  /** `provider/model`, with `:level` where one was set. */
  resolvedModel?: string;
}

export interface SubagentProgressPayload {
  index: number;
  agent: string;
  agentSource: AgentSource;
  task: string;
  assignment?: string;
  parentToolCallId?: string;
  sessionFile?: string;
  progress: AgentProgress;
}

export interface SubagentLifecyclePayload {
  id: string;
  index: number;
  agent: string;
  agentSource: AgentSource;
  description?: string;
  status: Said<"started" | "completed" | "failed" | "aborted">;
  parentToolCallId?: string;
  sessionFile?: string;
}
