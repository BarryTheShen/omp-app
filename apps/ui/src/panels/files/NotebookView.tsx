import { cn } from "cn";
import { type ReactNode, use, useMemo } from "react";
import {
  FigureContext,
  type FigureDrawing,
  Markdown,
} from "../../vendor/collab-web/components/transcript/Markdown";
import { Widget } from "../../visuals/Widget";
import {
  fenced,
  markdownParts,
  type NotebookCell,
  type NotebookOutput,
  readNotebook,
} from "./notebook";

/** As much of one output's text as is shown. */
const OUTPUT_LETTERS = 100_000;
/** The height an output's frame begins with, and never goes below. */
const FRAME_PX = 120;
/** Goes before an output's HTML in its frame: none of its programs run, and tables look as they do in the app. */
const FRAME_HEAD = `<meta http-equiv="Content-Security-Policy" content="script-src 'none'"><style>
:where(body){font-size:13px}
:where(table){border-collapse:collapse;border:0}
:where(th,td){padding:4px 10px;border:0;border-bottom:1px solid var(--omp-border);text-align:right}
</style>`;

/** A Jupyter notebook: its cells, with what their last run gave under them. Nothing in it runs. */
export function NotebookView({
  text,
  name,
}: {
  readonly text: string;
  readonly name: string;
}): ReactNode {
  const notebook = useMemo(() => readNotebook(text), [text]);
  const drawing = use(FigureContext);
  // A small page of a chat's kind (` ```widget `) is a program: in a notebook it is shown as its text.
  const still = useMemo(
    (): FigureDrawing | null =>
      drawing && {
        ...drawing,
        Figure: (props) =>
          props.fence.kind === "widget" ? (
            <Output output={{ kind: "text", text: props.fence.body }} />
          ) : (
            <drawing.Figure {...props} />
          ),
      },
    [drawing],
  );
  if (notebook === null)
    return (
      <p role="alert" className="p-3 text-sm text-t2">
        This is not a notebook the app can read. Source shows what is in the file.
      </p>
    );
  if (notebook.cells.length === 0)
    return <p className="p-3 text-sm text-t3">This notebook is empty.</p>;
  return (
    <FigureContext value={still}>
      <section
        aria-label={`${name} as a notebook`}
        className="tr-root flex flex-col gap-3 px-3 py-2"
      >
        {notebook.cells.map((cell, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a file's parts never move
          <Cell key={index} cell={cell} language={notebook.language} />
        ))}
      </section>
    </FigureContext>
  );
}

function Cell({
  cell,
  language,
}: {
  readonly cell: NotebookCell;
  readonly language: string;
}): ReactNode {
  return (
    // A cell out of view is not drawn: a notebook may have hundreds.
    <div className="flex min-w-0 flex-col gap-2 [contain-intrinsic-size:auto_120px] [content-visibility:auto]">
      {cell.kind === "code" && (
        <>
          {cell.source.trim() !== "" && (
            <div>
              <p className="pb-0.5 font-mono text-[11px] text-t3">[{cell.run ?? " "}]</p>
              <Markdown text={fenced(cell.source, language)} />
            </div>
          )}
          {cell.outputs.map((output, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a file's parts never move
            <Output key={index} output={output} />
          ))}
        </>
      )}
      {cell.kind === "raw" && <Output output={{ kind: "text", text: cell.source }} />}
      {cell.kind === "markdown" &&
        markdownParts(cell).map((part, index) =>
          part.kind === "text" ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: a file's parts never move
            <Markdown key={index} text={part.text} />
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: a file's parts never move
            <Picture key={index} address={part.address} alt={part.alt} />
          ),
        )}
    </div>
  );
}

function Picture({ address, alt }: { readonly address: string; readonly alt: string }): ReactNode {
  // Charts are drawn for white paper, and often leave it to the page.
  return <img src={address} alt={alt} className="max-w-full self-start rounded-md bg-white" />;
}

function Output({ output }: { readonly output: NotebookOutput }): ReactNode {
  if (output.kind === "picture") return <Picture address={output.address} alt="Output" />;
  if (output.kind === "html")
    return (
      <Widget
        source={FRAME_HEAD + output.text}
        reserved={FRAME_PX}
        title="Output"
        streaming={false}
      />
    );
  if (output.kind === "markdown") return <Markdown text={output.text} />;
  if (output.kind === "program")
    return (
      <p className="text-xs text-t3">
        This output is made by a program, and nothing of a notebook runs here.
      </p>
    );
  const cut = output.text.length - OUTPUT_LETTERS;
  return (
    <pre
      className={cn(
        "max-h-96 overflow-auto whitespace-pre rounded-md px-3 py-2 font-mono text-xs",
        output.kind === "error" ? "bg-bad/10 text-bad-ink" : "text-t2",
      )}
    >
      {output.text.slice(0, OUTPUT_LETTERS)}
      {cut > 0 && `\n… ${cut.toLocaleString()} more letters`}
    </pre>
  );
}
