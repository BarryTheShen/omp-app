// The Ports panel's pieces (`qml/ports.mjs`) against the web app's: `fmtDuration` itself, and the groups and words of
// `panels/ports/PortsPanel.tsx` for the same lists.
import { describe, expect, test } from "bun:test";
import { fmtDuration as webDuration } from "../../ui/src/vendor/collab-web/lib/format";
import { addressNote, endedWords, fmtDuration, groupsOf, listProblem, openedWords, programWords, runningWords } from "../qml/ports.mjs";

const service = (port: number, extra: Record<string, unknown> = {}) => ({
	port,
	address: "127.0.0.1",
	program: "node",
	command: "node server.js",
	startedAt: 1_000,
	threadId: null,
	neverShare: false,
	...extra,
});
const share = (id: string, extra: Record<string, unknown>) => ({
	id,
	kind: "service",
	port: null,
	folder: null,
	path: null,
	url: `https://share-${id}.example`,
	automatic: false,
	threadId: null,
	createdAt: 1,
	lastUsedAt: 1,
	openedBy: [],
	...extra,
});

describe("the Ports panel, as the web's", () => {
	test("how long, as fmtDuration", () => {
		for (const ms of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0, 0.4, 999.4, 999.6, 1_000, 12_345, 59_949, 59_950, 60_000, 187_000, 3_599_499, 3_599_500, 3_600_000, 7_500_000, 90_000_000])
			expect(fmtDuration(ms)).toBe(webDuration(ms));
	});
	test("the groups: the chats' and shared services first, the others folded, then pages", () => {
		const list = {
			services: [service(3000, { threadId: "t1" }), service(4000), service(5000), service(6000, { program: null, startedAt: null })],
			shares: [share("a", { port: 5000 }), share("p", { kind: "page", folder: "/f", path: "site/index.html" }), share("b", { port: 9999 })],
			address: "100.64.0.1",
		};
		const groups = groupsOf(list);
		expect(groups.ours.map((s: { port: number }) => s.port)).toEqual([3000, 5000]);
		expect(groups.others.map((s: { port: number }) => s.port)).toEqual([4000, 6000]);
		expect(groups.pages.map((s: { id: string }) => s.id)).toEqual(["p"]);
		expect(programWords(list.services[3])).toBe("another user's program");
		expect(runningWords(list.services[3], 5_000)).toBe("");
		expect(runningWords(list.services[0], 188_000)).toBe("running 3m07s");
	});
	test("the words", () => {
		expect(addressNote({ address: null })).toBe("This machine has no address for shares, so nothing can be shared.");
		expect(addressNote({ address: "x" })).toBe("Shared services and pages open only on devices paired with the app, each at an address of its own.");
		expect(listProblem("not_found", "x")).toBe("This server can't share pages yet: it needs the app's next update.");
		expect(listProblem("invalid_args", "x")).toBe("This server can't share pages yet: it needs the app's next update.");
		expect(listProblem("internal", "boom")).toBe("Could not list the services: boom");
		expect(openedWords(share("a", {}))).toBe("Not opened yet.");
		expect(openedWords(share("a", { automatic: true, openedBy: ["this computer", "iPhone"] }))).toBe("Shared by itself. Opened on this computer, iPhone.");
		expect(endedWords(share("a", {}))).toBe("This share ended: the service stopped.");
		expect(endedWords(share("a", { kind: "page" }))).toBe("This share ended.");
	});
});
