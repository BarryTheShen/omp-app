import type { AppClient } from "@omp-app/client";
import type { HarnessInfo, ThreadId } from "@omp-app/contracts";
import { CornerUpRight, LoaderCircle } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { GO_ON, goOn, stays, useGoingOn } from "./goOn";

/** "Go on in …" in a chat's menu, for each program it can be gone on with in. */
export function GoOnItems({
  programs,
  onPick,
}: {
  readonly programs: readonly HarnessInfo[];
  readonly onPick: (to: HarnessInfo) => void;
}): ReactNode {
  return programs.map((to) => (
    <DropdownMenuItem key={to.id} onClick={() => onPick(to)}>
      <CornerUpRight />
      {GO_ON.menu(to.name)}
    </DropdownMenuItem>
  ));
}

/** What goes along is asked here, and the summary waited for. Stands once in the page. */
export function GoOnDialog({
  client,
  onOpen,
  onToast,
}: {
  readonly client: AppClient;
  /** Shows the new chat. */
  readonly onOpen: (chat: ThreadId) => void;
  /** Says it in passing; false where nothing on the screen can. */
  readonly onToast: (words: string) => boolean;
}): ReactNode {
  const now = useGoingOn(client);
  const on = goOn(client);
  // It keeps its words while it fades out.
  const last = useRef(now);
  if (now !== null) last.current = now;
  const shown = now ?? last.current;
  if (shown === null) return null;
  const { to, title, look, takes, press, problem } = shown;
  const writing = press !== null;
  const left = look === null ? null : stays(look);
  // Not in the place of another chat that is asked about by then, under the person's hand.
  const failedLater = (why: string): boolean =>
    on.getSnapshot() !== null && onToast(`${GO_ON.title(to.name)}: ${GO_ON.failed(title, why)}`);
  return (
    <Dialog open={now !== null} onOpenChange={(open) => !open && on.hide()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{GO_ON.title(to.name)}</DialogTitle>
          <DialogDescription>{GO_ON.what(to.name, title)}</DialogDescription>
        </DialogHeader>
        {writing ? (
          <div role="status" className="flex flex-col gap-1 text-[0.8125rem] text-t1">
            <span className="flex items-center gap-2">
              <LoaderCircle aria-hidden className="size-4 animate-spin text-t3" />
              {GO_ON.writing}
            </span>
            <span className="text-xs text-t3">{GO_ON.long}</span>
          </div>
        ) : (
          look !== null && (
            <div className="flex flex-col">
              {(["threads", "messages"] as const).map(
                (what) =>
                  look[what] > 0 && (
                    // biome-ignore lint/a11y/noLabelWithoutControl: the box inside is the control
                    <label
                      key={what}
                      className="flex min-h-8 items-center gap-2.5 text-[0.8125rem] text-t1 max-sm:min-h-11 tablet:min-h-11"
                    >
                      <Checkbox
                        checked={takes[what]}
                        aria-label={GO_ON[what](look[what])}
                        onCheckedChange={(along) => on.take(what, along === true)}
                      />
                      {GO_ON[what](look[what])}
                    </label>
                  ),
              )}
              {left !== null && <p className="mt-1 text-xs text-t3">{left}</p>}
            </div>
          )
        )}
        {problem !== null && (
          <p role="alert" className="text-xs text-bad-ink">
            {problem}
          </p>
        )}
        <DialogFooter>
          {writing ? (
            <>
              <Button variant="ghost" onClick={() => void on.stop()}>
                {GO_ON.stop}
              </Button>
              <Button variant="secondary" onClick={() => on.hide()}>
                {GO_ON.hide}
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={() => on.hide()}>
                Cancel
              </Button>
              <Button disabled={look === null} onClick={() => void on.begin(onOpen, failedLater)}>
                {GO_ON.go}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
