import type { AppClient } from "@omp-app/client";
import { type FolderPath, HostMetadataPort } from "@omp-app/contracts";
import { ChevronRight, CornerLeftUp, Folder } from "lucide-react";
import { Fragment, type ReactNode, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useLate } from "../late";
import { folderName, shownFolder } from "./folder";
import { useFolderBrowser } from "./useFolderBrowser";

/**
 * Opens any folder of the server's computer: walked to from the one shown, or typed, whose list follows what is typed.
 * The server is asked for it before it is chosen.
 */
export function OpenFolder({
  client,
  start,
  home,
  title = "Open a folder",
  about = "Its chats show in the sidebar, and New chat starts one there.",
  action = "Open",
  onOpen,
  onClose,
}: {
  readonly client: AppClient;
  readonly start: FolderPath;
  readonly home: FolderPath | null;
  /** What the folder is chosen for, when it is not to be opened. */
  readonly title?: string;
  readonly about?: string;
  readonly action?: string;
  /** Takes it; what it rejects with is said here, and another can be chosen. */
  readonly onOpen: (folder: FolderPath) => void | Promise<void>;
  readonly onClose: () => void;
}): ReactNode {
  const browser = useFolderBrowser(client, start, home);
  const { typed, way, up, folders, more, target } = browser;
  const [problem, setProblem] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  // With a mouse and keys the field has the focus throughout; on a touch screen that would put the keyboard over the list.
  const [keys] = useState(() => !window.matchMedia("(pointer: coarse)").matches);
  const go = (folder: FolderPath): void => {
    setProblem(null);
    browser.go(folder);
    if (keys) field.current?.focus();
  };
  const submit = (): void => {
    if (checking) return;
    if (!target.ok) {
      setProblem(target.message);
      return;
    }
    setChecking(true);
    setProblem(null);
    client
      .port(HostMetadataPort)
      .read({ folder: target.folder })
      .then(() => onOpen(target.folder))
      .catch((failure: unknown) =>
        setProblem(failure instanceof Error ? failure.message : String(failure)),
      )
      .finally(() => setChecking(false));
  };
  return (
    <DialogContent data-tour="open-folder">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{about}</DialogDescription>
      </DialogHeader>
      <form
        className="flex min-w-0 flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <input
          ref={field}
          // biome-ignore lint/a11y/noAutofocus: the dialog opens to take part of a name, or a path
          autoFocus={keys}
          aria-label="Folder path"
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          placeholder="Part of a name, or a path"
          className="h-8 rounded-md border border-l2 bg-transparent px-2.5 font-mono text-[0.8125rem] text-t1 outline-none placeholder:font-sans focus-visible:ring-2 focus-visible:ring-ring max-sm:h-11"
          value={typed}
          aria-invalid={problem !== null}
          onChange={(event) => {
            browser.type(event.target.value);
            setProblem(null);
          }}
        />
        <nav
          ref={(line) => {
            // A long way shows its end.
            if (line !== null) line.scrollLeft = line.scrollWidth;
          }}
          aria-label="The folders above"
          className="-my-1 flex min-w-0 items-center overflow-x-auto text-xs [scrollbar-width:none]"
        >
          {way.map(({ name, folder }, at) => (
            <Fragment key={folder}>
              {at > 0 && <ChevronRight className="size-3 shrink-0 text-t3" />}
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className={`px-1.5 ${at === way.length - 1 ? "text-t1" : "text-t3"}`}
                aria-current={at === way.length - 1 ? "location" : undefined}
                onClick={() => go(folder)}
              >
                {name}
              </Button>
            </Fragment>
          ))}
        </nav>
        <ul
          aria-label="Folders in it"
          // Lower in a low window, so that what opens the folder shows under it.
          className="flex h-[min(16rem,38dvh)] min-w-0 flex-col overflow-y-auto rounded-md border border-l1 p-1"
        >
          {up !== null && (
            <li>
              <FolderRow label="The folder above" onClick={() => go(up)}>
                <CornerLeftUp />
                <span className="text-t3">The folder above</span>
              </FolderRow>
            </li>
          )}
          {folders?.map(({ name, folder }) => (
            <li key={folder}>
              <FolderRow label={name} onClick={() => go(folder)}>
                <Folder />
                <span className={`truncate ${name.startsWith(".") ? "text-t3" : ""}`}>{name}</span>
              </FolderRow>
            </li>
          ))}
          <li className="px-2 py-1.5 text-xs text-t3 empty:hidden">
            {folders === null ? (
              <Reading />
            ) : browser.problem !== null ? (
              browser.problem
            ) : more > 0 ? (
              `And ${more} more: type part of the name.`
            ) : folders.length > 0 ? null : typed.trim() === "" ? (
              "No folders in it."
            ) : (
              "No folder here has that in its name."
            )}
          </li>
        </ul>
        {problem !== null && (
          <p role="alert" className="text-xs text-bad-ink">
            {problem}
          </p>
        )}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={checking}
            className="max-w-full"
            title={target.ok ? shownFolder(target.folder, home) : undefined}
          >
            <span className="truncate">
              {action}
              {target.ok ? ` ${folderName(target.folder, home)}` : ""}
            </span>
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function FolderRow({
  label,
  onClick,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}): ReactNode {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      aria-label={label}
      className="w-full justify-start px-2 font-normal text-t1 [&_svg]:text-t3"
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

/** Said once a list takes long: most are there at once. */
function Reading(): ReactNode {
  return useLate() ? "Reading the folder…" : null;
}
