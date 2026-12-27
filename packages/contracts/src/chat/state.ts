/** What a chat's program answers of the chat: its model, its goal and to-dos, what it has used, its side questions. */
import type { ImageContent } from "./messages";
import type { Said } from "./said";

/** How hard a model thinks, from little to much. The levels of `set_thinking_level`: what an app may ask for. */
export const EFFORTS = ["minimal", "low", "medium", "high", "xhigh", "max", "persistent"] as const;
export type Effort = (typeof EFFORTS)[number];
/** `inherit`: as the settings say. */
export const THINKING_LEVELS = ["inherit", "off", ...EFFORTS] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];
/** What a chat can be set to: a level, or `auto`, by which each prompt gets its own. */
export const CONFIGURED_THINKING_LEVELS = [...THINKING_LEVELS, "auto"] as const;
export type ConfiguredThinkingLevel = (typeof CONFIGURED_THINKING_LEVELS)[number];

/** The messages that wait are all given at once, or one a turn. */
export const QUEUE_MODES = ["all", "one-at-a-time"] as const;
export type QueueMode = (typeof QUEUE_MODES)[number];
/** A message sent while it works is given after the call that runs, or once the turn is over. */
export const INTERRUPT_MODES = ["immediate", "wait"] as const;
export type InterruptMode = (typeof INTERRUPT_MODES)[number];

/** The messages that wait: `steering` for the run under way, `followUp` for its end. */
export interface QueueSnapshot {
  steering: readonly string[];
  followUp: readonly string[];
  /** So many at the head of `steering` have been given already: they cannot be taken back. */
  liveSteered: number;
}

export interface ChatModel {
  id: string;
  name: string;
  provider: string;
}

/** How much of the model's window the chat fills. */
export interface ContextUsage {
  tokens: number;
  contextWindow: number;
  percent: number;
}

export interface SessionStats {
  /** Undefined for a chat that is not saved. */
  sessionFile: string | undefined;
  userMessages: number;
  assistantMessages: number;
  toolCalls: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  premiumRequests: number;
  /** Dollars. */
  cost: number;
  contextUsage?: ContextUsage;
}

export interface Goal {
  objective: string;
  status: Said<"active" | "paused" | "budget-limited" | "complete" | "dropped">;
  tokenBudget?: number;
  tokensUsed: number;
  timeUsedSeconds: number;
}

export const TODO_STATUSES = ["pending", "in_progress", "completed", "abandoned"] as const;
export type TodoStatus = (typeof TODO_STATUSES)[number];

export interface TodoItem {
  content: string;
  status: TodoStatus;
  details?: string;
  notes?: string[];
}

export interface TodoPhase {
  name: string;
  tasks: TodoItem[];
}

/** One question beside the chat and its answer (`btw`). */
export interface BtwHistoryTurn {
  question: string;
  images?: readonly ImageContent[];
  answer: string;
  status: Said<"running" | "complete" | "cancelled" | "error" | "interrupted">;
  /** Epoch ms. */
  createdAt: number;
  updatedAt: number;
  error?: string;
}

export interface BtwHistoryRecord extends BtwHistoryTurn {
  id: string;
  /** The entry the chat stood at as it was asked. */
  leafId: string | null;
  followUps?: readonly BtwHistoryTurn[];
}
