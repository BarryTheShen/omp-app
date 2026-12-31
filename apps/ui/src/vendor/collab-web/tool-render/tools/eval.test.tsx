import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import { FileLinkContext } from "../../components/transcript/Markdown";
import type { ToolResultLike } from "../types";
import { evalRenderer } from "./eval";

const { Body } = evalRenderer;
if (!Body) throw new Error("the eval renderer has no body");

const args = { language: "js", code: 'await media.video.gen("a teapot")' };
const cells = [{ index: 0, title: "", code: args.code, language: "js", output: "Saved 1 file(s)", status: "complete" }];

const card = (content: ToolResultLike["content"], details: object, open?: (href: string) => void): string =>
	renderToStaticMarkup(
		<FileLinkContext value={open ?? null}>
			<Body name="eval" args={args} result={{ content, details: { cells, ...details } }} />
		</FileLinkContext>,
	);

describe("eval card: what the cells made", () => {
	test("a picture shows as itself, under the cell", () => {
		const html = card([{ type: "image", data: "aGk=", mimeType: "image/png" }], {});
		expect(html).toContain('src="data:image/png;base64,aGk="');
		expect(html.indexOf("Saved 1 file(s)")).toBeLessThan(html.indexOf("<img"));
	});

	test("a film, a sound and a model are named, each as something to open where files open", () => {
		const mediaPaths = ["/work/teapot.mp4", "/work/voice.wav", "/work/teapot.glb"];
		const html = card([], { mediaPaths }, () => {});
		for (const path of mediaPaths) expect(html).toMatch(new RegExp(`<button[^>]*><span class="tv-path">${path}</span></button>`));
		const plain = card([], { mediaPaths });
		expect(plain).toContain("/work/teapot.mp4");
		expect(plain).not.toContain("tv-open");
	});

	test("nothing is named where nothing was saved, or where the list is not one of paths", () => {
		expect(card([], {})).not.toContain("saved");
		expect(card([], { mediaPaths: [{ path: "/work/a.mp4" }, 3] })).not.toContain("tv-path");
	});
});
