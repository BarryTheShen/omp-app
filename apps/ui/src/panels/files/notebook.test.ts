import { describe, expect, test } from "vitest";
import { fenced, markdownParts, type NotebookOutput, readNotebook } from "./notebook";

const read = (cells: unknown[], metadata: unknown = {}) =>
  readNotebook(JSON.stringify({ nbformat: 4, metadata, cells }));
const outputs = (...given: unknown[]): readonly NotebookOutput[] | undefined =>
  read([{ cell_type: "code", source: "", outputs: given }])?.cells[0]?.outputs;
const result = (data: unknown) => outputs({ output_type: "execute_result", data })?.[0];

describe("a Jupyter notebook", () => {
  test("its cells, their text in lines or in one piece, and the language", () => {
    const notebook = read(
      [
        { cell_type: "markdown", source: ["# One\n", "two"] },
        { cell_type: "code", source: "1 + 1", execution_count: 3, outputs: [] },
        { cell_type: "raw", source: "raw" },
        "no cell",
      ],
      { language_info: { name: "python" } },
    );
    expect(notebook?.language).toBe("python");
    expect(notebook?.cells.map(({ kind, source, run }) => [kind, source, run])).toEqual([
      ["markdown", "# One\ntwo", null],
      ["code", "1 + 1", 3],
      ["raw", "raw", null],
    ]);
  });

  test("other text is no notebook", () => {
    for (const text of ["", "{", "[]", '{"worksheets":[]}', '{"cells":{}}'])
      expect(readNotebook(text)).toBeNull();
  });

  test("what was printed is one text, as a terminal shows it in the end", () => {
    const print = (text: unknown, name = "stdout") => ({ output_type: "stream", name, text });
    expect(
      outputs(
        print(["10%\r50%", "\r100%\n"], "stderr"),
        print("\u001b[31mred\u001b[0m\r\nlast\r"),
        { output_type: "error", ename: "E", evalue: "v", traceback: ["\u001b[1mE\u001b[0m", "v"] },
        print("after"),
      ),
    ).toEqual([
      { kind: "text", text: "100%\nred\nlast\r" },
      { kind: "error", text: "E\nv" },
      { kind: "text", text: "after" },
    ]);
    // One line of many megabytes is read at once.
    expect(outputs(print("x".repeat(5_000_000)))).toHaveLength(1);
  });

  test("the best type that shows without a program", () => {
    const png = { "image/png": "aGk=\n", "text/plain": "<Figure>" };
    expect(result(png)).toEqual({ kind: "picture", address: "data:image/png;base64,aGk=" });
    expect(result({ "text/html": ["<table>", "<td>1</table>"], ...png })).toEqual({
      kind: "html",
      text: "<table><td>1</table>",
    });
    const chart = '<style>a{}</style><div id="c"></div><script>draw("c")</script>';
    expect(result({ "text/html": chart, ...png })).toMatchObject({ kind: "picture" });
    expect(result({ "text/html": chart, "text/plain": "x" })).toEqual({ kind: "program" });
    expect(result({ "application/vnd.plotly.v1+json": {} })).toEqual({ kind: "program" });
    expect(result({ "text/latex": "$x$", "text/plain": "x" })).toEqual({
      kind: "markdown",
      text: "$x$",
    });
    expect(result({ "image/svg+xml": "<svg>#</svg>" })).toEqual({
      kind: "picture",
      address: "data:image/svg+xml,%3Csvg%3E%23%3C%2Fsvg%3E",
    });
    // What Colab adds to a plain text says nothing about how it is shown.
    const colab = { "application/vnd.google.colaboratory.intrinsic+json": {}, "text/plain": "'a'" };
    expect(result(colab)).toEqual({ kind: "text", text: "'a'" });
    expect(result({})).toBeUndefined();
  });

  test("a Markdown cell's own pictures are drawn from the file; others stay as they are written", () => {
    const cell = read([
      {
        cell_type: "markdown",
        source:
          "a ![one](attachment:my%20plot.png) b ![x](https://a.example/b.png) ![gone](attachment:no.png) ![d](data:image/gif;base64,AA==)",
        attachments: { "my plot.png": { "image/png": "aGk=" } },
      },
    ])?.cells[0];
    expect(cell && markdownParts(cell)).toEqual([
      { kind: "text", text: "a " },
      { kind: "picture", address: "data:image/png;base64,aGk=", alt: "one" },
      {
        kind: "text",
        text: " b ![x](https://a.example/b.png) ![gone](attachment:no.png) ",
      },
      { kind: "picture", address: "data:image/gif;base64,AA==", alt: "d" },
    ]);
  });

  test("code never ends its own fence, nor does a language's name", () => {
    expect(fenced("a\n````\nb", "python")).toBe("`````python\na\n````\nb\n`````");
    expect(fenced("a", "c++")).toBe("```c++\na\n```");
    expect(fenced("a", "x\n```widget")).toBe("```\na\n```");
  });
});
