/** `browser_*`: the app's own browser tools, which a chat has whose program has no browser itself. */
import type { ReactNode } from "react";
import { CodeBlock, ResultImages, ResultText, Row } from "../parts";
import type { ToolRenderer, ToolRenderProps } from "../types";
import { browserLine, browserStep, str } from "../util";

function Summary({ name, args }: ToolRenderProps): ReactNode {
	return <span>{browserLine(name, args)}</span>;
}

function Body({ args, result }: ToolRenderProps): ReactNode {
	const code = str(args.code);
	const steps = Array.isArray(args.steps) ? args.steps : [];
	return (
		<>
			{code !== null && <CodeBlock code={code} lang="javascript" />}
			{steps.length > 0 && (
				<div className="tv-list">
					{steps.map((step, nth) => (
						<Row key={nth} k={String(nth + 1)}>
							{browserStep(step)}
						</Row>
					))}
				</div>
			)}
			<ResultImages result={result} />
			<ResultText result={result} maxLines={12} />
		</>
	);
}

export const browserToolsRenderer: ToolRenderer = { Summary, Body };
