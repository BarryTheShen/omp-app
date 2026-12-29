/**
 * The `persistent_agent` tool: a chat of the person's says itself whether it is a persistent agent or a normal chat. The
 * server keeps the mark (`persistent/runtime.ts`); the tool passes the call on as an `app.persistent` request.
 */
import { PERSISTENT_AGENT_TOOL, type PersistentRequest } from "@omp-app/contracts/chat-host";
import { type AppTool, askServer, type ServerLine } from "./app-tool";
import type { HarnessTraits } from "./traits";

const describe = (quietSummary: boolean): string =>
  [
    "Says what this chat is in the user's chat list: a persistent agent (it stands under Agents) or a normal chat.",
    "Switch it yourself, without asking, when it has become the other: persistent once its work goes on for good (it looks after something, or the user keeps coming back to it for weeks), normal again once that work has ended.",
    "The user sees it and can switch it back.",
    ...(quietSummary
      ? [
          "A persistent agent has one difference: when it goes quiet with much in it, the app summarises it and leaves its last messages as they are, and plain news of a thread then waits for its next turn.",
        ]
      : []),
  ].join(" ");

const PERSISTENT_PARAMETERS = {
  type: "object",
  properties: {
    persistent: { type: "boolean", description: "true: a persistent agent; false: a normal chat" },
  },
  required: ["persistent"],
} as const;

export function persistentAgentTool(server: ServerLine, { quietSummary }: HarnessTraits): AppTool {
  return {
    name: PERSISTENT_AGENT_TOOL,
    label: "Persistent agent",
    description: describe(quietSummary === true),
    parameters: PERSISTENT_PARAMETERS,
    changesComputer: false,
    withOwnTools: true,
    run: async (params, { agent, signal }) => {
      if (agent === "sub")
        throw new Error("Only the chat's own agent switches it: say it in your report.");
      return askServer(server, "app.persistent", params as PersistentRequest, signal);
    },
  };
}
