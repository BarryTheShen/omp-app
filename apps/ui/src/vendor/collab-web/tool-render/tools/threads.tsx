/** Workbench's tools (`thread_update`, …): the thread's name, and what the call says or does there. */
import { threadCallWords } from "@omp-app/contracts";
import { type ReactNode, use } from "react";
import { ThreadNamesContext } from "../../components/transcript/threadNames";
import { genericRenderer } from "../generic";
import type { ToolRenderer, ToolRenderProps } from "../types";

function Summary({ name, args }: ToolRenderProps): ReactNode {
	const call = threadCallWords(name, args, use(ThreadNamesContext));
	if (call === null) return null;
	const { thread, says } = call;
	return (
		<>
			{thread !== null && <span className="tv-path">{thread}</span>}
			{thread !== null && says !== "" && " · "}
			{says}
		</>
	);
}

export const threadsRenderer: ToolRenderer = { Summary, Body: genericRenderer.Body };
