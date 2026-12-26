import { type ReactNode } from "react";
/**
 * Compare after a conflict (#2782): the disk's version on the left, read-only, and the person's on the right, where
 * they merge; the right side is what Save merged writes. Loaded lazily with the editor.
 */
export interface MergeCompareProps {
    readonly disk: string;
    readonly mine: string;
    readonly path: string;
    /** Hears the right side's text as it is edited. */
    readonly onChange: (merged: string) => void;
}
export default function MergeCompare({ disk, mine, path, onChange }: MergeCompareProps): ReactNode;
