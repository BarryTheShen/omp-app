// The keys (`qml/keys.mjs`) against the web app's own table (`keys/table.ts`): the same bindings, the same keycaps, Qt
// sequences that are the web's keys, and no two available bindings sharing a key where both act.
import { describe, expect, test } from "bun:test";
import {
	BINDINGS as WEB,
	collisions,
	chords as webChords,
	keycap as webKeycap,
} from "../../ui/src/keys/table";
import { available, BINDINGS, chords, keycap, qtSequence, qtSequences, sheet } from "../qml/keys.mjs";

describe("the table", () => {
	test("has every web binding with its group, scope, keys, label and window flags, in the web's order", () => {
		expect(
			BINDINGS.map((binding: Record<string, unknown>) => ({
				id: binding.id,
				group: binding.group,
				scope: binding.scope,
				hotkey: binding.hotkey,
				label: binding.label,
				desktopOnly: binding.desktopOnly,
				appWindowOnly: binding.appWindowOnly,
			})),
		).toEqual(
			WEB.map((binding) => ({
				id: binding.id,
				group: binding.group,
				scope: binding.scope,
				hotkey: binding.hotkey,
				label: binding.label,
				desktopOnly: binding.desktopOnly,
				appWindowOnly: binding.appWindowOnly,
			})),
		);
	});

	test("reads each binding's alternatives and keycap as the web's desktop window does", () => {
		for (const binding of WEB) {
			expect(chords(binding.hotkey)).toEqual([...webChords(binding)]);
			expect(keycap(binding.hotkey)).toBe(webKeycap(binding, false, false));
		}
	});

	test("no two available bindings share a key where both act", () => {
		expect(collisions(WEB.filter((binding) => available(binding.id)))).toEqual([]);
	});
});

describe("Qt sequences", () => {
	test("modifiers in Qt's names and order, letters and digits as they are", () => {
		expect(qtSequence("ctrl+shift+o")).toBe("Ctrl+Shift+O");
		expect(qtSequence("shift+ctrl+o")).toBe("Ctrl+Shift+O");
		expect(qtSequence("meta+ctrl+left")).toBe("Meta+Ctrl+Left");
		expect(qtSequence("ctrl+1")).toBe("Ctrl+1");
		expect(qtSequence("alt+up")).toBe("Alt+Up");
	});

	test("named keys as Qt writes them", () => {
		expect(qtSequence("enter")).toBe("Return");
		expect(qtSequence("ctrl+shift+enter")).toBe("Ctrl+Shift+Return");
		expect(qtSequence("escape")).toBe("Esc");
		expect(qtSequence("shift+tab")).toBe("Shift+Tab");
		expect(qtSequence("ctrl+pagedown")).toBe("Ctrl+PgDown");
		expect(qtSequence("ctrl+pageup")).toBe("Ctrl+PgUp");
		expect(qtSequence("ctrl+shift+space")).toBe("Ctrl+Shift+Space");
		expect(qtSequence("ctrl+shift+f8")).toBe("Ctrl+Shift+F8");
		expect(qtSequence("meta+ctrl+bracketleft")).toBe("Meta+Ctrl+[");
		expect(qtSequence("ctrl+shift+period")).toBe("Ctrl+Shift+.");
		expect(qtSequence("ctrl+comma")).toBe("Ctrl+,");
		expect(qtSequence("ctrl+slash")).toBe("Ctrl+/");
		expect(qtSequence("slash")).toBe("/");
		expect(qtSequence("ctrl+minus")).toBe("Ctrl+-");
	});

	test("Shift with = is the + key; the keypad's add and subtract are Qt's Num keys", () => {
		expect(qtSequence("ctrl+equal")).toBe("Ctrl+=");
		expect(qtSequence("ctrl+shift+equal")).toBe("Ctrl++");
		expect(qtSequence("ctrl+add")).toBe("Ctrl+Num++");
		expect(qtSequence("ctrl+subtract")).toBe("Ctrl+Num+-");
	});

	test("every alternative of a binding", () => {
		expect(qtSequences("ctrl+tab, ctrl+pagedown, ctrl+shift+right")).toEqual([
			"Ctrl+Tab",
			"Ctrl+PgDown",
			"Ctrl+Shift+Right",
		]);
	});

	test("the keys sheet lists every available binding once, by group in the web sheet's order, a keycap per alternative", () => {
		const groups = sheet();
		const order = ["Windows", "Workspaces", "Message box", "Transcript", "Workbench", "App"];
		const listed = groups.flatMap((group: { rows: { id: string }[] }) => group.rows.map((row) => row.id));
		expect(listed.slice().sort()).toEqual(BINDINGS.filter((each: { id: string }) => available(each.id)).map((each: { id: string }) => each.id).sort());
		const at = groups.map((group: { group: string }) => order.indexOf(group.group));
		expect(at).toEqual(at.slice().sort((a: number, b: number) => a - b));
		expect(at.includes(-1)).toBe(false);
		const palette = groups.flatMap((group: { rows: { id: string; caps: string[] }[] }) => group.rows).find((row: { id: string }) => row.id === "palette");
		expect(palette?.caps).toEqual(webChords(WEB.find((each) => each.id === "palette")!).map((chord) => webKeycap({ hotkey: chord })));
	});
});
