/** `ask` — an HTML form posed to the user mid-run, answered with its form data. */
import type { ReactNode } from "react";
import { Badge, InvalidArg, Note, ResultText, Row } from "../parts";
import type { ToolRenderer, ToolRenderProps } from "../types";
import { detailsRecord, formOutline, isRecord, normalizeWs, str, truncate } from "../util";

/** One named field's question and its answer text, as the TUI records them. */
interface AskAnswer {
	question: string;
	answer: string;
}

/** Answers from `result.details`; null when the result carries none (error, cancel, older sessions). */
function answersOf(details: Record<string, unknown> | null): AskAnswer[] | null {
	if (!details || !Array.isArray(details.answers)) return null;
	const out: AskAnswer[] = [];
	for (const entry of details.answers) {
		if (!isRecord(entry)) continue;
		const question = str(entry.question);
		const answer = str(entry.answer);
		if (question !== null && answer !== null) out.push({ question, answer });
	}
	return out;
}

function Summary({ args, result }: ToolRenderProps): ReactNode {
	const html = str(args.html);
	const answers = answersOf(detailsRecord(result));
	const outline = html ? formOutline(html) : { headings: [], fields: 0 };
	const first = answers?.[0]?.question ?? outline.headings[0];
	if (!first) return html === null && !result ? <InvalidArg what="html" /> : null;
	const count = answers ? answers.length : outline.fields;
	return (
		<>
			<span>{truncate(normalizeWs(first), 70)}</span>
			{count > 1 && <Badge>{count} fields</Badge>}
		</>
	);
}

function Body({ args, result }: ToolRenderProps): ReactNode {
	const details = detailsRecord(result);
	const answers = answersOf(details);
	if (answers) {
		return (
			<>
				<div className="tv-list">
					{answers.map((entry, i) => (
						<div key={i}>
							<Row>{entry.question}</Row>
							{entry.answer ? (
								<Row k={<span className="tv-ok-text">✓</span>}>
									<span>{entry.answer}</span>
								</Row>
							) : (
								<Row k="—">
									<span className="tv-faint">(no answer)</span>
								</Row>
							)}
						</div>
					))}
				</div>
				{details?.timedOut === true && <Note tone="warn">auto-selected after timeout — not a user choice</Note>}
			</>
		);
	}
	if (result) return <ResultText result={result} maxLines={10} />;
	const html = str(args.html);
	if (html === null) return <InvalidArg what="html" />;
	const { headings } = formOutline(html);
	return (
		<div className="tv-list">
			{headings.map((heading, i) => (
				<Row key={i}>{heading}</Row>
			))}
		</div>
	);
}

export const askRenderer: ToolRenderer = { Summary, Body };
