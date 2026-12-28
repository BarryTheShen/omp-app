// The Settings page's model reads omp's settings as the web page's does (`apps/ui/src/settings/model.ts`), over the
// same settings list, which this app ships as its own copy (`data/omp-settings.json`, built in).

import { describe, expect, test } from "bun:test";
import type { ConfigEntry } from "@omp-app/contracts";
import {
	SECRET_MAX_LENGTH,
	SECRET_MIN_LENGTH,
	SecretAddArgs,
} from "../../../packages/contracts/src/ports/A1/secret-store";
import type { SettingDef, SettingsData } from "../../ui/src/settings/data";
import * as web from "../../ui/src/settings/model";
import data from "../../ui/src/settings/omp-settings.json";
import { OMP } from "../qml/omp.mjs";
import * as qt from "../qml/settings.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";

test("this app's settings list is the web app's, byte for byte (copy apps/ui/src/settings/omp-settings.json when it is not)", () => {
	const of = (path: string) => readFileSync(join(import.meta.dir, path), "utf8");
	expect(of("../data/omp-settings.json")).toBe(of("../../ui/src/settings/omp-settings.json"));
});

const settings = (data as SettingsData).settings;
const byKey = new Map(settings.map((def) => [def.key, def]));
const def = (key: string): SettingDef => {
	const found = byKey.get(key);
	if (found === undefined) throw new Error(`no setting ${key}`);
	return found;
};

/** Entries of every kind: every folder's file, this folder's, a variable, omp's default only, secrets set and not. */
const ENTRIES: ConfigEntry[] = [
	{ key: "advisor.enabled", secret: false, value: true, source: "global", overrides: [] },
	{ key: "memory.backend", secret: false, value: "hindsight", source: "project", overrides: ["global"] },
	{ key: "defaultThinkingLevel", secret: false, value: "auto", source: "global", overrides: [] },
	{ key: "plan.enabled", secret: false, value: true, source: "global", overrides: [] },
	{ key: "contextFiles.extra", secret: false, value: ["NOTES.md"], source: "project", overrides: [] },
	{ key: "tools.restrictedFolders", secret: false, value: ["/srv"], source: "global", overrides: [] },
	{ key: "retry.maxRetries", secret: false, value: null, source: "global", overrides: [] },
	{ key: "compaction.enabled", secret: false, value: false, source: "env", overrides: ["global"], overriddenBy: "X" },
];
const secretKey = settings.find((one) => one.secret === true)?.key;
if (secretKey !== undefined) ENTRIES.push({ key: secretKey, secret: true, isSet: true, source: "global", overrides: [] });
const webEntries = new Map(ENTRIES.map((entry) => [entry.key, entry]));
const qtEntries = Object.fromEntries(ENTRIES.map((entry) => [entry.key, entry]));

