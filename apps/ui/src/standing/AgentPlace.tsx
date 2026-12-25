import type { AppClient } from "@omp-app/client";
import type { AgentId } from "@omp-app/contracts";
import { type ReactNode, Suspense } from "react";
import { loadable } from "../loadable";

/** The agent's page, loaded a little after the app is ready (`preloadPages` in `App.tsx`), or when it first shows. */
export const agentPlace = loadable("agent", () =>
  import("./AgentPage").then((module) => module.AgentPageBody),
);
const AgentPageBody = agentPlace.Component;

/** An agent's page as a place in the middle of the window. */
export function AgentPlace({
  client,
  id,
  onThread,
  onGone,
}: {
  readonly client: AppClient;
  readonly id: AgentId;
  readonly onThread: (thread: string, chat: string | null) => void;
  readonly onGone: (id: AgentId) => void;
}): ReactNode {
  return (
    <div className="absolute inset-0">
      <Suspense fallback={null}>
        <AgentPageBody client={client} id={id} onThread={onThread} onGone={() => onGone(id)} />
      </Suspense>
    </div>
  );
}
