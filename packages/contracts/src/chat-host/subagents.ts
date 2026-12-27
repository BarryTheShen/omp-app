/**
 * Subagents (SDK plan H5.2f): the session's running subagents, their transcripts, and the app's hard kill of and chat
 * with one, as omp's RPC subagent registry (18.12.6 `modes/rpc/rpc-subagents.ts`, `rpc-mode.ts:783-862`).
 */
import type { AgentMessage } from "@oh-my-pi/pi-agent-core";
import type { FileEntry } from "@oh-my-pi/pi-coding-agent/session/session-entries";
import type { AgentProgress } from "@oh-my-pi/pi-coding-agent/task/task-details";
import type {
  SubagentEventPayload,
  SubagentLifecyclePayload,
  SubagentProgressPayload,
} from "@oh-my-pi/pi-coding-agent/task/types";
import { z } from "zod";

/** `off`: no events; `progress`: lifecycle and progress events; `events`: also each subagent's own session events. */
export const SubagentSubscriptionLevel = z.enum(["off", "progress", "events"]);
export type SubagentSubscriptionLevel = z.infer<typeof SubagentSubscriptionLevel>;

export const SubagentSubscriptionParams = z.object({ level: SubagentSubscriptionLevel });
export type SubagentSubscriptionParams = z.infer<typeof SubagentSubscriptionParams>;

/**
 * A transcript from a byte offset (`fromByte`, 0 by default): by the subagent's id, or by a transcript file this
 * session's subagents wrote.
 */
export const SubagentMessagesParams = z
  .object({
    subagentId: z.string().min(1).optional(),
    sessionFile: z.string().min(1).optional(),
    fromByte: z.number().optional(),
  })
  .refine((params) => params.subagentId !== undefined || params.sessionFile !== undefined, {
    message: "get_subagent_messages requires subagentId or sessionFile",
  });
export type SubagentMessagesParams = z.infer<typeof SubagentMessagesParams>;

export const SubagentIdParams = z.object({ subagentId: z.string().min(1) });
export type SubagentIdParams = z.infer<typeof SubagentIdParams>;

export const SteerSubagentParams = z.object({
  subagentId: z.string().min(1),
  message: z
    .string()
    .refine((message) => message.trim().length > 0, "A message to a subagent needs words."),
});
export type SteerSubagentParams = z.infer<typeof SteerSubagentParams>;

/**
 * The providers this chat's usage pause holds now (#108), each with the sentence the main agent reads when a subagent
 * on it is refused. The whole set: an empty list lets every subagent start.
 */
export const SetProviderHoldsParams = z.object({
  holds: z.array(z.object({ providerId: z.string().min(1), reason: z.string().min(1) })),
});
export type SetProviderHoldsParams = z.infer<typeof SetProviderHoldsParams>;

/** One running subagent, as omp's roster keeps it (`RpcSubagentSnapshot`). */
export interface SubagentSnapshot {
  readonly id: string;
  readonly index: number;
  readonly agent: string;
  readonly agentSource: AgentProgress["agentSource"];
  readonly description?: string;
  readonly status: AgentProgress["status"];
  readonly task?: string;
  readonly assignment?: string;
  readonly sessionFile?: string;
  /** When omp last reported on it, in milliseconds. */
  readonly lastUpdate: number;
  readonly progress?: AgentProgress;
  readonly parentToolCallId?: string;
}

/**
 * Whole lines of a transcript from `fromByte`; `nextByte` is where the next read starts. `reset` when the file was
 * shorter than `fromByte` (it was replaced), so the reading started over.
 */
export interface SubagentTranscript {
  readonly sessionFile: string;
  readonly fromByte: number;
  readonly nextByte: number;
  readonly reset: boolean;
  readonly entries: readonly FileEntry[];
  readonly messages: readonly AgentMessage[];
}

export interface SubagentLifecycleEvent {
  readonly type: "subagent_lifecycle";
  readonly payload: SubagentLifecyclePayload;
}

export interface SubagentProgressEvent {
  readonly type: "subagent_progress";
  readonly payload: SubagentProgressPayload;
}

/** A subagent's own session event, at the `events` level. */
export interface SubagentSessionEvent {
  readonly type: "subagent_event";
  readonly payload: SubagentEventPayload;
}

/**
 * What a subagent's reply cost, sent at every subscription level (the server counts it toward its chat's part of the
 * provider's usage window): the provider, the price omp gives it in dollars, and its tokens.
 */
export interface SubagentSpendEvent {
  readonly type: "subagent_spend";
  readonly provider: string;
  readonly cost: number;
  readonly tokens: number;
}

/** The most subagents one `helpers` event names, and the longest description: a host cuts to them before it sends. */
export const HELPERS_MAX = 5_000;
export const HELPER_NAME_MAX = 500;

/**
 * Which of the chat's subagents work, sent at each start and end whatever the subscription level: the server counts them
 * for the chat list (`ChatHelpers`) and takes the event out of the chat's stream, so no app gets it.
 */
export const HelpersEvent = z.object({
  type: z.literal("helpers"),
  /** All that work now, by their ids. */
  working: z.array(z.string().min(1).max(500)).max(HELPERS_MAX),
  /** Those that have ended since the last event; to a server that has just attached, all of the last day. */
  ended: z
    .array(
      z.object({
        id: z.string().min(1).max(500),
        /** Epoch ms. */
        at: z.number(),
        /** What it came to, which its transcript says later or not at all. */
        status: z.enum(["completed", "failed", "aborted"]).optional(),
        /** Its description, which its transcript does not keep. */
        name: z.string().max(HELPER_NAME_MAX).optional(),
      }),
    )
    .max(HELPERS_MAX),
});
export type HelpersEvent = z.infer<typeof HelpersEvent>;

export type SubagentEvent =
  | SubagentLifecycleEvent
  | SubagentProgressEvent
  | SubagentSessionEvent
  | SubagentSpendEvent
  | HelpersEvent;
