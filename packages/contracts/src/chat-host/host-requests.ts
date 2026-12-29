/**
 * The requests a host sends the server (SDK plan H5.2d, H5.2e): its dialogs, and the calls of the app's tools and URI
 * schemes. The server answers each with one response; the host checks each answer before omp sees it.
 */
import { z } from "zod";
import type { AgentNotesRequest } from "./agent-notes";
import type { BroadcastRequest } from "./broadcast";
import { BrowserForChat } from "./browser";
import {
  ApproveAnswer,
  type ApproveDialog,
  AskAnswer,
  type AskDialog,
  ConfirmAnswer,
  type ConfirmDialog,
  type EditorDialog,
  FormAnswer,
  type FormDialog,
  type InputDialog,
  type SelectDialog,
  ValueAnswer,
} from "./dialogs";
import {
  ToolCallAnswer,
  type ToolCallRequest,
  UriReadAnswer,
  type UriReadRequest,
  UriWriteAnswer,
  type UriWriteRequest,
} from "./host-tools";
import {
  type McpCallRequest,
  McpListing,
  McpSignInAnswer,
  type McpSignInRequest,
  type McpToolsRequest,
} from "./mcp-servers";
import type { PersistentRequest } from "./persistent";
import { SavedSecrets, type SavedSecretsRequest } from "./saved-secrets";
import type { SharedTodosRequest } from "./shared-todos";
import type { WakeUpRequest } from "./wake-ups";
import type { WorkThreadToolRequest } from "./work-threads";

export interface ChatHostHostMethodMap {
  readonly "ui.select": { readonly params: SelectDialog; readonly result: ValueAnswer };
  readonly "ui.confirm": { readonly params: ConfirmDialog; readonly result: ConfirmAnswer };
  readonly "ui.input": { readonly params: InputDialog; readonly result: ValueAnswer };
  readonly "ui.editor": { readonly params: EditorDialog; readonly result: ValueAnswer };
  /** Sent only after the server turned the ask dialog on (`set_ask_dialog`). */
  readonly "ui.ask": { readonly params: AskDialog; readonly result: AskAnswer };
  /** omp's question form, read into data (`FormDialog`); sent only after the server turned it on (`set_form_dialog`). */
  readonly "ui.form": { readonly params: FormDialog; readonly result: FormAnswer };
  readonly "ui.approve": { readonly params: ApproveDialog; readonly result: ApproveAnswer };
  readonly "tool.call": { readonly params: ToolCallRequest; readonly result: ToolCallAnswer };
  readonly "uri.read": { readonly params: UriReadRequest; readonly result: UriReadAnswer };
  readonly "uri.write": { readonly params: UriWriteRequest; readonly result: UriWriteAnswer };
  /** The `shared_todos` tool's call: the server answers it itself, from the to-do list; no page sees it. */
  readonly "app.todos": { readonly params: SharedTodosRequest; readonly result: ToolCallAnswer };
  /** A Workbench tool's call (`thread_*`): the server answers it itself, from the threads; no page sees it. */
  readonly "app.threads": {
    readonly params: WorkThreadToolRequest;
    readonly result: ToolCallAnswer;
  };
  /** The `agent_notes` tool's call in an agent's chat: the server answers it from that agent's notes; no page sees it. */
  readonly "app.agent_notes": {
    readonly params: AgentNotesRequest;
    readonly result: ToolCallAnswer;
  };
  /** The `broadcast` tool's call in the chat of an agent that may send to all: the server sends it; no page sees it. */
  readonly "app.broadcast": { readonly params: BroadcastRequest; readonly result: ToolCallAnswer };
  /** The `persistent_agent` tool's call: the server marks the chat, or takes its mark off; no page sees it. */
  readonly "app.persistent": {
    readonly params: PersistentRequest;
    readonly result: ToolCallAnswer;
  };
  /** The `wake_up` tool's call: the server keeps the chat's wake-ups; no page sees it. */
  readonly "app.wake_up": { readonly params: WakeUpRequest; readonly result: ToolCallAnswer };
  /** The person's saved secrets, now or once they change: the server answers it itself; no page sees it. */
  readonly "app.secrets": {
    readonly params: SavedSecretsRequest;
    readonly result: SavedSecrets;
  };
  /**
   * The person's MCP servers for a program that runs none itself, now or once they change; one call of a tool of theirs;
   * a sign-in to one. The server answers them itself, through a process of omp's; no page sees them.
   */
  readonly "app.mcp_tools": { readonly params: McpToolsRequest; readonly result: McpListing };
  readonly "app.mcp_call": { readonly params: McpCallRequest; readonly result: ToolCallAnswer };
  readonly "app.mcp_sign_in": {
    readonly params: McpSignInRequest;
    readonly result: McpSignInAnswer;
  };
  /** The browser a chat's own tools work in: the server says where it is, and starts the app's; no page sees it. */
  readonly "app.browser": { readonly params: null; readonly result: BrowserForChat };
}
export type ChatHostHostMethod = keyof ChatHostHostMethodMap;

