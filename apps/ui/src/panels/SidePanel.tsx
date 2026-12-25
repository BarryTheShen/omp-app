import type { CSSProperties, ReactNode } from "react";
import { LinkPlace } from "../links/LinkEngine";
import { ColumnEdge, PANEL_COLUMN } from "../sidebar/ColumnEdge";
import { SIDE_PANEL_PX, usePanelWidth } from "../sidebar/size";
import { PANELS, type PanelContext } from "./registry";

/** A panel by its id; the first panel for an id no panel has (one an older version kept). */
export const panelOf = (id: string) => PANELS.find((item) => item.id === id) ?? PANELS[0];

/**
 * The side panel at the right of the middle: one panel at a time (Usage, Subagents, Progress, Jobs, Questions, Files, Ports,
 * Browser) for the chat in the middle, or under what lies over it. Its left edge resizes it; the rail at the window's
 * right edge picks the panel, and the side panel's key shows or hides it.
 */
export function SidePanel({
  panel,
  host,
}: {
  /** The panel shown: a registry id. */
  readonly panel: string;
  readonly host: PanelContext;
}): ReactNode {
  const { width, resize } = usePanelWidth();
  const shown = panelOf(panel);
  if (shown === undefined) return null;
  return (
    <aside
      data-tour="side-panel"
      aria-label="Side panel"
      // The chat keeps 360 px beside it, where the window has them.
      className="relative flex min-h-0 w-(--panel-width) max-w-[max(260px,calc(100%-360px))] shrink-0 flex-col border-l border-l2 bg-panel"
      style={{ "--panel-width": `${width ?? SIDE_PANEL_PX}px` } as CSSProperties}
    >
      <ColumnEdge column={PANEL_COLUMN} width={width} onResize={resize} />
      {/* Links in what a panel shows (Workbench, questions, the plan) are the chat's, as in its replies. */}
      <LinkPlace folder={host.chat?.folder ?? host.folder} back={shown.title}>
        <div role="tabpanel" aria-label={shown.title} className="min-h-0 flex-1 overflow-y-auto">
          {shown.render(host)}
        </div>
      </LinkPlace>
    </aside>
  );
}
