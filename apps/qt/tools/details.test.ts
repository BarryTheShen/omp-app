// The side panels' words (`qml/details.mjs`) against the web app's own functions, for the same inputs; the jobs sheet's
// words the web keeps inside its component are held to what that component says.
import { describe, expect, test } from "bun:test";
import { goalSaid } from "../../ui/src/goal/goalSaid";
import { currentTask as webCurrentTask, finished as webFinished } from "../../ui/src/todos/progress";
import { fmtCost as webFmtCost, fmtDuration as webFmtDuration, fmtTokens as webFmtTokens } from "../../ui/src/vendor/collab-web/lib/format";
import {
	agentModel,
	ageOf,
	budgetProblem,
	currentTask,
	doneWords,
	finished,
	fmtCost,
	fmtDuration,
	fmtTokens,
	GOAL_SAID,
	goalTime,
	goalTokens,
	jobLabel,
	showGoal,
	summaryOf,
} from "../qml/details.mjs";

const task = (content: string, status: string) => ({ content, status });
const phases = [
	{ name: "Read", tasks: [task("a", "completed"), task("b", "abandoned")] },
	{ name: "Fix", tasks: [task("c", "pending"), task("d", "in_progress"), task("e", "pending")] },
];

describe("the goal, as the web says it", () => {
	test("its states", () => {
		for (const [status, said] of Object.entries(GOAL_SAID))
			expect(goalSaid({ status } as Parameters<typeof goalSaid>[0])).toBe(said as string);
	});
	test("tokens and time", () => {
		for (const n of [Number.NaN, -1, 0, 1, 999, 999.6, 1000, 1500, 99_949, 99_950, 100_000, 999_999, 1_000_000, 123_456_789])
			expect(fmtTokens(n)).toBe(webFmtTokens(n));
		for (const ms of [Number.NaN, -1, 0, 999, 1000, 59_949, 59_999, 60_000, 185_000, 3_599_000, 3_600_000, 90_061_000])
			expect(fmtDuration(ms)).toBe(webFmtDuration(ms));
		// GoalDetails: used, " of " the budget when there is one; seconds under a minute, then omp's durations.
		expect(goalTokens({ tokensUsed: 12_345, tokenBudget: 200_000 })).toBe("12.3k of 200k");
		expect(goalTokens({ tokensUsed: 0 })).toBe("0");
		expect(goalTime(-3)).toBe("0s");
		expect(goalTime(42.4)).toBe("42s");
		expect(goalTime(303)).toBe(webFmtDuration(303_000));
		expect(goalTime(3_720)).toBe("1h02m");
	});
	test("a dropped goal does not show", () => {
		expect(showGoal(null)).toBe(false);
		expect(showGoal({ status: "dropped" })).toBe(false);
		expect(showGoal({ status: "complete" })).toBe(true);
	});
});

describe("the todo list, as the web reads it", () => {
	test("the current task and the done count", () => {
		const lists = [
			phases,
			[{ name: "A", tasks: [task("x", "pending"), task("y", "pending")] }],
			[{ name: "A", tasks: [task("x", "completed"), task("y", "abandoned")] }],
			[],
		];
		for (const list of lists) {
			expect(currentTask(list)).toEqual(webCurrentTask(list as never));
			const tasks = list.flatMap((phase) => phase.tasks);
			for (const each of tasks) expect(finished(each)).toBe(webFinished(each as never));
		}
		expect(doneWords(phases)).toBe("2/5 done");
		expect(doneWords([])).toBe("");
	});
});

describe("a subagent's numbers and model, as the web says them", () => {
	test("its cost, and its model by name and thinking level", () => {
		for (const usd of [Number.NaN, -1, 0, 0.0004, 0.004, 0.42, 0.9999, 1, 4.2, 123.456])
			expect(fmtCost(usd)).toBe(webFmtCost(usd));
		const nameOf = (provider: string, id: string) => (provider !== "anthropic" && id === "gpt-6-luna" ? "GPT-6 Luna" : "");
		expect(agentModel("openai/gpt-6-luna:high", nameOf)).toBe("GPT-6 Luna · high");
		expect(agentModel("gpt-6-luna", nameOf)).toBe("GPT-6 Luna");
		// Not listed: its id, never the provider's prefix cut short.
		expect(agentModel("anthropic/claude-x:max", nameOf)).toBe("claude-x · max");
	});
});

describe("the jobs, as the web's jobs sheet says them", () => {
	test("the line over them, a job's age and label", () => {
		expect(summaryOf({ running: [1, 2], recent: [1, 2, 3] })).toBe("2 running · 3 recent");
		expect(summaryOf({ running: [], recent: [1] })).toBe("1 recent");
		expect(summaryOf({ running: [], recent: [] })).toBe("");
		expect(ageOf({ startTime: 1_000, endTime: 4_500 }, 9_999)).toBe(webFmtDuration(3_500));
		expect(ageOf({ startTime: 1_000 }, 61_000)).toBe(webFmtDuration(60_000));
		expect(jobLabel({ type: "bash", label: "  sleep 5\n  && echo\tdone " })).toBe("sleep 5 && echo done");
		expect(jobLabel({ type: "task", label: "Fix  the\nparser" })).toBe("Fix  the\nparser");
	});
	test("the goal dialog's budget", () => {
		expect(budgetProblem("")).toBe("");
		expect(budgetProblem("  ")).toBe("");
		expect(budgetProblem("5000")).toBe("");
		for (const wrong of ["0", "-3", "1.5", "lots"]) expect(budgetProblem(wrong)).toBe("The budget is a whole number of tokens.");
	});
});
