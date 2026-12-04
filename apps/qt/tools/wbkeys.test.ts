// Workbench's keys in the Qt app act as the web app's: the same action for every press, and Qt's key events read as the
// web's presses.

import { describe, expect, test } from "bun:test";
import * as web from "../../ui/src/panels/workbench/keys";
import { listAction, pressOf, threadAction } from "../qml/wbkeys.mjs";

const KEYS: readonly { key: string; code: string }[] = [
	{ key: "ArrowDown", code: "ArrowDown" },
	{ key: "ArrowUp", code: "ArrowUp" },
	{ key: "/", code: "Slash" },
	{ key: "j", code: "KeyJ" },
	{ key: "k", code: "KeyK" },
	{ key: "r", code: "KeyR" },
	{ key: "n", code: "KeyN" },
	{ key: "c", code: "KeyC" },
	{ key: "x", code: "KeyX" },
];

function* presses(): Generator<web.KeyPress> {
	for (const { key, code } of KEYS)
		for (let mask = 0; mask < 64; mask++)
			yield {
				key,
				code,
				altKey: (mask & 1) !== 0,
				ctrlKey: (mask & 2) !== 0,
				metaKey: (mask & 4) !== 0,
				shiftKey: (mask & 8) !== 0,
				typing: (mask & 16) !== 0,
				inSearch: (mask & 32) !== 0,
			};
}

describe("Workbench keys", () => {
	test("every press does what it does on the web, in the list and in a thread", () => {
		for (const press of presses()) {
			expect({ press, action: listAction(press) }).toEqual({ press, action: web.listAction(press) });
			expect({ press, action: threadAction(press) }).toEqual({ press, action: web.threadAction(press) });
		}
	});

	test("Qt key events read as the web's presses", () => {
		const ALT = 0x08000000;
		const SHIFT = 0x02000000;
		expect(listAction(pressOf(0x01000015, "", 0, false, false))).toBe("next");
		expect(listAction(pressOf(0x01000013, "", 0, true, true))).toBe("previous");
		expect(listAction(pressOf(0x01000015, "", 0, true, false))).toBeNull();
		expect(listAction(pressOf(0x4a, "j", 0, false, false))).toBe("next");
		expect(listAction(pressOf(0x4b, "k", 0, false, false))).toBe("previous");
		expect(listAction(pressOf(0x2f, "/", 0, false, false))).toBe("search");
		expect(listAction(pressOf(0x2f, "/", 0, true, true))).toBeNull();
		expect(listAction(pressOf(0x4e, "", ALT, true, false))).toBe("new");
		expect(listAction(pressOf(0x4e, "N", ALT | SHIFT, false, false))).toBeNull();
		expect(threadAction(pressOf(0x43, "", ALT, true, false))).toBe("toggle");
		expect(threadAction(pressOf(0x52, "r", 0, false, false))).toBe("reply");
		expect(threadAction(pressOf(0x52, "r", 0, true, false))).toBeNull();
	});
});
