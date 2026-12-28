// The window's zoom steps through the web desktop window's levels, the same way.

import { expect, test } from "bun:test";
import { stepZoom as webStep, ZOOM_LEVELS as WEB_LEVELS } from "../../ui/src/desktop/zoom";
import { keptZoom, stepZoom, ZOOM_LEVELS } from "../qml/zoom.mjs";

test("the levels and every step from and between them are the web's", () => {
	expect(ZOOM_LEVELS).toEqual([...WEB_LEVELS]);
	for (const current of [...WEB_LEVELS, 0.3, 0.95, 1.3, 4])
		for (const direction of [1, -1] as const) expect(stepZoom(current, direction)).toBe(webStep(current, direction));
});

test("a kept level counts only when it is one of the levels", () => {
	expect(keptZoom(1.25)).toBe(1.25);
	expect(keptZoom(0)).toBe(1);
	expect(keptZoom(1.3)).toBe(1);
});
