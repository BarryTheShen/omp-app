import { describe, expect, test } from "vitest";
import { deliveredText, describeNotice, jobRows, noticeStart } from "./notices";

describe("background job rows", () => {
	test("one row per job of a batch, in omp's words, with its type, id and how long it ran", () => {
		expect(
			jobRows({
				jobs: [
					{ jobId: "bg_5", type: "bash", status: "completed", durationMs: 233_842 },
					{ jobId: "bg_6", type: "task", status: "failed" },
					{ jobId: "bg_7", status: "cancelled", durationMs: 1_500 },
				],
			}),
		).toEqual([
			{ tone: "ok", text: "Background job completed", type: "bash", jobId: "bg_5", duration: "3m54s" },
			{ tone: "err", text: "Background job failed", type: "task", jobId: "bg_6" },
			{ tone: "muted", text: "Background job cancelled", type: "job", jobId: "bg_7", duration: "1.5s" },
		]);
	});

	test("a subagent somebody stopped is no failure, though omp says so of its job", () => {
		const job = (jobId: string) => ({ jobId, type: "task", status: "failed" });
		const result = (id: string, status: string) =>
			`── Job ${id} ──\n<task-result id="${id}" agent="task" status="${status}" duration="21s">\n<output>\n</output>\n</task-result>`;
		expect(
			jobRows(
				{ jobs: [job("Reader"), job("Writer")] },
				`<system-notice>\n2 background jobs have completed.\n\n${result("Reader", "cancelled")}\n\n${result("Writer", "failed (exit 1)")}\n</system-notice>`,
			),
		).toEqual([
			{ tone: "muted", text: "Background job stopped", type: "task", jobId: "Reader" },
			{ tone: "err", text: "Background job failed", type: "task", jobId: "Writer" },
		]);
	});

	test("an older delivery's single job on the details, and details with nothing, still make one row", () => {
		expect(jobRows({ jobId: "bg_1", type: "bash", durationMs: 2_000 })).toEqual([
			{ tone: "ok", text: "Background job completed", type: "bash", jobId: "bg_1", duration: "2.0s" },
		]);
		expect(jobRows(undefined)).toEqual([
			{ tone: "ok", text: "Background job completed", type: "job", jobId: "unknown" },
		]);
	});

	test("the folded text is what the job delivered, without omp's wrapper or its line to the model", () => {
		const content =
			"<system-notice>\nBackground job bg_5 has completed. Resume your work using the result below.\n#### build\nok\n</system-notice>";
		expect(deliveredText(content)).toBe("#### build\nok");
		expect(deliveredText([{ type: "text", text: content }, { type: "image", data: "x" }])).toBe("#### build\nok");
		// omp 18.20.0 puts the line to the model on a line of its own, and several jobs share one header.
		expect(
			deliveredText(
				"<system-notice>\nBackground job bg_5 has completed.\nResume your work using the result below.\n#### build\nok\n</system-notice>",
			),
		).toBe("#### build\nok");
		expect(
			deliveredText(
				"<system-notice>\n2 background jobs have completed. Resume your work using the results below.\n\n── Job bg_5 ──\nok\n</system-notice>",
			),
		).toBe("── Job bg_5 ──\nok");
	});
});

