import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { taskRenderer } from "./task";

const { Body } = taskRenderer;
if (!Body) throw new Error("the task renderer has no body");

const card = (details: unknown): string =>
	renderToStaticMarkup(<Body name="task" args={{ tasks: [] }} result={{ content: [], details }} />);

test("a subagent that was stopped says so, without red: at its row, in the count and while others still work", () => {
	const ended = card({
		results: [
			{ id: "Read", exitCode: 0, durationMs: 1000 },
			{ id: "Look", exitCode: 1, aborted: true, abortReason: "Stopped by the user", durationMs: 2000 },
		],
	});
	const working = card({ progress: [{ id: "Look", status: "aborted" }] });
	for (const html of [ended, working]) {
		expect(html).toContain('<span class="tv-badge tv-badge--warn">stopped</span>');
		expect(html).not.toMatch(/aborted|--err/);
	}
	expect(ended).toContain('<span class="tv-badge tv-badge--warn">1 stopped</span>');
});
