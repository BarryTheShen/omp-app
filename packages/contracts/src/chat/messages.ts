/**
 * The messages of a chat, by `role`, and the parts they are made of: how a chat's program sends them, how they stand in
 * the chat's file, and how the apps draw them.
 */
import type { Said } from "./said";

export interface TextContent {
  type: "text";
  text: string;
}

export interface ImageContent {
  type: "image";
  /** The picture, base64. */
  data: string;
  /** For example `image/png`. */
  mimeType: string;
}

export interface ThinkingContent {
  type: "thinking";
  thinking: string;
}

/** Thinking whose text its provider keeps to itself. */
export interface RedactedThinkingContent {
  type: "redactedThinking";
}

export interface ToolCallContent {
  type: "toolCall";
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  /** What the call is for, in the model's words. */
  intent?: string;
}

export type UserContent = TextContent | ImageContent;
export type AssistantContent =
  | TextContent
  | ThinkingContent
  | RedactedThinkingContent
  | ToolCallContent
  | ImageContent;

/** What a reply used, in tokens, and what it cost, in dollars. */
export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  cost: { total: number };
}

/** Who wrote a message: the person, or the agent (a program in the chat). */
type Attribution = Said<"user" | "agent">;

export interface UserMessage {
  role: "user";
  content: string | UserContent[];
  attribution?: Attribution;
  /** Epoch ms, as in every message. */
  timestamp: number;
}

export interface DeveloperMessage {
  role: "developer";
  content: string | UserContent[];
  attribution?: Attribution;
  timestamp: number;
}

export interface AssistantMessage {
  role: "assistant";
  content: AssistantContent[];
  /** This, the model and what it used are not in an entry read as its row shows it (`light-entries.ts`). */
  provider?: string;
  model?: string;
  usage?: Usage;
  /** The provider's own id of the reply. */
  responseId?: string;
  stopReason: Said<"stop" | "length" | "toolUse" | "error" | "aborted">;
  /** Why it stopped, for `error` and `aborted`. */
  errorMessage?: string;
  errorId?: number;
  /** When it began. It stays so while the reply is written and once it is over: a page knows the reply by it. */
  timestamp: number;
}

export interface ToolResultMessage {
  role: "toolResult";
  toolCallId: string;
  toolName: string;
  content: UserContent[];
  /** What the tool says of its run for the card that draws it; each tool has its own. */
  details?: unknown;
  /** Absent for false in an entry read as its row shows it. */
  isError?: boolean;
  timestamp: number;
}

/** A message a program put into the chat, by its own name (`customType`); a reader sees it where `display` is true. */
export interface CustomMessage {
  role: "custom";
  customType: string;
  content: string | UserContent[];
  display: boolean;
  details?: unknown;
  attribution?: Attribution;
  timestamp: number;
}

/** The older form of `CustomMessage`. */
export interface HookMessage {
  role: "hookMessage";
  customType: string;
  content: string | UserContent[];
  display: boolean;
  details?: unknown;
  timestamp: number;
}

/** A command the person ran in the chat (`!`, and `!!`, which the model is not told of). */
export interface BashExecutionMessage {
  role: "bashExecution";
  command: string;
  output: string;
  exitCode?: number | undefined;
  cancelled: boolean;
  truncated: boolean;
  excludeFromContext?: boolean;
  timestamp: number;
}

/** Python the person ran in the chat (`$`, and `$$`). */
export interface PythonExecutionMessage {
  role: "pythonExecution";
  code: string;
  output: string;
  exitCode?: number | undefined;
  cancelled: boolean;
  truncated: boolean;
  excludeFromContext?: boolean;
  timestamp: number;
}

/** The files a prompt names, which the chat's program read for the model. */
export interface FileMentionMessage {
  role: "fileMention";
  timestamp: number;
}

/** Every message the app knows. */
export type ChatMessage =
  | UserMessage
  | DeveloperMessage
  | AssistantMessage
  | ToolResultMessage
  | CustomMessage
  | HookMessage
  | BashExecutionMessage
  | PythonExecutionMessage
  | FileMentionMessage;
