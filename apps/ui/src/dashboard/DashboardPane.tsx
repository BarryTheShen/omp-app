import type { IDockviewPanelProps } from "dockview-react";
import { Activity, type ReactNode, Suspense, use } from "react";
import { loadable } from "../loadable";
import { ShownTabContext } from "../panels/SidePane";
import { PaneHostContext } from "../workspace/ChatPanel";
import type { DashboardPaneParams } from "./dashboardPaneParams";

/** The dashboard's page, loaded a little after the app is ready (`preloadPages` in `App.tsx`), or when it first shows. */
export const dashboardBody = loadable("dashboard", () =>
  import("./DashboardPage").then((module) => module.DashboardBody),
);
const DashboardBody = dashboardBody.Component;

/**
 * The dashboard as a pane: a page in a workspace, as a chat is. It opens in a workspace of its own, and like any pane it
 * can be moved beside a chat, or to a window's right edge.
 *
 * In a workspace behind it rests (`Activity`): what is written in it stays, and it reads and follows nothing until it is
 * back in front. Its usage, queue and every chat's threads were read and drawn all day beside the chat being typed in.
 */
export function DashboardPane({
  containerApi,
}: IDockviewPanelProps<DashboardPaneParams>): ReactNode {
  const host = use(PaneHostContext);
  const shown = use(ShownTabContext)?.id === containerApi.id;
  if (host === null) return null;
  return (
    <Activity mode={shown ? "visible" : "hidden"}>
      <Suspense fallback={null}>
        <DashboardBody
          client={host.client}
          onOpenChat={(target) => host.openChat(target, "front")}
        />
      </Suspense>
    </Activity>
  );
}
