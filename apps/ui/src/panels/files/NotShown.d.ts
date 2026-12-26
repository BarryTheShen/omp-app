import type { ReactNode } from "react";
/** What the panel waits for, once that takes a while. */
export declare function SaidLate({ children }: {
    readonly children: ReactNode;
}): ReactNode;
/** Why a file cannot be shown here, with Download beside it; `children` are other ways to it. */
export declare function NotShown({ why, onDownload, children, }: {
    readonly why: string;
    readonly onDownload: () => void;
    readonly children?: ReactNode;
}): ReactNode;
