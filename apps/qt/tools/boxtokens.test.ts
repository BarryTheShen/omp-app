import { describe, expect, test } from "bun:test";
import * as web from "../../ui/src/chat/boxTokens";
import * as qt from "../qml/boxtokens.mjs";

// The desktop app's boxes keep a pointer whole by the web app's rules: the same result for the same edits.

function random(seed: number): () => number {
	let state = seed;
	return () => {
		state = (state * 1103515245 + 12345) % 2147483648;
		return state / 2147483648;
	};
}

const KNOWN = ["@Birthday menu", "@src/app.ts", "@日程"];
const PIECES = [
	"[Image #1, 2313x105]",
	"[Image #2]",
	"$$APIKEY_2XUBD7NWOZ1U:L$$",
	...KNOWN,
	" ",
	" ",
	"\n",
	"look at",
	"menus",
	"s",
	"это",
	"计划",
	"[Image #0]",
	"$$short$$",
];

describe("a box's pointers", () => {
	const next = random(7);
	const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)] as T;
	const at = (most: number): number => Math.floor(next() * (most + 1));
	const texts = Array.from({ length: 400 }, () =>
		Array.from({ length: 1 + at(7) }, () => pick(PIECES)).join(pick(["", " "])),
	);

	test("are found where the web finds them", () => {
		for (const text of texts) expect(qt.tokensIn(text, KNOWN)).toEqual(web.tokensIn(text, KNOWN));
	});

	test("stay whole in every edit, and off the caret and the selection, as on the web", () => {
		for (const before of texts) {
			const [one, two] = [at(before.length), at(before.length)];
			const [from, to] = [Math.min(one, two), Math.max(one, two)];
			for (const [start, end] of [
				[from, to],
				[from, from],
				[from, Math.min(before.length, from + 1)],
			] as const) {
				const typed = pick(["", "x", "a b", "\n"]);
				const after = before.slice(0, start) + typed + before.slice(end);
				const caret = start + typed.length;
				const tokens = web.tokensIn(before, KNOWN);
				const kept = web.keepWhole(before, after, caret, tokens);
				expect(qt.keepWhole(before, after, caret, tokens)).toEqual(kept);
				if (kept !== null) {
					const { at: place, removed, put } = qt.changeTo(after, kept.text);
					expect(after.slice(0, place) + put + after.slice(place + removed)).toBe(kept.text);
				}
				for (const previous of [null, 0, before.length])
					expect(qt.snapSelection(start, end, tokens, previous)).toEqual(
						web.snapSelection(start, end, tokens, previous),
					);
			}
		}
	});
});
