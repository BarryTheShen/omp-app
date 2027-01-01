import type { AppClient } from "@omp-app/client";
import type { FolderPath, ThreadId } from "@omp-app/contracts";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { type ChatPick, useChatChoice } from "./chatChoice";

/**
 * Agent access, given by the person without an agent's asking (2026-11-22): a chat picked from the folder's recent
 * chats (the one open beside the panel first), and a folder of theirs, to read or also to change. Each goes through
 * this computer's agent and asks the person's password, as allowing a request does.
 */
export function DirectGrants({
  client,
  folder,
  current,
  allowed,
  disabled,
  onGiveChat,
  onShareFolder,
}: {
  readonly client: AppClient;
  /** The folder whose recent chats are offered. */
  readonly folder: FolderPath;
  /** The chat open beside the panel, offered first; null when none is. */
  readonly current: ThreadId | null;
  /** The chats with access already: not offered. */
  readonly allowed: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly onGiveChat: (chat: ChatPick) => void;
  readonly onShareFolder: (path: string, write: boolean) => void;
}): ReactNode {
  const pathId = useId();
  const [path, setPath] = useState("");
  const { chosen, choice } = useChatChoice(client, folder, current, allowed);

  return (
    <div className="mt-3 flex flex-col gap-3">
      <div>
        <h4 className="text-xs font-medium text-t2">Always allow a chat</h4>
        <p className="mt-0.5 text-xs text-t3">
          It can run commands here whenever agent access is on, until you remove it.
        </p>
        {chosen === undefined ? (
          <p className="mt-1 text-xs text-t3">Every recent chat here already has access.</p>
        ) : (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {choice("Chat to always allow", disabled)}
            <Button
              size="sm"
              className="max-sm:h-11"
              disabled={disabled}
              onClick={() => onGiveChat(chosen)}
            >
              Allow…
            </Button>
          </div>
        )}
      </div>
      <form
        aria-label="Share a folder"
        onSubmit={(event) => {
          event.preventDefault();
          if (path.trim() !== "") onShareFolder(path.trim(), false);
        }}
      >
        <label htmlFor={pathId} className="text-xs font-medium text-t2">
          Share a folder
        </label>
        <p className="mt-0.5 text-xs text-t3">
          Agents can use it whenever agent access is on, until you remove it. Enter a folder in your
          home, as <code>~/projects/app</code> or a full path.
        </p>
        <Input
          id={pathId}
          value={path}
          onChange={(event) => setPath(event.target.value)}
          placeholder="~/projects/app"
          spellCheck={false}
          autoCapitalize="off"
          className="mt-1 h-8 font-mono text-xs max-sm:h-11"
        />
        <div className="mt-2 flex flex-wrap gap-2">
          <Button
            type="submit"
            size="sm"
            className="h-auto min-h-7 whitespace-normal py-1 max-sm:min-h-11"
            disabled={disabled || path.trim() === ""}
          >
            Share, reading only
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-auto min-h-7 whitespace-normal py-1 max-sm:min-h-11"
            disabled={disabled || path.trim() === ""}
            onClick={() => onShareFolder(path.trim(), true)}
          >
            Share, reading and changes
          </Button>
        </div>
        <p className="mt-1 text-xs text-t3">
          Changed files can include ones that run later, such as a project's scripts or Git hooks.
        </p>
      </form>
    </div>
  );
}
