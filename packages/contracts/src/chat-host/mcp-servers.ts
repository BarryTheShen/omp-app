/**
 * The person's MCP servers for the chats of a harness that does not run them itself: any but omp's. One process of omp's
 * runs them for all those chats (`CHAT_HOST_MCP_ARG`), the server asks it, and a chat's program asks the server
 * (`app.mcp_tools`, `app.mcp_call`, `app.mcp_sign_in`). Nothing here says how a server is reached or with what: its
 * variables, headers and tokens stay with that process.
 */
import { z } from "zod";
import type { ToolCallAnswer } from "./host-tools";

/** `known`: the version the program has. The answer comes at once when there is another, else once there is one. */
export interface McpToolsRequest {
  readonly known: string | null;
}

export const McpServerTools = z.object({
  /** As the person named it. */
  name: z.string().min(1),
  /** With which the names of its tools begin. */
  prefix: z.string().min(1),
  /**
   * `starting`: its tools are still to come. `signed_out`: it wants the person to sign in (again). `failed`: it does not
   * answer; that is no word on its tools, which are there again once it does.
   */
  state: z.enum(["ready", "starting", "signed_out", "failed"]),
  /** What it says it is for, in one line; known once it was reached. */
  about: z.string().optional(),
  /** How it is reached, and whether the person has it in every folder or in this one, for Settings. */
  transport: z.enum(["stdio", "http", "sse"]),
  scope: z.enum(["user", "project"]),
});
export type McpServerTools = z.infer<typeof McpServerTools>;

export const McpTool = z.object({
  /** As omp names it to a model: `mcp__<server>_<tool>`. */
  name: z.string().min(1),
  label: z.string(),
  description: z.string(),
  /** Its parameters as a JSON Schema object. */
  parameters: z.record(z.string(), z.unknown()),
  /** The name of its server. */
  server: z.string(),
});
export type McpTool = z.infer<typeof McpTool>;

/** The servers a chat may use, and what they offer. */
export const McpListing = z.object({
  version: z.string(),
  servers: z.array(McpServerTools),
  tools: z.array(McpTool),
});
export type McpListing = z.infer<typeof McpListing>;

export interface McpCallRequest {
  /** The model's id for this call. */
  readonly toolCallId: string;
  readonly tool: string;
  readonly arguments: Record<string, unknown>;
}

/**
 * Signing in to a server, one step at a time: `begin` finds its page, `finish` waits until the sign-in is over, `address`
 * gives what the browser ended on where it could not reach this computer, `cancel` ends it.
 */
export interface McpSignInRequest {
  readonly name: string;
  readonly step: "begin" | "finish" | "address" | "cancel";
  readonly address?: string;
}

export const McpSignInAnswer = z.object({
  /** After `begin`: the page to open. */
  page: z.object({ url: z.string(), instructions: z.string().optional() }).optional(),
  /** After `finish`: how the server stands. */
  status: z.enum(["connected", "connecting", "disconnected"]).nullable().optional(),
});
export type McpSignInAnswer = z.infer<typeof McpSignInAnswer>;

/** What the server asks the process, one JSON line each. */
export type McpProgramRequest = { readonly id: number } & (
  | {
      /** The servers of a folder, read anew; then a word of its own each time they change (`McpProgramLine.listing`). */
      readonly ask: "look";
      readonly folder: string;
    }
  | {
      readonly ask: "call";
      readonly folder: string;
      readonly call: McpCallRequest;
      /** Where what is no text and no picture is kept: the folder of the chat's files. */
      readonly beside: string;
    }
  /** Ends the call or the sign-in with this id. */
  | { readonly ask: "stop"; readonly which: number }
  /** The servers changed, or a sign-in: every folder's are read anew. */
  | { readonly ask: "reread" }
  /** No chat is left in the folder. */
  | { readonly ask: "leave"; readonly folder: string }
  | { readonly ask: "sign_in"; readonly folder: string; readonly step: McpSignInRequest }
);

/** What the process says, one JSON line each: the answer to a request by its id, or a folder's servers. */
export type McpProgramLine =
  | {
      readonly id: number;
      readonly result: McpListing | ToolCallAnswer | McpSignInAnswer | null;
    }
  | { readonly id: number; readonly error: string }
  | { readonly folder: string; readonly listing: McpListing };
