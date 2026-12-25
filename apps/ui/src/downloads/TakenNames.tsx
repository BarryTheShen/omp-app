import { type ReactNode, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { uploads } from "./uploads";

const CHOICES = [
  { choice: "skip", label: "Skip" },
  { choice: "keep", label: "Keep both" },
  { choice: "replace", label: "Replace" },
] as const;

/** Asks once, before the first file goes up, what to do with the picked files whose names the folder has already. */
export function TakenNames(): ReactNode {
  const question = useSyncExternalStore(uploads.subscribe, uploads.question);
  if (question === null) return null;
  const { names, directory } = question;
  return (
    <Dialog open onOpenChange={(open) => !open && uploads.answer("skip")}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {names.length === 1
              ? `${names[0]} is already there`
              : `${names.length} files are already there`}
          </DialogTitle>
          <DialogDescription>In {directory || "the folder"}.</DialogDescription>
        </DialogHeader>
        {names.length > 1 && (
          <ul className="max-h-40 overflow-y-auto text-xs text-t2">
            {names.map((name) => (
              <li key={name} className="truncate">
                {name}
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          {CHOICES.map(({ choice, label }) => (
            <Button
              key={choice}
              variant={choice === "replace" ? "destructive" : "ghost"}
              onClick={() => uploads.answer(choice)}
            >
              {label}
            </Button>
          ))}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
