import type { FolderPath, SentFile } from "@omp-app/contracts";
import { FileText } from "lucide-react";
import type { ReactNode } from "react";
import { useLate } from "../late";
import { useMessageFiles } from "../links/LinkEngine";

/** The files a message names, one chip each; a press opens one in the app's viewer, where `folder` says they are. */
export function AttachedFiles({
  files,
  folder,
}: {
  readonly files: readonly SentFile[];
  readonly folder: (() => Promise<FolderPath>) | undefined;
}): ReactNode {
  const { open, opening } = useMessageFiles(folder);
  return (
    <ul className="tr-files" aria-label="Attached files">
      {files.map(({ name, size }) => (
        <li key={name}>
          <button
            type="button"
            className="tr-file"
            disabled={open === undefined}
            aria-label={open === undefined ? name : `Open ${name}`}
            title={name}
            onClick={() => open?.(name)}
          >
            <FileText size={14} aria-hidden />
            <span className="tr-file-name">{name}</span>
            <span className="tr-file-size">
              {opening === name ? <Opening>{size}</Opening> : size}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** What a file's chip says while its folder is asked for: what it said, then that it opens, once that takes a while. */
export function Opening({ children }: { readonly children: string }): ReactNode {
  return useLate() ? "Opening…" : children;
}
