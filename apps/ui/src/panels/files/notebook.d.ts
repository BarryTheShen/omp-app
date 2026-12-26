/** A Jupyter notebook as the panel shows it. */
export interface Notebook {
    /** What its code is written in, as Jupyter names it (`python`); "" when it does not say. */
    readonly language: string;
    readonly cells: readonly NotebookCell[];
}
export interface NotebookCell {
    readonly kind: "markdown" | "code" | "raw";
    readonly source: string;
    /** Which run of the kernel this was: the number in Jupyter's `[3]`. */
    readonly run: number | null;
    /** The pictures a Markdown cell holds, as `data:` addresses by the names it uses. */
    readonly attachments: ReadonlyMap<string, string>;
    readonly outputs: readonly NotebookOutput[];
}
export type NotebookOutput = {
    readonly kind: "text" | "error" | "markdown" | "html";
    readonly text: string;
} | {
    readonly kind: "picture";
    readonly address: string;
}
/** Something only a program shows (a chart that moves, a slider): nothing of a notebook runs here. */
 | {
    readonly kind: "program";
};
/** Reads a notebook of Jupyter's format 4 (all since 2015); null for any other text. */
export declare function readNotebook(text: string): Notebook | null;
export type MarkdownPart = {
    readonly kind: "text";
    readonly text: string;
} | {
    readonly kind: "picture";
    readonly address: string;
    readonly alt: string;
};
/** A Markdown cell cut at the pictures it holds itself: attached to it, or written into its text as `data:`. */
export declare function markdownParts({ source, attachments, }: Pick<NotebookCell, "source" | "attachments">): readonly MarkdownPart[];
/** Code as Markdown's fence, longer than any row of backticks in it. */
export declare function fenced(code: string, language: string): string;
