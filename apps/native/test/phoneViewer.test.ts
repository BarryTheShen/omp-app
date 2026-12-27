/** What each kind of file shows as on the phone (`phoneViewer`), and the pages and rows made of them. */
import { expect, test } from "bun:test";
import "./fakeFiles";
import "./fakeReactNative";
import { readNotebook } from "../../ui/src/panels/files/notebook";
import { drawingPage, htmlPage } from "../src/framed";
import { notebookParts, pngSize } from "../src/notebookParts";

const { jsonOf, phoneViewer } = await import("../src/phoneViewer");

const kindOf = (path: string, mediaType: string, size = 1_000, can: readonly string[] = []) => {
  const client = { hasCapability: (name: string) => can.includes(name) };
  return phoneViewer(client, path, { mediaType, size }).kind;
};
const ALL = ["host.file-pages", "host.file-archives"];

test("a file shows as what it is; what iOS draws itself is not made into pages", () => {
  expect(kindOf("a.csv", "text/csv")).toBe("table");
  expect(kindOf("a.ipynb", "application/x-ipynb+json")).toBe("notebook");
  expect(kindOf("a.json", "application/json")).toBe("json");
  expect(kindOf("a.jsonl", "application/x-ndjson")).toBe("json");
  expect(kindOf("a.svg", "image/svg+xml")).toBe("drawing");
  expect(kindOf("a.png", "image/png")).toBe("image");
  expect(kindOf("a.zip", "application/zip", 9, ALL)).toBe("archive");
  const letter = "application/vnd.oasis.opendocument.text";
  expect(kindOf("a.odt", letter, 9, ALL)).toBe("pages");
  // Plain text under Word's old name stays text.
  expect(kindOf("a.doc", "text/plain", 9, ALL)).toBe("text");
  // An older server makes no pages and lists no archive.
  expect([kindOf("a.odt", letter, 9e6), kindOf("a.zip", "application/zip", 9e6)]).toEqual([
    "other",
    "other",
  ]);
});

test("JSON that cannot be read has no lines, a file of many values has each", () => {
  expect(jsonOf("a.json", "{")).toBeNull();
  expect(jsonOf("a.JSON", '{"a":1}')?.length).toBe(3);
  expect(jsonOf("a.jsonl", '{"a":1}\n{"b":')?.length).toBe(4);
});

test("an HTML file cannot leave its frame, and an SVG runs nothing", () => {
  const html = '<!doctype html><p title="a &quot; b">"</iframe><script>top.x()</script>';
  const page = htmlPage(html);
  const frame = /^([\s\S]*)<iframe sandbox="allow-scripts" srcdoc="([^"]*)"><\/iframe>$/.exec(page);
  // Nothing of it stands outside the attribute, and read back it is the file with the frame's base.
  expect(frame?.[1]).not.toContain("title=");
  expect(frame?.[2]?.replace(/&quot;/g, '"').replace(/&amp;/g, "&")).toBe(
    html.replace("<!doctype html>", '<!doctype html><base href="about:srcdoc">'),
  );
  const drawing = drawingPage('<svg onload="x()"><script>x()</script></svg>');
  expect(drawing).not.toContain("<svg");
  expect(drawing).not.toContain("<script");
});

test("a notebook's rows: code, what it gave, text and its pictures; a chat's widget is its text", () => {
  const png = `iVBORw0KGgoAAAANSUhEUgAAAoAAAAHgCAYAAAA10dzk${"A".repeat(40)}`;
  const notebook = readNotebook(
    JSON.stringify({
      nbformat: 4,
      metadata: { language_info: { name: "python" } },
      cells: [
        {
          cell_type: "markdown",
          source: "# A\n![p](attachment:p.png)\n\n```widget\n<b>1</b>\n```",
          attachments: { "p.png": { "image/png": png } },
        },
        {
          cell_type: "code",
          source: "plot()",
          execution_count: 3,
          outputs: [
            { output_type: "stream", text: ["1\n", "2"] },
            { output_type: "display_data", data: { "image/png": png } },
          ],
        },
        { cell_type: "code", source: "", outputs: [] },
      ],
    }),
  );
  const parts = notebook === null ? [] : notebookParts(notebook);
  expect(parts.map(({ kind }) => kind)).toEqual([
    "markdown",
    "picture",
    "markdown",
    "code",
    "text",
    "picture",
  ]);
  expect(parts[2]).toEqual({ kind: "markdown", text: "\n\n```html\n<b>1</b>\n```" });
  expect(parts[3]).toEqual({ kind: "code", run: 3, text: "```python\nplot()\n```" });
  const picture = parts[1]?.kind === "picture" ? pngSize(parts[1].address) : null;
  expect(picture).toEqual({ width: 640, height: 480 });
  expect(pngSize("data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAYABgAAD")).toBeNull();
});
