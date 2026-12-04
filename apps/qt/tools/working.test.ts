// The working line's words and times (`qml/working.mjs`) against the web app's own functions, for the same inputs.
import { describe, expect, test } from "bun:test";
import { continueTime as webContinueTime } from "../../ui/src/chat/continueTime";
import { pauseClock as webPauseClock, workingClock as webWorkingClock } from "../../ui/src/chat/pauseClock";
import { holdReason as webHoldReason } from "../../ui/src/chat/usagePause";
import { continueTime, holdReason, pauseClock, workingClock } from "../qml/working.mjs";

// The web formats times with Intl; the window passes its own formatters, here the web's.
const webClock = (ms: number) =>
	new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(new Date(ms));
const numericClock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const weekday = (ms: number) => new Date(ms).toLocaleDateString([], { weekday: "short" });

describe("the working line's times, as the web's", () => {
	test("time on a step and time paused", () => {
		for (const ms of [-5, 0, 999, 7_000, 59_999, 60_000, 185_000, 3_599_000, 3_600_000, 3_723_000, 90_061_000]) {
			expect(workingClock(ms)).toBe(webWorkingClock(ms));
			expect(pauseClock(ms)).toBe(webPauseClock(ms));
		}
	});
});

describe("why a chat is held, as the web's", () => {
	const until = Date.UTC(2026, 11, 4, 20, 1);
	const cases: [number | null, Record<string, unknown>][] = [
		[95, { providerId: "anthropic", until }],
		[95, { providerId: "anthropic", until: null }],
		[null, { providerId: "anthropic", until: null, rule: "@budget" }],
		[null, { providerId: "anthropic", until, rule: "@budget" }],
		[null, { providerId: "openai", until: null, rule: "night", reason: "weekly" }],
		[null, { providerId: "openai", until: null, rule: "night", reason: "pace" }],
		[null, { providerId: "openai", until, rule: "night", reason: "hours" }],
		[null, { providerId: "openai", until: null, rule: "night" }],
		[80, { providerId: "openai", until: null, rule: "night", reason: "five_hour" }],
	];
	test.each(cases)("%p %p", (percent, hold) => {
		expect(holdReason(percent, hold, webClock)).toBe(webHoldReason(percent, hold as never));
	});
});

describe("when a stopped chat continues, as the web's", () => {
	test("the time alone today, with the weekday on a later day", () => {
		const now = new Date(2026, 11, 4, 9, 30).getTime();
		for (const at of [now + 60_000, new Date(2026, 11, 4, 23, 59).getTime(), new Date(2026, 11, 5, 1, 51).getTime()])
			expect(continueTime(at, now, numericClock, weekday)).toBe(webContinueTime(at, now));
	});
});
