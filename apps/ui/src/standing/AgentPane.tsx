import type { AgentId } from "@omp-app/contracts";
import type { IDockviewPanelProps } from "dockview-react";
import { type ReactNode, Suspense, use } from "react";
import { loadable } from "../loadable";
import { ShownTabContext } from "../panels/SidePane";
import { ThreadLinkContext } from "../vendor/collab-web/components/transcript/Markdown";
import { PaneHostContext } from "../workspace/ChatPanel";

/** An agent's page as a pane of the workspace: `kind` tells it from a chat's pane. */
export interface AgentPaneParams {
  readonly kind: "agent";
  readonly id: AgentId;
}

/** The workspace's component name for an agent's page, and its pane's id: one, which shows the agent chosen last. */
export const AGENT_PANE = "agent";

/** Whether a pane's parameters are an agent page's. */
export function isAgentPane(params: unknown): params is AgentPaneParams {
  return (params as { kind?: unknown } | undefined)?.kind === "agent";
}

/** The agent's page, loaded a little after the app is ready (`preloadPages` in `App.tsx`), or when it first shows. */
export const agentBody = loadable("agent", () =>
  import("./AgentPage").then((module) => module.AgentPageBody),
);
const AgentPageBody = agentBody.Component;

/** An agent's page in a workspace of its own; in one behind it follows nothing. */
export function AgentPane({
  params,
  api,
  containerApi,
}: IDockviewPanelProps<AgentPaneParams>): ReactNode {
  const host = use(PaneHostContext);
  const showThread = use(ThreadLinkContext);
  const shown = use(ShownTabContext)?.id === containerApi.id;
  if (host === null || !shown) return null;
  return (
    <Suspense fallback={null}>
      <AgentPageBody
        key={params.id}
        client={host.client}
        id={params.id}
        onName={(name) => api.setTitle(name)}
        onThread={(thread, chat) => showThread?.(thread, chat)}
        onGone={() => api.close()}
      />
    </Suspense>
  );
}
