import type { AppClient } from "@omp-app/client";
import {
  ACCESS_JOB_LIMITS,
  AccessAskFolder,
  type FolderPath,
  type ThreadId,
} from "@omp-app/contracts";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type Others, Shared } from "./cards";
import { type ChatPick, useChatChoice } from "./chatChoice";
import { PointRows } from "./PointRows";
import type { Points } from "./points";

/** What the form begins with: commands for an hour, and nothing more. */
const START: Points = { minutes: 60, folders: [], sudo: false, sudoMinutes: 15 };

/** Gives a chat a job on this computer before it asks for one; what is allowed without an end is below it. */
export function AllowAccess({
  client,
  folder,
  current,
  others,
  disabled,
  onAllow,
  children,
  phones,
}: {
  readonly client: AppClient;
  /** The folder whose recent chats are offered. */
  readonly folder: FolderPath;
  /** The chat open beside the panel, offered first; null when none is. */
  readonly current: ThreadId | null;
  readonly others: (threadId: string | null) => Others;
  readonly disabled: boolean;
  readonly onAllow: (chat: ChatPick, points: Points) => void;
  /** What is allowed until it is removed. */
  readonly children: ReactNode;
  /** The iPhones and iPads that can allow requests; null while this computer's version takes none. */
  readonly phones: ReactNode;
}): ReactNode {
  const pathId = useId();
  const [points, setPoints] = useState(START);
  const [path, setPath] = useState("");
  const { chosen, choice } = useChatChoice(client, folder, current);
  const typed = path.trim().replace(/(?<=[^/~])\/+$/, "");
  const adds = { path: typed, write: false };
  const taken = points.folders.some((each) => each.path === typed);
  const addable =
    AccessAskFolder.safeParse(adds).success &&
    !taken &&
    points.folders.length < ACCESS_JOB_LIMITS.folders;
  return (
    <div className="mt-2 rounded-md border border-l2 px-3 pt-2.5 pb-3">
      <section aria-label="Allow a chat">
        <h4 className="text-xs font-medium text-t2">Allow a chat</h4>
        {chosen === undefined ? (
          <p className="mt-1 text-xs text-t3">No recent chats are in this folder.</p>
        ) : (
          <>
            <div className="mt-1 mb-2 flex">{choice("Chat to allow", disabled)}</div>
            <PointRows points={points} disabled={disabled} onChange={setPoints} />
            <form
              aria-label="Add a folder"
              className="border-t border-l1 pt-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (!addable) return;
                setPoints({
                  ...points,
                  folders: [...points.folders, { ...adds, mayWrite: true, on: true }],
                });
                setPath("");
              }}
            >
              <label htmlFor={pathId} className="text-xs text-t2">
                Folder, as <code>~/projects/app</code> or a full path
              </label>
              <div className="mt-1 flex gap-2">
                <Input
                  id={pathId}
                  value={path}
                  onChange={(event) => setPath(event.target.value)}
                  spellCheck={false}
                  autoCapitalize="off"
                  className="h-7 min-w-0 flex-1 font-mono text-xs max-sm:h-11"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  className="max-sm:h-11"
                  disabled={disabled || !addable}
                >
                  Add folder
                </Button>
              </div>
            </form>
            <Shared points={points} others={others(chosen.threadId)} />
            <div className="mt-3 flex justify-end">
              <Button
                size="sm"
                className="max-sm:h-11"
                disabled={disabled}
                onClick={() => onAllow(chosen, points)}
              >
                Allow…
              </Button>
            </div>
          </>
        )}
      </section>
      <section aria-label="Access until you remove it" className="mt-3 border-t border-l1 pt-3">
        <h4 className="text-xs font-medium text-t2">Access until you remove it</h4>
        {children}
      </section>
      {phones !== null && <div className="mt-3 border-t border-l1 pt-3">{phones}</div>}
    </div>
  );
}
