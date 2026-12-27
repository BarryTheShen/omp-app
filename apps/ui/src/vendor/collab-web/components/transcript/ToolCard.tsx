import type { ToolResultMessage } from "@omp-app/contracts/chat";
import type { ReactNode } from "react";
import { memo } from "react";
import { messageText } from "../../lib/format";
import { type ToolRenderHost, ToolView } from "../../tool-render";

export interface ToolCardProps {
	toolCallId: string;
	name: string;
	args: unknown;
	intent?: string;
	result?: ToolResultMessage;
	running?: boolean;
	partialResult?: unknown;
	host?: ToolRenderHost;
	/** omp-app: the call's long arguments came cut (`lightEntry`): an opened card reads them. */
	argsCut?: boolean;
}

/** Wire-type adapter over the shared per-tool renderer stack. */
export const ToolCard = memo(function ToolCard(props: ToolCardProps): ReactNode {
	const { toolCallId, name, intent, args, argsCut, result, running, partialResult, host } = props;
	const partial =
		running && !result ? (typeof partialResult === "string" ? partialResult : messageText(partialResult)) : "";
	return (
		<ToolView
			name={name}
			args={args}
			argsCut={argsCut}
			result={result}
			running={running}
			intent={intent}
			partial={partial || undefined}
			host={host}
			toolCallId={toolCallId}
		/>
	);
});
