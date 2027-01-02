import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  type FolderPath,
  type WorkspaceArchiveEntry,
  WorkspaceFilesPort,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, ChevronRight, File as FileIcon, Folder } from "lucide-react";
import { type ReactNode, useCallback, useMemo, useRef, useState } from "react";
import { useWaitProbe } from "../../perf/waits";
import { usePhone } from "../../phone";
import { useAnswer } from "./answer";
import { type ArchiveNode, archiveRows, archiveTree, openAtFirst } from "./archive";
import { NotShown, SaidLate } from "./NotShown";
import { sizeText } from "./transfer";

const INDENT_PX = 14;

/** What is inside a ZIP, TAR or TAR.GZ: the server reads its names, and nothing is unpacked. */
export function ArchiveView({
  client,
  folder,
  path,
  name,
  onDownload,
}: {
  readonly client: AppClient;
  readonly folder: FolderPath;
  readonly path: WorkspaceRelativePath;
  readonly name: string;
  readonly onDownload: () => void;
}): ReactNode {
  const ask = useCallback(
    () => client.port(WorkspaceFilesPort).archive({ folder, path }),
    [client, folder, path],
  );
  const { answer, failure } = useAnswer(ask);
  useWaitProbe(client, "files: an archive", answer === null && failure === null, "files");
  if (failure !== null)
    return (
      <NotShown
        why={`Could not list the contents. ${asSentence(failure)}`}
        onDownload={onDownload}
      />
    );
  if (answer === null) return <SaidLate>Loading the contents…</SaidLate>;
  if (answer.state === "damaged")
    return (
      <NotShown
        why="Could not list the contents. The archive is damaged or incomplete."
        onDownload={onDownload}
      />
    );
  if (answer.entries.length === 0 && !answer.more)
    return <p className="p-3 text-sm text-t3">This archive is empty.</p>;
  return <Entries entries={answer.entries} more={answer.more} name={name} />;
}

function Entries({
  entries,
  more,
  name,
}: {
  readonly entries: readonly WorkspaceArchiveEntry[];
  readonly more: boolean;
  readonly name: string;
}): ReactNode {
  const tree = useMemo(() => archiveTree(entries), [entries]);
  const [open, setOpen] = useState(() => openAtFirst(tree));
  const rows = useMemo(() => archiveRows(tree, open), [tree, open]);
  const phone = usePhone();
  const touch = useMemo(() => matchMedia("(pointer: coarse)").matches, []);
  const rowHeight = phone || touch ? 44 : 28;
  const scroller = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => rowHeight,
    overscan: 12,
  });
  const files = entries.filter(({ directory }) => directory !== true).length;
  const unpacked = tree.reduce((sum, { size }) => sum + size, 0);
  const toggle = (path: string): void => {
    const next = new Set(open);
    if (!next.delete(path)) next.add(path);
    setOpen(next);
  };
  return (
    <div className="@container flex h-full flex-col">
      <div ref={scroller} className="min-h-0 flex-1 overflow-auto">
        <ul
          aria-label={`Contents of ${name}`}
          className="relative"
          style={{ height: virtualizer.getTotalSize() }}
        >
          {virtualizer.getVirtualItems().map(({ index, start }) => {
            const row = rows[index];
            if (row === undefined) return null;
            const { node, depth } = row;
            return (
              <li
                key={index}
                className="absolute inset-x-0 top-0 text-sm"
                style={{ height: rowHeight, transform: `translateY(${start}px)` }}
              >
                {node.children === null ? (
                  <div className={ROW} style={{ paddingLeft: 8 + depth * INDENT_PX }}>
                    <span className="size-3.5 shrink-0" />
                    <FileIcon aria-hidden className="size-4 shrink-0 text-t3" />
                    <Facts node={node} />
                  </div>
                ) : (
                  <button
                    type="button"
                    aria-expanded={open.has(node.path)}
                    className={`${ROW} outline-none hover:bg-l1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset`}
                    style={{ paddingLeft: 8 + depth * INDENT_PX }}
                    onClick={() => toggle(node.path)}
                  >
                    {open.has(node.path) ? (
                      <ChevronDown aria-hidden className="size-3.5 shrink-0 text-t3" />
                    ) : (
                      <ChevronRight aria-hidden className="size-3.5 shrink-0 text-t3" />
                    )}
                    <Folder aria-hidden className="size-4 shrink-0 text-t3" />
                    <Facts node={node} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
      <p className="shrink-0 border-t border-l2 px-3 py-1.5 text-xs text-t3">
        {more
          ? `Only the first ${entries.length.toLocaleString()} names are shown.`
          : `${files.toLocaleString()} ${files === 1 ? "file" : "files"}, ${sizeText(unpacked)} unpacked.`}
      </p>
    </div>
  );
}

const ROW = "flex size-full items-center gap-1.5 pr-3 text-left";

function Facts({ node }: { readonly node: ArchiveNode }): ReactNode {
  return (
    <>
      <span className="min-w-0 flex-1 truncate text-t1" title={node.name}>
        {node.name}
      </span>
      <span className="hidden shrink-0 text-xs text-t3 tabular-nums @[13rem]:block">
        {sizeText(node.size)}
      </span>
      <span className="hidden w-24 shrink-0 text-right text-xs text-t3 tabular-nums @[22rem]:block">
        {node.modifiedMs !== undefined &&
          new Date(node.modifiedMs).toLocaleDateString(undefined, { dateStyle: "medium" })}
      </span>
    </>
  );
}
