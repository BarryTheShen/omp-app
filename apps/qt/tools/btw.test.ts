// The Questions panel's pieces (`qml/btw.mjs`) against the web app's own (`btw/btw.ts`) and, for the history's times,
// the `Intl` formats `panels/btw/BtwPanel.tsx` uses.
import { describe, expect, test } from "bun:test";
import {
	btwQuestion as webQuestion,
	copyText as webCopyText,
	latestTurn as webLatestTurn,
	turnsOf as webTurnsOf,
} from "../../ui/src/btw/btw";
import {
	btwQuestion,
	copyText,
	currentOf,
	dateWords,
	followUpWords,
	latestTurn,
	questionLabel,
	timeWords,
	turnLine,
	turnsOf,
} from "../qml/btw.mjs";

const TIME = new Intl.DateTimeFormat("en", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const DATE = new Intl.DateTimeFormat("en", {
	month: "short",
	day: "numeric",
	year: "numeric",
	hour: "2-digit",
	minute: "2-digit",
	hourCycle: "h23",
});
const turn = (answer: string, status = "complete") => ({ question: "q", answer, status, createdAt: 1, updatedAt: 1 });
const records = [
	{ id: "a", ...turn("First.") },
	{ id: "b", ...turn("  "), followUps: [] },
	{ id: "c", ...turn("First."), followUps: [turn("Second.\n"), turn("   ", "running")] },
	{ id: "d", ...turn(""), followUps: [turn("")] },
];

describe("the side questions' pieces, as the web's", () => {
	test("/btw in the message box", () => {
		for (const text of ["/btw", "/btw ", " /btw what is `x`? ", "/btw\nline one\nline two", "/btwx", "/btw\tq", "say /btw", "/BTW q", ""])
			expect(btwQuestion(text)).toBe(webQuestion(text));
	});
	test("a topic's turns, its latest, what Copy takes", () => {
		for (const record of records) {
			expect(turnsOf(record)).toEqual(webTurnsOf(record as never));
			expect(latestTurn(record)).toEqual(webLatestTurn(record as never));
			expect(copyText(record)).toBe(webCopyText(record as never));
		}
	});
	test("the history's times, as Intl writes them", () => {
		for (const ms of [Date.UTC(2026, 11, 4, 9, 5), Date.UTC(2026, 0, 1, 0, 0), Date.UTC(2027, 5, 30, 23, 59), 1_795_000_000_000]) {
			expect(timeWords(ms)).toBe(TIME.format(ms));
			expect(dateWords(ms)).toBe(DATE.format(ms));
		}
		expect(turnLine({ createdAt: 1_795_000_000_000 }, 0)).toBe(DATE.format(1_795_000_000_000));
		expect(turnLine({ createdAt: 1_795_000_000_000 }, 2)).toBe(`Follow-up · ${TIME.format(1_795_000_000_000)}`);
	});
});

describe("the panel's own pieces", () => {
	test("a topic's row", () => {
		expect(followUpWords(records[0])).toBe("");
		expect(followUpWords(records[1])).toBe("");
		expect(followUpWords(records[2])).toBe("· 2 follow-ups");
		expect(followUpWords(records[3])).toBe("· 1 follow-up");
		expect(questionLabel("Why does `a<b` fail & `c` not?")).toBe("Why does <tt>a&lt;b</tt> fail &amp; <tt>c</tt> not?");
		expect(questionLabel("`only code`")).toBe("<tt>only code</tt>");
		expect(questionLabel("a ` lone tick")).toBe("a ` lone tick");
	});
	test("the topic shown: the picked one, else the newest", () => {
		expect(currentOf(null, null)).toBeUndefined();
		expect(currentOf([], "a")).toBeUndefined();
		expect(currentOf(records, null)?.id).toBe("a");
		expect(currentOf(records, "c")?.id).toBe("c");
		expect(currentOf(records, "gone")?.id).toBe("a");
	});
});
