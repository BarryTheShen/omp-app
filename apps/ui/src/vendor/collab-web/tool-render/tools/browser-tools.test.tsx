import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { resolveToolRenderer } from "../registry";
import { browserLine } from "../util";

test("a call of the browser's tools is said in words", () => {
	expect(browserLine("browser_open", { url: "https://shop.example/tea" })).toBe("https://shop.example/tea");
	expect(browserLine("browser_look", { tab: "t2", as: "picture" })).toBe("t2 picture");
	expect(browserLine("browser_script", { code: "return document.title" })).toBe("return document.title");
	expect(browserLine("browser_tabs", { close: ["t1", "t2"] })).toBe("close t1, t2");
	expect(browserLine("browser_tabs", { use: "u3" })).toBe("use u3");
	expect(browserLine("browser_tabs", {})).toBe("");
	expect(
		browserLine("browser_do", {
			steps: [
				{ do: "type", on: "e3", text: "green tea" },
				{ do: "press", text: "Enter" },
				{ do: "wait_for", on: "text=Your order", seconds: 5 },
				{ do: "upload", on: "#files", files: ["/home/a/list.txt"] },
			],
		}),
	).toBe("type “green tea” into e3 · press “Enter” · wait for “Your order” 5 s · upload list.txt to #files");
});

test("its card has the steps one under another, the picture and what the page held", () => {
	const { Summary, Body } = resolveToolRenderer("browser_do");
	if (!Summary || !Body) throw new Error("no card");
	const args = { steps: [{ do: "click", on: "text=Buy" }, { do: "click", on: "e9" }] };
	const result = {
		content: [
			{ type: "text" as const, text: "Tab t1" },
			{ type: "image" as const, data: "AA==", mimeType: "image/jpeg" },
		],
	};
	expect(renderToStaticMarkup(<Summary name="browser_do" args={args} result={result} />)).toContain(
		"click “Buy” · click e9",
	);
	const body = renderToStaticMarkup(<Body name="browser_do" args={args} result={result} />);
	expect(body.indexOf("click “Buy”")).toBeLessThan(body.indexOf("click e9"));
	expect(body).toContain("data:image/jpeg;base64,AA==");
	expect(body).toContain("Tab t1");
});