describe("omp's other messages (#2827)", () => {
	const envelope =
		"<irc>\nIncoming IRC message from agent `StressA`:\n\nBB probe passed.\n\nIf response expected, reply via `write`.\n</irc>";

	test("an IRC message is who wrote it and what it says, not the envelope omp gives the model", () => {
		const note = describeNotice("irc:incoming", { id: "m1", from: "StressA", message: "BB probe passed." }, envelope);
		expect(note).toEqual({ known: true, heading: "Message from StressA", rows: [], body: "BB probe passed." });
	});

	test("without the message in its details, the envelope's inside stands in, its tag gone", () => {
		const note = describeNotice("irc:incoming", {}, envelope);
		expect(note.heading).toBe("Message from another agent");
		expect(note.body.startsWith("Incoming IRC message from agent `StressA`:")).toBe(true);
		expect(note.body).not.toContain("<irc>");
	});

	test("the other IRC kinds name both ends, from their details", () => {
		expect(describeNotice("irc:autoreply", { to: "Lead", body: "busy" }, "").heading).toBe("Automatic reply to Lead");
		expect(describeNotice("irc:relay", { from: "A", to: "B", body: "hi" }, "").heading).toBe("Message from A to B");
		expect(describeNotice("irc:workpool", { pool: "p1", to: "W2", mode: "steer", body: "go" }, "")).toMatchObject({
			heading: "Pool p1 to W2 (steer)",
			body: "go",
		});
	});

	test("a launch's ended processes are rows as omp writes them; failed by state or a non-zero exit", () => {
		const note = describeNotice(
			"launch-completion",
			{
				daemons: [
					{ name: "dev", state: "exited", exitCode: 0, startedAt: 1_000, exitedAt: 3_500 },
					{ name: "watch", state: "exited", exitCode: 2 },
					{ name: "db", state: "failed" },
				],
			},
			"Launch finished.",
		);
		expect(note.heading).toBeUndefined();
		expect(note.rows).toEqual([
			{ tone: "ok", text: "Supervised process completed", name: "dev", exit: 0, duration: "2.5s" },
			{ tone: "err", text: "Supervised process failed", name: "watch", exit: 2 },
			{ tone: "err", text: "Supervised process failed", name: "db" },
		]);
	});

	test("the advisor's notes, and a tangent's work cut as omp cuts it", () => {
		expect(describeNotice("advisor", { notes: [{ note: "Check the tests." }, { note: "Rename it." }] }, "")).toMatchObject({
			heading: "Advisor note",
			body: "Check the tests.\n\nRename it.",
		});
		const work = `Look into ${"x".repeat(80)}`;
		const heading = describeNotice("background-tan-dispatch", { jobId: "bg_3", work }, "").heading ?? "";
		expect(heading).toBe(`Tangent sent to background job bg_3: ${work.slice(0, 55)}…`);
	});

	test("a message to all names whose it is, to whom and until when, over its words alone", () => {
		const from = (who: string, counts = ", and it counts until Thu, Dec 31, 18:05") =>
			`<app-notice source="broadcast">\n${who} sent this to all agents and chats on Tue, Dec 29, 18:05 (Asia/Shanghai)${counts}. Nobody waits for an answer to it: heed it where it matters to your work, and go on.\n\n  The office is closed.\n\n  - on Friday\n</app-notice>`;
		expect(describeNotice("app-notice", { source: "broadcast", id: "b1" }, from("The user"))).toEqual({
			known: true,
			heading: "From you to all agents and chats, until Thu, Dec 31, 18:05",
			rows: [],
			body: "The office is closed.\n\n- on Friday",
		});
		expect(describeNotice("app-notice", { source: "broadcast" }, from('The agent "The \\"new\\" one"', "")).heading).toBe(
			'From The "new" one to all agents and chats',
		);
		// Words it does not know, from a later server: whole.
		expect(describeNotice("app-notice", { source: "broadcast" }, "Said to all.")).toMatchObject({
			heading: "To all agents and chats",
			body: "Said to all.",
		});
	});

	test("a wake-up is headed by the time it is for, over what the chat does then and how late it comes", () => {
		const rang =
			"This chat's wake-up for Thu, Dec 31, 09:00, Asia/Shanghai (2026-12-31T01:00Z, id k3f9). The user set it; the wake_up tool changes it.\n\n  Pull the job boards.\n\n  - all of them\n\nIt comes 1 h 30 min late; any that were due in between are left out.";
		expect(describeNotice("app-notice", { source: "wake-up" }, rang)).toMatchObject({
			heading: "Wake-up for Thu, Dec 31, 09:00, Asia/Shanghai",
			body: "Pull the job boards.\n\n- all of them\n\nIt comes 1 h 30 min late; any that were due in between are left out.",
		});
		expect(describeNotice("app-notice", { source: "wake-up" }, "Good morning.")).toMatchObject({
			heading: "Wake-up",
			body: "Good morning.",
		});
	});

	test("a kind it does not know keeps its type as a chip and its text without omp's tag", () => {
		expect(describeNotice("something-new", undefined, "<system-notice>\nHello.\n</system-notice>")).toEqual({
			known: false,
			rows: [],
			body: "Hello.",
		});
	});
});

describe("a folded notice's line", () => {
	test("a Workbench thread's says which thread and the first of what was written there", () => {
		expect(
			noticeStart('Thread mx1 "Notes store": the person wrote:\n\nUse the **small** one\nand tell me'),
		).toBe("Notes store: Use the small one");
		const chat = "@[Home *servers*](omp-chat:01a2a1c6-9d81-74e2-a0b2-286c66ddb2b0)";
		expect(noticeStart(`Thread mx1 "The log": the person wrote:\n\nask ${chat} what it changed`)).toBe(
			"The log: ask @Home servers what it changed",
		);
		expect(noticeStart("The __first__ run of `check_all` _failed_ in build_x")).toBe(
			"The first run of check_all failed in build_x",
		);
	});

	test("an answered question's says the answer with it", () => {
		expect(
			noticeStart(
				'Thread mx1 "Notes store": the person\'s answer to your question:\n\n"Which database?" (store):\nSQLite',
			),
		).toBe('Notes store: "Which database?" (store): SQLite');
	});
});

describe("a chat gone on with in another program", () => {
	const at = (source: string, text: string) => describeNotice("app-notice", { source }, text);

	test("the new one says from which, links to it and has its summary, not what is for the agent alone", () => {
		const note = at(
			"earlier-chat",
			[
				'The user goes on here with the work of the chat "The \\"old\\" roof" (01a2-b3), which runs on omp. You know nothing of it but what stands here.',
				"# Its summary",
				"  ## Goal\n  A dry house\n\n  ## Next steps\n  - Buy nails",
				"# Its last messages",
				"Word for word, the oldest first:\n\n  The user, 2026-12-29 10:00 UTC:\n\n    Which nails?",
			].join("\n\n"),
		);
		expect(note.heading).toBe("Continued from “The \"old\" roof”, on omp");
		expect(note.body).toBe(
			"It has a summary and the last messages of that chat.\n\n[Open that chat](omp-chat:01a2-b3)\n\n## Goal\nA dry house\n\n## Next steps\n- Buy nails",
		);
	});

	test("without a summary it says so; the other end names the new one", () => {
		const first = 'The user goes on here with the work of the chat "Roof" (a1), which runs on pi. You know…';
		expect(at("earlier-chat", `${first}\n\n# Its last messages\n\nx`).body).toBe(
			"It has the last messages of that chat, but no summary.\n\n[Open that chat](omp-chat:a1)",
		);
		expect(
			at("later-chat", 'The user went on with this chat\'s work in a new one, "Roof" (b2), which runs on pi. It has…'),
		).toMatchObject({ heading: "Continued in “Roof”, on pi", body: "[Open that chat](omp-chat:b2)" });
		// Words of another version stand as they are.
		expect(at("later-chat", "Something else.")).toMatchObject({ body: "Something else." });
	});
});
