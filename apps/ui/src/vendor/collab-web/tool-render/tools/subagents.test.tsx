import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { resolveToolRenderer } from "../registry";

test("a word to a subagent of a pi chat is said in its row, with the subagent's name", () => {
	const head = (name: string, args: Record<string, unknown>): string => {
		const { Summary } = resolveToolRenderer(name);
		if (!Summary) throw new Error("no row");
		return renderToStaticMarkup(<Summary name={name} args={args} />);
	};
	const told = { id: "LookAround", message: "and look\nup" };
	expect(head("subagent_tell", told)).toBe("<span>LookAround · and look up</span>");
	expect(head("subagent_stop", { id: "LookAround" })).toBe("<span>LookAround</span>");
});
