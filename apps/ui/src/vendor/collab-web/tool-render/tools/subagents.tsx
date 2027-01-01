/** `subagent_tell` and `subagent_stop`: how a pi chat's agent writes to its subagents and stops them. */
import type { ReactNode } from "react";
import { genericRenderer } from "../generic";
import type { ToolRenderer, ToolRenderProps } from "../types";
import { subagentLine } from "../util";

function Summary({ args }: ToolRenderProps): ReactNode {
	return <span>{subagentLine(args)}</span>;
}

export const subagentsRenderer: ToolRenderer = { Summary, Body: genericRenderer.Body };
