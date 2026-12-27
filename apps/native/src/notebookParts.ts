/** A notebook as the rows of the phone's list (`NotebookPane`): one for each cell's text and for each of its outputs. */
import { fenced, markdownParts, type Notebook } from "../../ui/src/panels/files/notebook";

export type NotebookPart =
  | { readonly kind: "code"; readonly run: number | null; readonly text: string }
  | { readonly kind: "markdown" | "html" | "text" | "error"; readonly text: string }
  | { readonly kind: "picture"; readonly address: string; readonly alt: string }
  | { readonly kind: "program" };

/** A small page of a chat's kind (` ```widget `) is a program: in a notebook it is its text. */
const still = (text: string): string =>
  text.replace(/^([^\S\n]*(?:`{3,}|~{3,})[^\S\n]*)widget\b[^\n]*/gim, "$1html");

export function notebookParts({ cells, language }: Notebook): readonly NotebookPart[] {
  return cells.flatMap((cell): NotebookPart[] => {
    if (cell.kind === "markdown")
      return markdownParts(cell).map((part) =>
        part.kind === "text" ? { kind: "markdown", text: still(part.text) } : part,
      );
    if (cell.source.trim() === "" && cell.outputs.length === 0) return [];
    if (cell.kind === "raw") return [{ kind: "text", text: cell.source }];
    return [
      ...(cell.source.trim() === ""
        ? []
        : [{ kind: "code", run: cell.run, text: fenced(cell.source, language) } as const]),
      ...cell.outputs.map(
        (output): NotebookPart =>
          output.kind === "picture"
            ? { ...output, alt: "Output" }
            : output.kind === "markdown"
              ? { ...output, text: still(output.text) }
              : output,
      ),
    ];
  });
}

/** A PNG's width and height, which stand at its start; null for another picture. */
export function pngSize(
  address: string,
): { readonly width: number; readonly height: number } | null {
  const start = /^data:image\/png;base64,(iVBORw0KGgo[\w+/]{21})/.exec(address)?.[1];
  if (start === undefined) return null;
  const bytes = atob(start);
  const number = (at: number) =>
    [0, 1, 2, 3].reduce((sum, each) => sum * 256 + bytes.charCodeAt(at + each), 0);
  const [width, height] = [number(16), number(20)];
  return width > 0 && height > 0 ? { width, height } : null;
}
