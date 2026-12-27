import type { AppClient } from "@omp-app/client";
import { type FolderPath, SessionFileStore } from "@omp-app/contracts";
import { cn } from "cn";
import { Check, ChevronsUpDown, Folder, FolderOpen } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { naming } from "../chat/harness";
import { folderName, shownFolder } from "./folder";
import { OpenFolder } from "./OpenFolder";
import type { FolderChoice } from "./useFolder";

/** How many folders with chats the menu lists. */
const LISTED = 50;

/**
 * The folder at the top of the sidebar: the list shows its chats, and New chat starts one there. Its menu lists the
 * folders that have chats, the one shown first, and opens any other folder (`OpenFolder`).
 */
export function FolderMenu({
  client,
  choice,
}: {
  readonly client: AppClient;
  readonly choice: FolderChoice;
}): ReactNode {
  const { folder, home, notice, choose } = choice;
  const [folders, setFolders] = useState<readonly FolderPath[]>([]);
  const [typing, setTyping] = useState(false);
  const listed = [...new Set([folder, ...folders])];
  return (
    <>
      <DropdownMenu
        onOpenChange={(open) => {
          if (!open) return;
          client
            .port(SessionFileStore)
            .listFolders({ limit: LISTED, ...naming(client) })
            .then(
              (result) => setFolders(result.folders),
              () => setFolders([]),
            );
        }}
      >
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              data-tour="folder"
              aria-label={`Folder: ${shownFolder(folder, home)}`}
              className="justify-start gap-2 px-2 text-t2 hover:text-t1 tablet:h-11"
            />
          }
        >
          <Folder />
          <span className="min-w-0 flex-1 truncate text-left">{folderName(folder, home)}</span>
          <ChevronsUpDown className="size-3.5 shrink-0 text-t3" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-72" data-tour="folder-menu">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Folders with chats</DropdownMenuLabel>
            {listed.map((each) => (
              <DropdownMenuItem key={each} className="items-start" onClick={() => choose(each)}>
                <Check className={cn("mt-0.5", each !== folder && "invisible")} />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{folderName(each, home)}</span>
                  <span className="truncate text-xs text-t3">{shownFolder(each, home)}</span>
                </span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem data-tour="open-a-folder" onClick={() => setTyping(true)}>
            <FolderOpen />
            Open a folder…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {notice !== null && (
        <p role="alert" className="px-2 py-1 text-xs text-bad-ink">
          {notice}
        </p>
      )}
      <Dialog open={typing} onOpenChange={setTyping}>
        {typing && (
          <OpenFolder
            client={client}
            start={folder}
            home={home}
            onOpen={(next) => {
              choose(next);
              setTyping(false);
            }}
            onClose={() => setTyping(false)}
          />
        )}
      </Dialog>
    </>
  );
}
