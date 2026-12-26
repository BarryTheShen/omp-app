import { type ReactNode } from "react";
/** A Jupyter notebook: its cells, with what their last run gave under them. Nothing in it runs. */
export declare function NotebookView({ text, name, }: {
    readonly text: string;
    readonly name: string;
}): ReactNode;
