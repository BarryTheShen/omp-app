import { type ReactNode } from "react";
/** A CSV or TSV file as a table: only the rows and columns in view are in the page. */
export declare function TableView({ text, tabs, complete, name, }: {
    readonly text: string;
    readonly tabs: boolean;
    /** The text is the whole file, not its first part. */
    readonly complete: boolean;
    readonly name: string;
}): ReactNode;