/** A request from the host, with its method's params. */
export type HostRequest = {
  readonly [M in ChatHostHostMethod]: {
    readonly id: string;
    readonly method: M;
    readonly params: ChatHostHostMethodMap[M]["params"];
  };
}[ChatHostHostMethod];

/** The host's dialogs: the requests a person answers (`ui.*`), as against the calls of the app's tools and URIs. */
export type HostDialogMethod = Extract<ChatHostHostMethod, `ui.${string}`>;
export type HostDialogRequest = Extract<HostRequest, { readonly method: HostDialogMethod }>;

/** Whether a host request is one of its dialogs. */
export function isHostDialogRequest(request: HostRequest): request is HostDialogRequest {
  return request.method.startsWith("ui.");
}

/**
 * omp's questions that stop the chat until you answer: its questions (`ui.ask`, its form `ui.form`) and its yes/no and
 * pick-one prompts, as against a tool's approval and a text it asks for. The Questions panel and the dashboard list them.
 */
export type OmpQuestionRequest = Extract<
  HostRequest,
  { readonly method: "ui.ask" | "ui.form" | "ui.confirm" | "ui.select" }
>;

export function isOmpQuestion(request: HostRequest): request is OmpQuestionRequest {
  return (
    request.method === "ui.ask" ||
    request.method === "ui.form" ||
    request.method === "ui.confirm" ||
    request.method === "ui.select"
  );
}

/** The host's calls of the app's tools (`tool.call`) and of its URI schemes (`uri.read`, `uri.write`). */
export type HostToolCall = Extract<HostRequest, { readonly method: "tool.call" }>;
export type HostUriCall = Extract<HostRequest, { readonly method: "uri.read" | "uri.write" }>;

export function isHostToolCall(request: HostRequest): request is HostToolCall {
  return request.method === "tool.call";
}

export function isHostUriCall(request: HostRequest): request is HostUriCall {
  return request.method === "uri.read" || request.method === "uri.write";
}

/** A dialog's answer, in the host's shape for its method. */
export type HostDialogAnswer<M extends HostDialogMethod = HostDialogMethod> =
  ChatHostHostMethodMap[M]["result"];

/** A host request's envelope, as the server's chat session port carries it; the host built its params. */
export const HostRequestSchema = z.custom<HostRequest>(
  (value) => {
    if (typeof value !== "object" || value === null) return false;
    const { id, method } = value as { id?: unknown; method?: unknown };
    return (
      typeof id === "string" &&
      id.length > 0 &&
      typeof method === "string" &&
      isChatHostHostMethod(method)
    );
  },
  { message: "expected a chat host's request" },
);

/** Checks each answer the server sends before omp sees it. */
export const HOST_METHOD_ANSWERS: {
  readonly [M in ChatHostHostMethod]: z.ZodType<ChatHostHostMethodMap[M]["result"]>;
} = {
  "ui.select": ValueAnswer,
  "ui.confirm": ConfirmAnswer,
  "ui.input": ValueAnswer,
  "ui.editor": ValueAnswer,
  "ui.ask": AskAnswer,
  "ui.form": FormAnswer,
  "ui.approve": ApproveAnswer,
  "tool.call": ToolCallAnswer,
  "uri.read": UriReadAnswer,
  "uri.write": UriWriteAnswer,
  "app.todos": ToolCallAnswer,
  "app.threads": ToolCallAnswer,
  "app.agent_notes": ToolCallAnswer,
  "app.broadcast": ToolCallAnswer,
  "app.persistent": ToolCallAnswer,
  "app.wake_up": ToolCallAnswer,
  "app.secrets": SavedSecrets,
  "app.mcp_tools": McpListing,
  "app.mcp_call": ToolCallAnswer,
  "app.mcp_sign_in": McpSignInAnswer,
  "app.browser": BrowserForChat,
};

/** Whether a host's request names one of the host's methods; never an object's inherited names. */
export function isChatHostHostMethod(method: string): method is ChatHostHostMethod {
  return Object.hasOwn(HOST_METHOD_ANSWERS, method);
}