describe("the Settings page's model", () => {
	test("every setting's value in force and its words are the web's", () => {
		for (const one of settings) {
			expect(qt.inForce(one, qtEntries)).toEqual(web.inForce(one, webEntries));
			expect(qt.valueText(one, one.default)).toBe(web.valueText(one, one.default));
			expect(qt.valueText(one, web.inForce(one, webEntries))).toBe(web.valueText(one, web.inForce(one, webEntries)));
		}
		expect(qt.valueText(def("retry.maxRetries"), [])).toBe("none");
	});

	test("what is changed in each scope's file is the web's, for every kind of entry", () => {
		for (const entry of [...ENTRIES, undefined])
			for (const layer of ["global", "project"] as const)
				expect(qt.changedHere(entry, layer)).toBe(web.changedHere(entry, layer));
		for (const tab of (data as SettingsData).tabs)
			for (const layer of ["global", "project"] as const)
				expect(qt.changedIn(settings, tab.id, qtEntries, layer)).toBe(
					settings.filter((one) => one.tab === tab.id && web.changedHere(webEntries.get(one.key), layer)).length,
				);
	});

	test("the settings omp shows now are the web's, with and without the entries that open its conditions", () => {
		const read = (entries: typeof webEntries) => (key: string) => {
			const found = byKey.get(key);
			if (found !== undefined) return web.inForce(found, entries);
			const entry = entries.get(key);
			return entry === undefined || entry.secret ? undefined : entry.value;
		};
		for (const [webSet, qtSet] of [
			[webEntries, qtEntries],
			[new Map<string, ConfigEntry>(), {}],
		] as const) {
			const expected = settings.filter((one) => web.shown(one, read(webSet), webSet)).map((one) => one.key);
			expect(qt.visible(settings, qtSet).map((one: SettingDef) => one.key)).toEqual(expected);
		}
	});

	test("each tab's sections, the choices, and what a search finds are the web's", () => {
		for (const tab of (data as SettingsData).tabs) {
			const defs = settings.filter((one) => one.tab === tab.id);
			expect(qt.sections(tab, defs)).toEqual(web.sections(tab, defs));
		}
		for (const one of settings) {
			expect(qt.choicesOf(one)).toEqual(web.choicesOf(one));
			expect(qt.segmented(qt.choicesOf(one))).toBe(web.segmented(web.choicesOf(one)));
			expect(qt.roomy(one)).toBe(web.roomy(one));
			expect(qt.onOff(one)).toBe(web.onOff(one));
			expect(qt.codeParts(one.description)).toEqual([...web.codeParts(one.description)]);
			for (const query of ["model", "retry", "thinking", "zzz-none"]) expect(qt.matches(one, query)).toBe(web.matches(one, query));
		}
	});

	test("each setting gets the web's control", () => {
		const control = (one: SettingDef): string => {
			if (one.secret) return "secret";
			if (one.type === "boolean") return "switch";
			if (one.type === "enum") return web.onOff(one) ? "switch" : "choice";
			if (one.type === "number" || one.type === "string")
				return web.choicesOf(one).length > 0 ? "choice" : one.type === "number" ? "number" : "text";
			if (one.type === "array" && one.key !== "bash.patterns") return web.choicesOf(one).length > 0 ? "members" : "lines";
			return "table";
		};
		for (const one of settings) expect(qt.controlOf(one, one.default)).toBe(control(one));
		// What rows or lines cannot show stays JSON.
		const named = (key: string) => settings.find((one) => one.key === key);
		expect(qt.controlOf(named("tools.approval"), { bash: { ask: true } })).toBe("json");
		expect(qt.controlOf(named("tools.restrictedFolders"), [{ a: 1 }])).toBe("json");
	});

	test("a list's members show the chosen ones first where the order matters, and move and toggle as the web's", () => {
		const ordered = settings.find((one) => one.ordered === true && web.choicesOf(one).length > 1);
		if (ordered === undefined) throw new Error("omp has no ordered list with choices");
		const [first, second] = web.choicesOf(ordered);
		const value = [second?.value, first?.value];
		const rows = qt.memberRows(ordered, value);
		expect(rows.slice(0, 2).map((row: { value: string }) => row.value)).toEqual(value);
		expect(rows.every((row: { on: boolean }, index: number) => row.on === index < 2)).toBe(true);
		expect(qt.moved(value, 1, -1)).toEqual([first?.value, second?.value]);
		expect(qt.toggled(value, "extra", true)).toEqual([...value, "extra"]);
		expect(qt.toggled(value, String(first?.value), false)).toEqual([second?.value]);
	});

	test("a JSON field saves the right kind of JSON, says what is wrong otherwise, and an empty one takes the setting out", () => {
		const record = settings.find((one) => one.type === "record");
		const list = { ...def("retry.maxRetries"), type: "array" } as SettingDef;
		if (record === undefined) throw new Error("omp has no record setting");
		expect(qt.jsonWrite(record, '{"a": 1}', "")).toEqual({ value: { a: 1 } });
		expect(qt.jsonWrite(record, "{", "")).toEqual({ wrong: "This is not valid JSON." });
		expect(qt.jsonWrite(record, "[1]", "")).toEqual({ wrong: 'Type a JSON object, like {"name": 1}.' });
		expect(qt.jsonWrite(list, '{"a": 1}', "")).toEqual({ wrong: 'Type a JSON list, like ["a", "b"].' });
		expect(qt.jsonWrite(record, " ", '{"a": 1}')).toEqual({ unset: true });
		expect(qt.jsonWrite(record, '{"a": 1}\n', '{"a": 1}')).toEqual({ same: true });
		expect(qt.linesOf(" a \n\n b\n")).toEqual(["a", "b"]);
		expect(qt.linesText(["a", "b"])).toBe("a\nb");
		expect(qt.jsonText({ a: 1 })).toBe('{\n  "a": 1\n}');
	});

	test("a text or number field and a choice save as the web's: emptied takes omp's default again, a number's choice is a number", () => {
		expect(qt.textWrite("5", "5", true)).toEqual({ same: true });
		expect(qt.textWrite(" ", "5", true)).toEqual({ unset: true });
		expect(qt.textWrite(" 7 ", "5", true)).toEqual({ value: 7 });
		expect(qt.textWrite("seven", "5", true)).toEqual({ wrong: "Type a number." });
		expect(qt.textWrite("hello", "", false)).toEqual({ value: "hello" });
		expect(qt.fieldText(undefined)).toBe("");
		expect(qt.fieldText(3)).toBe("3");
		const numberChoice = settings.find((one) => one.type === "number" && web.choicesOf(one).length > 1);
		if (numberChoice === undefined) throw new Error("omp has no number setting with choices");
		const [first, second] = web.choicesOf(numberChoice);
		expect(qt.choiceWrite(numberChoice, String(second?.value), Number(first?.value))).toEqual({ value: Number(second?.value) });
		expect(qt.choiceWrite(numberChoice, String(first?.value), Number(first?.value))).toEqual({ same: true });
		expect(qt.choiceWrite(def("defaultThinkingLevel"), "high", "auto")).toEqual({ value: "high" });
	});

	test("omp's own -1 of a number is its choice Default, shown and saved", () => {
		for (const key of ["compaction.thresholdPercent", "compaction.thresholdTokens"]) {
			const limit = def(key);
			expect(qt.choiceWrite(limit, "default", 80)).toEqual({ value: -1 });
			expect(qt.choiceWrite(limit, "default", -1)).toEqual({ same: true });
			expect(qt.choiceNow(limit, -1)).toBe(web.choiceNow(limit, -1));
			expect(qt.valueText(limit, -1)).toBe("Default");
		}
	});

	test("a setting that is on or off in words is a switch that saves those words", () => {
		const words = settings.find((one) => web.onOff(one));
		if (words === undefined) throw new Error("omp has no setting that is on or off in words");
		expect([qt.switchedOn("on"), qt.switchedOn("off"), qt.switchedOn(true)]).toEqual([true, false, true]);
		expect([qt.switchValue(words, true), qt.switchValue(words, false)]).toEqual(["on", "off"]);
		expect(qt.switchValue(def("compaction.enabled"), true)).toBe(true);
	});

	test("what only omp's terminal reads is apart, under the web's words", () => {
		const { here, terminal } = qt.forTerminal(settings);
		expect({ here, terminal }).toEqual(web.forTerminal(settings) as never);
		expect(terminal.length).toBeGreaterThan(100);
		expect(qt.TERMINAL_FOLD).toEqual(web.TERMINAL_FOLD);
	});

	test("the sign-in's words are the web's SignIn.tsx's, and its lists and question are found as there", () => {
		const web = readFileSync(join(import.meta.dir, "../../ui/src/settings/SignIn.tsx"), "utf8")
			// biome-ignore lint/suspicious/noTemplateCurlyInString: a template as the web's code has it.
			.replaceAll("${OMP}", OMP);
		for (const source of [{ kind: "env" }, { kind: "config" }, { kind: "runtime" }])
			expect(web).toContain(qt.sourceWords(source));
		const named = qt.sourceWords({ kind: "env", envVar: "ANTHROPIC_API_KEY" });
		expect(named).toBe("Signed in through the environment variable ANTHROPIC_API_KEY: unset it to sign out.");
		expect(web).toContain("`Signed in through the environment variable ${source.envVar}: unset it to sign out.`");
		const providers = [
			{ id: "a", name: "A", authenticated: true, available: true },
			{ id: "b", name: "B", authenticated: false, available: true },
			{ id: "c", name: "C", authenticated: true, available: false },
		];
		const lists = qt.signInLists(providers);
		expect(lists.signedIn.map((one: { id: string }) => one.id)).toEqual(["a", "c"]);
		expect(lists.choices.map((one: { id: string }) => one.id)).toEqual(["a", "b"]);
		expect(qt.accountNotes({ accounts: [] })).toEqual(["Signed in."]);
		expect(qt.accountNotes({ accounts: [], otherSource: { kind: "config" } })).toEqual([qt.sourceWords({ kind: "config" })]);
		expect(qt.accountNotes({ accounts: [{}], otherSource: { kind: "runtime" } })).toEqual([qt.sourceWords({ kind: "runtime" })]);
		expect(qt.accountNotes({ accounts: [{}] })).toEqual([]);
		const question = { id: "q", method: "ui.input", params: { signIn: { url: "u", name: "A" } } };
		expect(qt.signInQuestion([{ id: "x", method: "ui.confirm", params: {} }, question])).toBe(question);
		expect(qt.signInQuestion([{ id: "x", method: "ui.input", params: {} }])).toBeUndefined();
	});

	test("a new secret is refused for what the contract refuses, in its words, and the list's other entries are counted", () => {
		expect([qt.SECRET_MIN_LENGTH, qt.SECRET_MAX_LENGTH]).toEqual([SECRET_MIN_LENGTH, SECRET_MAX_LENGTH]);
		const cases: [string, string][] = [
			["API_KEY", "abcdefgh"],
			["  api.key-2  ", "x".repeat(SECRET_MAX_LENGTH)],
			["_KEY", "abcdefgh"],
			["MY KEY", "abcdefgh"],
			["K".repeat(qt.SECRET_NAME_MAX + 1), "abcdefgh"],
			["API_KEY", "short"],
			["API_KEY", "x".repeat(SECRET_MAX_LENGTH + 1)],
		];
		for (const [name, value] of cases) {
			const contract = SecretAddArgs.safeParse({ name: name.trim(), value });
			const said = qt.secretProblem(name, value);
			expect(said === "").toBe(contract.success);
			// Where the contract has words of its own, the dialog says the same.
			const words = contract.success ? "" : (contract.error.issues[0]?.message ?? "");
			if (!contract.success && !/^Too (big|small)/.test(words)) expect(said).toBe(words);
		}
		expect(qt.secretProblem("K".repeat(65), "abcdefgh")).toBe("A secret's name can have up to 64 characters.");
		expect(qt.otherSecretsWords({ others: 0, path: "/a/secrets.yml" })).toBe("");
		expect(qt.otherSecretsWords({ others: 1, path: "/a/secrets.yml" })).toBe(
			"1 more entry of /a/secrets.yml is not listed: patterns, or secrets written there without a name.",
		);
		expect(qt.otherSecretsWords({ others: 3, path: "/a/secrets.yml" })).toContain("3 more entries of /a/secrets.yml are not listed");
	});
});
