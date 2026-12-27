/**
 * What a chat's program tells as it works: the events the app acts on. A program sends others too; every app passes over
 * a `type` it does not know.
 */
import type {
  AssistantMessage,
  ChatMessage,
  ImageContent,
  ToolCallContent,
  ToolResultMessage,
} from "./messages";
import type { Said } from "./said";
import type { Goal, QueueSnapshot, ThinkingLevel } from "./state";

/** A reply as it is written, piece by piece. `contentIndex` is the part of the message; `partial`, all of it so far. */
export type AssistantMessageEvent =
  | { type: "start"; partial: AssistantMessage }
  | { type: "text_start"; contentIndex: number; partial: AssistantMessage }
  | { type: "text_delta"; contentIndex: number; delta: string; partial: AssistantMessage }
  | { type: "text_end"; contentIndex: number; content: string; partial: AssistantMessage }
  | { type: "thinking_start"; contentIndex: number; partial: AssistantMessage }
  | { type: "thinking_delta"; contentIndex: number; delta: string; partial: AssistantMessage }
  | { type: "thinking_end"; contentIndex: number; content: string; partial: AssistantMessage }
  | { type: "image_end"; contentIndex: number; content: ImageContent; partial: AssistantMessage }
  | { type: "toolcall_start"; contentIndex: number; partial: AssistantMessage }
  | { type: "toolcall_delta"; contentIndex: number; delta: string; partial: AssistantMessage }
  | {
      type: "toolcall_end";
      contentIndex: number;
      toolCall: ToolCallContent;
      partial: AssistantMessage;
    }
  | { type: "done"; message: AssistantMessage }
  | { type: "error"; error: AssistantMessage };

export type SessionEvent =
  /** A run begins; `resumedToolCallIds`: the calls of before that it goes on with. */
  | { type: "agent_start"; resumedToolCallIds?: string[] }
  /**
   * The model has stopped. `isTerminal`: the run is over. If it is not, the program goes on by itself (another try, a
   * reminder), or, where the model had finished its turn (`yielded`), what comes from outside sends it on: a message that
   * waits, or only work in the background (`awaitingAsyncWork`).
   */
  | {
      type: "agent_end";
      messages: ChatMessage[];
      isTerminal: boolean;
      yielded: boolean;
      awaitingAsyncWork?: true;
    }
  | { type: "turn_start" }
  | { type: "turn_end"; message: ChatMessage; toolResults: ToolResultMessage[] }
  | { type: "message_start"; message: ChatMessage }
  | { type: "message_update"; message: ChatMessage; assistantMessageEvent: AssistantMessageEvent }
  | { type: "message_end"; message: ChatMessage }
  | {
      type: "tool_execution_start";
      toolCallId: string;
      toolName: string;
      args: unknown;
      intent?: string;
    }
  | {
      type: "tool_execution_update";
      toolCallId: string;
      toolName: string;
      args: unknown;
      /** The result so far. */
      partialResult: unknown;
    }
  | {
      type: "tool_execution_end";
      toolCallId: string;
      toolName: string;
      result: unknown;
      isError?: boolean;
    }
  | { type: "auto_compaction_start"; reason: Said<"threshold" | "overflow" | "idle"> }
  /** `result`: the summary, where there is one; `aborted`: it was stopped. */
  | { type: "auto_compaction_end"; result?: unknown; aborted?: boolean }
  /** The provider failed, and the same request goes out again. */
  | { type: "auto_retry_start"; attempt: number; maxAttempts: number; delayMs: number }
  | { type: "auto_retry_end"; success: boolean }
  | { type: "model_changed" }
  | {
      type: "thinking_level_changed";
      thinkingLevel: ThinkingLevel | undefined;
      configured?: string;
    }
  | { type: "todo_auto_clear" }
  /** `state`: whether the chat goes on for its goal by itself. */
  | { type: "goal_updated"; goal: Goal | null; state?: { enabled: boolean } }
  | ({ type: "queue_update" } & QueueSnapshot)
  | {
      type: "notice";
      level: Said<"info" | "warning" | "error">;
      message: string;
      source?: string;
    };
