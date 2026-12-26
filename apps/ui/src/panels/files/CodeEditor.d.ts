import { type Extension } from "@codemirror/state";
import { type ReactNode } from "react";
/**
 * The Files panel's text editor (#2782): CodeMirror 6, loaded only when a text viewer opens (this module is imported
 * lazily). Read-only until the person chooses Edit; line numbers; a wrap toggle; Ctrl/Cmd+S saves.
 */
export interface CodeEditorProps {
    readonly value: string;
    /** The file's path, for its language. */
    readonly path: string;
    readonly readOnly: boolean;
    readonly wrap: boolean;
    readonly onChange: (value: string) => void;
    readonly onSave: () => void;
}
/** The language for a file's extension; none for plain text. */
export declare function languageFor(path: string): Extension;
export default function CodeEditor({ value, path, readOnly, wrap, onChange, onSave, }: CodeEditorProps): ReactNode;
