// The Usage panel's words (`qml/usage.mjs`) against the web app's own functions (`usage-words.ts`) and, where the web
// lets `Intl` format a number, against `Intl` itself, for the same inputs.
import { describe, expect, test } from "bun:test";
import {
	barPercent as webBarPercent,
	combinedShare as webCombinedShare,
	limitTone as webLimitTone,
	partWords as webPartWords,
	resetAtWords as webResetAtWords,
	resetsInWords as webResetsInWords,
	spendWords as webSpendWords,
} from "../../ui/src/panels/usage/usage-words";
import {
	barPercent,
	combinedShare,
	contextNumbers,
	count,
	limitTexts,
	limitTone,
	partLine,
	partWords,
	percentOf,
	providerPauseWords,
	resetAtWords,
	resetsInWords,
	short,
	spendWords,
	wholeChatNumbers,
} from "../qml/usage.mjs";

const webShort = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const numbers = [0, 0.4, 1, 12.34, 999, 999.4, 999.96, 1000, 1049, 1050, 1234, 12_345, 99_949, 99_950, 545_600, 999_949, 999_950, 1_000_000, 14_600_000, 999_960_000, 1_200_000_000, 3.4e12, 2e15];

describe("the usage words, as the web's", () => {
	test("bars and tones", () => {
		for (const p of [Number.NaN, -5, 0, 50, 74.9, 75, 89.9, 90, 100, 130]) {
			expect(barPercent(p)).toBe(webBarPercent(p));
			expect(limitTone(p)).toBe(webLimitTone(p));
		}
	});
	test("when a window resets", () => {
		const now = new Date(2026, 11, 4, 9, 0);
		const clock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
		const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long" });
		const at = (minutes: number) => new Date(now.getTime() + minutes * 60_000).toISOString();
		for (const resetsAt of [null, "not a time", at(-5), at(0), at(1), at(59), at(60), at(125), at(23 * 60 + 59), at(24 * 60), at(25 * 60 + 30), at(9 * 24 * 60)]) {
			expect(resetsInWords(resetsAt, now.getTime())).toBe(webResetsInWords(resetsAt, now));
			expect(resetAtWords(resetsAt, now.getTime(), (ms: number) => clock.format(ms), (ms: number) => weekday.format(ms))).toBe(webResetAtWords(resetsAt, now));
		}
	});
	test("combined accounts, a chat's part, dollars", () => {
		for (const window of [{ accounts: 1, usedAccounts: 0.5 }, { accounts: 2 }, { accounts: 2, usedAccounts: 0.37 }, { accounts: 3, usedAccounts: 3.4 }])
			expect(combinedShare(window)).toEqual(webCombinedShare(window));
		for (const share of [Number.NaN, -1, 0, 0.05, 0.1, 4.24, 4.25, 9.94, 9.95, 15.5, 100]) expect(partWords(share)).toBe(webPartWords(share));
		for (const cost of [Number.NaN, 0, 0.004, 0.005, 0.0149, 3.4, 12.345, 1234.5, 1_234_567.891]) expect(spendWords(cost)).toBe(webSpendWords(cost));
	});
	test("counts and big numbers, as Intl writes them in en-US", () => {
		for (const n of numbers) {
			expect(short(n)).toBe(webShort.format(n));
			expect(count(n)).toBe(n.toLocaleString("en-US"));
		}
		expect(count(0.5)).toBe((0.5).toLocaleString("en-US"));
		expect(count(1234.5678)).toBe((1234.5678).toLocaleString("en-US"));
	});
});

describe("the panel's numbers, as the web's panel lays them out", () => {
	test("the whole chat", () => {
		expect(wholeChatNumbers(undefined)).toEqual({ title: "The whole chat", rows: [], note: "Counting…" });
		expect(wholeChatNumbers({ problem: "omp is busy" }).note).toBe("omp is busy");
		expect(wholeChatNumbers({ chat: null }).note).toBe("omp's statistics hold nothing of this chat yet.");
		const whole = wholeChatNumbers({ chat: { cost: 3.4, requests: 1234, toolCalls: 56, tokens: 14_600_000, subagents: 0, unpriced: 1 } });
		expect(whole.rows).toEqual([
			["Spent", "$3.40", "$3.4000"],
			["omp's replies", "1,234"],
			["Tool calls", "56"],
			["Tokens", "14.6M", "14,600,000"],
		]);
		expect(whole.note).toBe("With its subagents, as omp's statistics count it; 1 reply had no price and are left out.");
	});
	test("in its context now", () => {
		const [now, tokens] = contextNumbers({
			cost: 0,
			premiumRequests: 0,
			userMessages: 3,
			assistantMessages: 12,
			toolCalls: 40,
			tokens: { input: 545_600, cacheRead: 0, cacheWrite: 2048, output: 999 },
		});
		expect(now.rows).toEqual([
			["Your messages", "3"],
			["omp's replies", "12"],
			["Tool calls", "40"],
		]);
		expect(tokens.rows).toEqual([
			["New input", "545.6K", "545,600"],
			["Written to the cache", "2K", "2,048"],
			["Output", "999", "999"],
		]);
	});
	test("a limit bar, a provider's pause, a chat's part, a typed percent", () => {
		const now = Date.UTC(2026, 11, 4, 9, 0);
		const in2h = new Date(now + 125 * 60_000).toISOString();
		expect(limitTexts({ label: "5 hours", usedPercent: 82.4, resetsAt: in2h, accounts: 1 }, now)).toEqual({ percent: 82.4, tone: "warning", percentText: "82% used", below: "resets in 2 h 5 min" });
		expect(limitTexts({ label: "5 hours", usedPercent: 95, resetsAt: in2h, accounts: 2, usedAccounts: 1.2 }, now)).toEqual({ percent: 60, tone: "normal", percentText: "1.20 of 2 used", below: "0.80× quota left · resets in 2 h 5 min for the fullest" });
		expect(limitTexts({ label: "Week", usedPercent: 91, resetsAt: null, accounts: 3 }, now).below).toBe("reset time unknown (the fullest of 3 accounts)");
		expect(providerPauseWords("anthropic", true, 0)).toBe("No chat runs on anthropic now.");
		expect(providerPauseWords("anthropic", true, 1)).toBe("Paused 1 chat.");
		expect(providerPauseWords("anthropic", false, 3)).toBe("Continued 3 chats.");
		const shares = { providers: [{ providerId: "anthropic", chats: [{ threadId: "t1", share: 4.24, cost: 1.5 }] }] };
		expect(partLine("anthropic", shares, "t1")).toBe("This chat used about 4.2% of anthropic's 5-hour window ($1.50).");
		expect(partLine("anthropic", shares, "t2")).toBe("No part of anthropic's 5-hour window counted for this chat yet.");
		expect(partLine("openai", shares, "t1")).toBe("No reading of openai's 5-hour window yet: the part counts from the next one.");
		expect(partLine(null, shares, "t1")).toBe("");
		for (const [typed, value] of [["40", 40], [" 100 ", 100], ["0", null], ["101", null], ["4.5", null], ["", null], ["x", null]] as const) expect(percentOf(typed)).toBe(value);
	});
});
