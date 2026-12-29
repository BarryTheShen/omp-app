/**
 * One of the app's own tools, as every harness gets it to make a tool of its own kind from: what the agent sees of it, and
 * what a call does. Each passes the call on to the server and gives the agent the answer.
 */
import type { ChatHostHostMethodMap, ToolCallAnswer } from "@omp-app/contracts/chat-host";
import type { HostRequests } from "./requests";

export interface AppTool {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  /** As a JSON schema: plain, so every provider takes it. */
  readonly parameters: object;
  /** It changes what the app keeps, never the computer: an approval for it would ask about nothing on the machine. */
  readonly changesComputer: false;
  /** Shown to the agent with the chat's own tools; false: it may wait behind a tool search. */
  readonly withOwnTools: boolean;
  /** Does one call. What is refused is thrown in words for the agent, which gets them as a failed call. */
  readonly run: (params: unknown, call: AppToolCall) => Promise<AppToolResult>;
}

export interface AppToolCall {
  /** Who calls: the chat's own agent, or a subagent of it. */
  readonly agent: "main" | "sub";
  readonly signal: AbortSignal | undefined;
}

export type AppToolResult = Pick<ToolCallAnswer, "content" | "details">;

/** Where the tools ask the server. A harness may make its tools before the chat has its line: until then they refuse. */
export interface ServerLine {
  requests?: HostRequests;
}

/** Passes a call on to the server and gives the agent its answer; what the server refuses is thrown in its words. */
export async function askServer<
  M extends
    | "app.todos"
    | "app.threads"
    | "app.agent_notes"
    | "app.broadcast"
    | "app.persistent"
    | "app.wake_up",
>(
  { requests }: ServerLine,
  method: M,
  params: ChatHostHostMethodMap[M]["params"],
  signal: AbortSignal | undefined,
): Promise<AppToolResult> {
  if (requests === undefined) throw new Error("The app is not ready for this yet.");
  // Its "abort" was told already, and would be waited for without end.
  if (signal?.aborted === true) throw new Error("The call was stopped.");
  const sent = requests.send(method, params);
  const { promise: stopped, reject } = Promise.withResolvers<never>();
  const stop = (): void => {
    requests.forget(sent.id);
    // A program waits for a tool it stopped: one that never ended kept the whole chat stopping.
    reject(new Error("The call was stopped."));
  };
  signal?.addEventListener("abort", stop, { once: true });
  const answer = await Promise.race([sent.answer, stopped]).finally(() =>
    signal?.removeEventListener("abort", stop),
  );
  if (answer.isError) {
    const words = answer.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n")
      .trim();
    throw new Error(words || "The app refused that.");
  }
  return {
    content: answer.content,
    ...(answer.details === undefined ? {} : { details: answer.details }),
  };
}
